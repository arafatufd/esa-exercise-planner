/* ESA Exercise Planner V5.0 — storage-sync.js
   Koordinasi data lokal <-> cloud: penyimpanan per akun, revision, AutoSync, sinkronisasi manual,
   offline/reconnect, Recovery Safeguard, Recovery Backup/Restore, sesi, logout, hapus akun.

   TIDAK menyentuh DOM. UI membaca getSyncStatus() dan mendengarkan subscribe().

   Aturan emas modul ini (TD 16.5): tidak pernah diam-diam
   - mengganti perubahan lokal yang belum tersinkron dengan data server tanpa Recovery Backup yang cocok,
   - menimpa/menghapus Recovery Backup selain lewat createRecoveryBackup() atau hapus akun,
   - menandai "tersinkron" sebelum Firebase mengonfirmasi,
   - mengganti data lokal rusak dengan dataset kosong tanpa menyimpan salinannya.

   Model singkat
   - Working Data = objek `data` (identitas objek tetap; isinya diganti di tempat), di-persist ke esa-data:{id}.
   - Setiap perubahan: localRevision++, pendingChanges = true.
   - Server "berubah" bila appData.updatedAt di server != meta.serverUpdatedAt (nilai yang terakhir kita lihat/tulis).
   - Berubah di server + ada perubahan lokal pending  → konflik. Tanpa auto-merge: data server hanya boleh
     menggantikan data lokal bila Recovery Backup yang cocok (isi sama persis) melindungi data lokal itu.
   - Upload AutoSync memakai compare-and-set atas serverUpdatedAt, jadi perangkat yang basi tidak bisa
     menimpa data perangkat lain tanpa terdeteksi. */

import * as defaultService from './firebase-service.js';
import { EsaError, toEsaError, isUserId, isValidAppData, emptyAppData } from './firebase-service.js';

/* ============================================================
   Konstanta & fungsi murni (diekspor agar bisa diuji)
   ============================================================ */
export const KEY = {
  data: (id) => `esa-data:${id}`,
  recovery: (id) => `esa-recovery:${id}`,
  sync: (id) => `esa-sync:${id}`,
  corrupt: (id) => `esa-corrupt:${id}`, // salinan data kerja yang rusak (dipertahankan, tidak dibuang)
  session: 'esa-session',
  showUserId: 'esa-show-user-id',
};

export const STATUS_LABEL = {
  idle: 'Sudah terbaru',
  pending: 'Perubahan menunggu sinkronisasi',
  syncing: 'Menyinkronkan...',
  success: 'Berhasil disinkronkan',
  offline: 'Offline — perubahan tersimpan di perangkat',
  error: 'Sinkronisasi gagal',
  protected: 'Perubahan lokal dilindungi Recovery Backup',
  blocked: 'Buat Recovery Backup sebelum memuat data cloud',
};

export const BLOCK_MESSAGE =
  'Perangkat ini memiliki perubahan lokal yang belum tersinkron. Untuk melindunginya sebelum memuat data cloud terbaru, buat Recovery Backup terlebih dulu. Data lokalmu belum dihapus.';

/* Representasi kanonik: urutan kunci objek tidak berpengaruh, urutan array berpengaruh. */
export const canon = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));

/* Fingerprint isi data (cyrb53). Tidak memuat nomor revision, jadi tidak berubah hanya karena revision naik.
   Dipakai sebagai label/integritas; keputusan "backup melindungi data" memakai perbandingan isi persis (canon). */
export function fingerprintOf(d) {
  const s = canon(d);
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `f1-${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16)}-${s.length}`;
}

export const cloneData = (d) => JSON.parse(JSON.stringify(d));

const newMeta = () => ({
  localRevision: 0, syncedRevision: 0, serverUpdatedAt: 0, lastSyncedAt: 0,
  pendingChanges: false, lastSyncStatus: 'idle',
  needsPull: false,        // data lokal hanyalah placeholder (perangkat baru / data rusak): wajib ambil dari server dulu
  syncedFingerprint: '',   // fingerprint data pada sinkron terakhir (untuk menilai apakah hasil Restore "berbeda")
});
export const countsOf = (d) => ({ groups: d.groups.length, items: d.groups.reduce((a, g) => a + g.items.length, 0), days: d.days.length });
const NO_BK = { exists: false, valid: false, corrupt: false, createdAt: 0, sourceRevision: 0, canon: '', counts: null };
const STALE = { ok: false, code: 'stale' };
const TRANSIENT = new Set(['network', 'timeout', 'unknown', 'load-failed', 'save-failed']);
const MSG_STORAGE = 'Penyimpanan lokal gagal (mungkin penuh atau diblokir). Perubahan terbaru hanya ada di memori halaman ini.';

function browserEnv() {
  return {
    isOnline: () => typeof navigator === 'undefined' || navigator.onLine !== false,
    subscribe(h) {
      if (typeof window === 'undefined') return () => {};
      const on = () => h.online?.(), off = () => h.offline?.();
      const vis = () => { if (document.visibilityState === 'visible') h.visible?.(); };
      window.addEventListener('online', on); window.addEventListener('offline', off);
      document.addEventListener('visibilitychange', vis);
      return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); document.removeEventListener('visibilitychange', vis); };
    },
  };
}

/* ============================================================
   Pabrik. Instans bawaan di bagian bawah file dipakai aplikasi;
   parameter (service/storage/env/timing) ada agar bisa diuji dengan banyak "perangkat".
   ============================================================ */
export function createStorageSync(opts = {}) {
  const svc = opts.service || defaultService;
  const env = opts.env || browserEnv();
  const T = { debounce: 300, retry: [15000, 30000, 60000, 120000, 300000], visible: 30000, slowStart: 5000, logoutWait: 3000, ...(opts.timing || {}) };
  const store = () => opts.storage || globalThis.localStorage;
  const now = () => Date.now();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ---------- localStorage aman ---------- */
  const read = (key) => {
    let raw;
    try { raw = store().getItem(key); } catch (e) { return { state: 'unavailable' }; }
    if (raw === null || raw === undefined) return { state: 'missing' };
    try { return { state: 'ok', value: JSON.parse(raw), raw }; } catch (e) { return { state: 'corrupt', raw }; }
  };
  const write = (key, v) => { try { store().setItem(key, typeof v === 'string' ? v : JSON.stringify(v)); return true; } catch (e) { return false; } };
  const drop = (key) => { try { store().removeItem(key); } catch (e) { /* abaikan */ } };

  /* ---------- State ---------- */
  const data = emptyAppData();            // Working Data hidup (identitas objek tetap)
  const setData = (src) => { const c = cloneData(src); data.groups = c.groups; data.days = c.days; data.done = c.done; };
  const cur = () => canon(data);

  let A = null;                           // { userId, profile, settings } akun aktif
  let meta = null, bk = NO_BK;
  let canonNow = '';                      // canon data pada persist terakhir
  let epoch = 0;                          // naik setiap akun berganti/keluar → hasil async lama dibuang
  let closing = false, blocked = false, settingsBusy = false;
  let running = null, again = false;
  let lastError = null, storageError = null, issue = null;
  let fbConnected = null, fbSeen = false;
  let tDeb = null, tRetry = null, retryN = 0, lastVisible = 0;
  let unsubConn = null, unsubEnv = null;
  const listeners = new Set();

  const autoSync = () => A?.settings?.autoSync !== false;
  const isOnline = () => env.isOnline() && fbConnected !== false;
  const normSettings = (s) => ({ allowUserIdLogin: s?.allowUserIdLogin === true, autoSync: s?.autoSync !== false });
  const backupProtects = () => bk.valid && bk.canon === cur();

  /* ---------- Status & event ---------- */
  function getSyncStatus() {
    if (!A) return { active: false, state: 'idle', label: STATUS_LABEL.idle, userId: null };
    const protects = backupProtects();
    const pending = meta.pendingChanges, online = isOnline(), busy = !!running;
    let state;
    if (busy) state = 'syncing';
    else if (blocked) state = 'blocked';
    else if (pending) state = !online ? 'offline' : lastError ? 'error' : protects ? 'protected' : 'pending';
    else state = lastError ? 'error' : meta.lastSyncStatus === 'success' ? 'success' : 'idle';
    return {
      active: true, userId: A.userId, state, label: STATUS_LABEL[state],
      autoSync: autoSync(), online, busy, scheduled: tDeb !== null, settingsBusy,
      pending, needsBackup: blocked, needsPull: meta.needsPull,
      localRevision: meta.localRevision, syncedRevision: meta.syncedRevision,
      serverUpdatedAt: meta.serverUpdatedAt, lastSyncedAt: meta.lastSyncedAt || 0, // 0 = belum pernah berhasil
      lastError, storageError, issue,
      backup: { exists: bk.exists, valid: bk.valid, corrupt: bk.corrupt, createdAt: bk.createdAt, sourceRevision: bk.sourceRevision, protectsCurrent: protects, counts: bk.counts },
      working: countsOf(data),
      blockMessage: blocked ? BLOCK_MESSAGE : '',
    };
  }
  const emit = (type = 'status', extra = {}) => {
    const s = getSyncStatus();
    for (const fn of [...listeners]) { try { fn({ type, ...extra }, s); } catch (e) { /* listener UI tidak boleh merusak sync */ } }
  };
  const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

  /* ---------- Persist ---------- */
  const saveMeta = () => { if (A && !write(KEY.sync(A.userId), meta)) storageError = MSG_STORAGE; };
  const writeSession = () => { if (A) write(KEY.session, { userId: A.userId, profile: A.profile, settings: A.settings }); };
  const setLast = (s) => { if (meta) { meta.lastSyncStatus = s; saveMeta(); } };

  function loadBackup(id) {
    const r = read(KEY.recovery(id));
    if (r.state === 'missing' || r.state === 'unavailable') return NO_BK;
    const v = r.state === 'ok' ? r.value : null;
    const good = v && isValidAppData(v.data) && Number.isFinite(v.createdAt) && Number.isFinite(v.sourceRevision)
      && typeof v.dataFingerprint === 'string' && fingerprintOf(v.data) === v.dataFingerprint;
    return good
      ? { exists: true, valid: true, corrupt: false, createdAt: v.createdAt, sourceRevision: v.sourceRevision, canon: canon(v.data), counts: countsOf(v.data) }
      : { ...NO_BK, exists: true, corrupt: true };
  }

  function loadMeta(raw, hasData) {
    const m = raw && typeof raw === 'object' ? raw : null;
    const ok = m && Number.isInteger(m.localRevision) && Number.isInteger(m.syncedRevision) && typeof m.pendingChanges === 'boolean'
      && Number.isFinite(m.serverUpdatedAt);
    if (ok) {
      return { ...newMeta(), ...m, needsPull: m.needsPull === true, syncedFingerprint: typeof m.syncedFingerprint === 'string' ? m.syncedFingerprint : '' };
    }
    // Metadata hilang/rusak: kita tidak tahu apakah data lokal sudah tersinkron → anggap BELUM (aman:
    // bila ternyata identik dengan server akan ditandai tersinkron; bila beda, Recovery Safeguard berlaku).
    const base = newMeta();
    if (hasData) { base.localRevision = 1; base.pendingChanges = true; } else base.needsPull = true;
    return base;
  }

  /* Muat storage milik akun aktif (A harus sudah di-set). Tidak pernah membuang data rusak tanpa menyimpannya. */
  function loadAccountStorage() {
    const id = A.userId;
    const r = read(KEY.data(id));
    const hasData = r.state === 'ok' && isValidAppData(r.value);
    issue = null;
    if (hasData) setData(r.value);
    else {
      setData(emptyAppData());
      if (r.state === 'corrupt' || r.state === 'ok') {       // ada isinya tapi tidak terbaca / strukturnya salah
        write(KEY.corrupt(id), r.raw);
        issue = 'working-corrupt';
      } else if (r.state === 'unavailable') issue = 'storage-unavailable';
    }
    canonNow = cur();
    const mr = read(KEY.sync(id));
    meta = loadMeta(mr.state === 'ok' ? mr.value : null, hasData);
    if (!hasData) { meta.needsPull = true; meta.pendingChanges = false; } // placeholder kosong ≠ data pengguna
    else if (mr.state === 'corrupt' || (mr.state === 'ok' && !Number.isInteger(mr.value?.localRevision))) issue = issue || 'meta-reset';
    if (!hasData && meta.lastSyncStatus === 'success') meta.lastSyncStatus = 'idle';
    if (!meta.pendingChanges && meta.lastSyncStatus !== 'success') meta.lastSyncStatus = 'idle';
    bk = loadBackup(id);
    if (bk.corrupt) issue = issue || 'backup-corrupt';
    blocked = false; lastError = null; storageError = null; retryN = 0;
  }

  /* ============================================================
     Simpan Working Data (satu-satunya jalur penyimpanan data latihan)
     ============================================================ */
  function saveWorkingData(next) {
    if (!A) return { ok: false, code: 'no-account' };
    if (next) setData(next);
    if (!isValidAppData(data)) return { ok: false, code: 'invalid', message: 'Struktur data latihan tidak valid, tidak disimpan.' };
    const c = cur();
    if (c === canonNow) return { ok: true, changed: false, revision: meta.localRevision };
    const persisted = write(KEY.data(A.userId), data);
    if (persisted) { canonNow = c; storageError = null; } else storageError = MSG_STORAGE;
    meta.localRevision += 1; meta.pendingChanges = true;
    if (meta.lastSyncStatus === 'success') meta.lastSyncStatus = 'pending';
    saveMeta();
    emit('status');
    scheduleSync();
    return { ok: persisted, changed: true, revision: meta.localRevision, code: persisted ? undefined : 'storage', message: persisted ? undefined : MSG_STORAGE };
  }

  /* ============================================================
     Mesin sinkronisasi
     ============================================================ */
  function scheduleSync() {
    if (!A || closing || !autoSync()) return;
    clearTimeout(tDeb);
    tDeb = setTimeout(() => { tDeb = null; requestCycle('auto'); }, T.debounce);
  }
  const clearTimers = () => { clearTimeout(tDeb); tDeb = null; clearTimeout(tRetry); tRetry = null; };

  /* mode: 'auto'   = dipicu perubahan/koneksi/startup. Upload hanya bila AutoSync ON; server yang berubah selalu
                      diperiksa (Recovery Safeguard berlaku).
         'manual' = tombol Synchronize. Ada perubahan pending → PUBLIKASIKAN data lokal (TD 8.2 Case A);
                      tidak ada → ambil data server bila lebih baru (Case B). */
  function requestCycle(mode = 'auto', o = {}) {
    if (!A || closing) return Promise.resolve({ ok: false, code: 'no-account' });
    if (running) {
      if (mode === 'manual') return Promise.resolve({ ok: false, code: 'busy', message: 'Sinkronisasi sedang berjalan.' });
      again = true;
      return running;
    }
    clearTimeout(tDeb); tDeb = null; again = false;
    running = cycle(mode, o)
      .catch((e) => ({ ok: false, code: 'unknown', message: String(e?.message || e) }))
      .finally(() => { running = null; emit('status'); });
    emit('status');
    return running;
  }

  async function cycle(mode, o) {
    const myEpoch = epoch, uid = A.userId;
    const stale = () => epoch !== myEpoch || !A;
    const out = { ok: true, action: 'none' };
    lastError = null; clearTimeout(tRetry); tRetry = null;
    try {
      if (!isOnline()) { setLast('offline'); return { ok: false, code: 'offline', message: 'Perangkat offline. Perubahan tersimpan di perangkat dan akan disinkronkan saat tersambung.' }; }
      if (o.account) { await refreshAccount(uid, myEpoch); if (stale()) return STALE; }

      for (let i = 0; i < 8; i++) {
        if (!isOnline()) { setLast('offline'); return { ok: false, code: 'offline', message: 'Koneksi terputus saat sinkronisasi. Perubahan tetap tersimpan di perangkat.' }; }
        const srv = await svc.getAppDataMeta(uid);
        if (stale()) return STALE;
        const m = meta;
        const diverged = m.needsPull || srv.updatedAt !== m.serverUpdatedAt;
        const publish = mode === 'manual' && m.pendingChanges && !m.needsPull;
        let more = false;

        if (diverged && !publish) {
          const r = await pullGuarded(uid, myEpoch);
          if (r.stale) return STALE;
          if (r.blocked) {
            out.ok = false; out.code = 'blocked'; out.message = BLOCK_MESSAGE;
            emit('blocked');
            break;
          }
          out.action = r.action; if (r.protectedByBackup) out.protectedByBackup = true;
          more = r.action === 'server-empty-repush' || (meta.pendingChanges && mode === 'auto' && autoSync());
        } else if (m.pendingChanges && (publish || (mode === 'auto' && autoSync()))) {
          if (publish && diverged) out.overwroteNewerServer = true;
          const r = await upload(uid, myEpoch, publish ? undefined : m.serverUpdatedAt);
          if (r.stale) return STALE;
          if (r.conflict) more = true;                       // server berubah di antara pengecekan dan tulis → nilai ulang
          else { out.action = 'uploaded'; more = meta.pendingChanges && mode === 'auto' && autoSync(); }
        } else if (out.action === 'none') out.action = 'up-to-date';

        if (again) { again = false; more = true; }
        if (!more) break;
      }

      if (out.ok) {
        retryN = 0;
        if (blocked && !meta.pendingChanges) blocked = false;
        setLast(!meta.pendingChanges ? (out.action === 'up-to-date' || out.action === 'none' ? 'idle' : 'success') : meta.lastSyncStatus);
      } else if (out.code === 'blocked') setLast('blocked');
      return out;
    } catch (e) {
      if (stale()) return STALE;
      const err = toEsaError(e, 'unknown');
      if (err.code === 'account-not-found') { accountGone(); return { ok: false, code: err.code, message: err.message }; }
      lastError = { code: err.code, message: err.message };
      setLast(err.code === 'network' || !isOnline() ? 'offline' : 'error');
      if (TRANSIENT.has(err.code) && !closing) {
        tRetry = setTimeout(() => { tRetry = null; requestCycle('auto'); }, T.retry[Math.min(retryN, T.retry.length - 1)]);
        retryN += 1;
      }
      return { ok: false, code: err.code, message: err.message };
    }
  }

  /* Publikasikan snapshot Working Data. Revision-aware: yang dianggap tersinkron hanya revision yang diunggah. */
  async function upload(uid, myEpoch, expected) {
    const rev = meta.localRevision, snap = cloneData(data), fp = fingerprintOf(snap);
    let res;
    try {
      res = await svc.saveAppData(uid, snap, expected === undefined ? undefined : { expectedUpdatedAt: expected });
    } catch (e) {
      if (epoch !== myEpoch || !A) return { stale: true };
      if (e?.code === 'conflict') return { conflict: true };
      throw e;
    }
    if (epoch !== myEpoch || !A) return { stale: true };      // akun sudah berganti: hasil dibuang (pemulihan: lihat pullGuarded)
    meta.serverUpdatedAt = res.updatedAt; meta.syncedRevision = rev; meta.syncedFingerprint = fp;
    meta.lastSyncedAt = now(); meta.lastSyncStatus = 'success';
    meta.pendingChanges = meta.localRevision !== rev;         // ada revision lebih baru → tetap pending
    if (!meta.pendingChanges) blocked = false;
    saveMeta();
    return { ok: true };
  }

  const markSynced = (updatedAt) => {
    meta.syncedRevision = meta.localRevision; meta.pendingChanges = false; meta.needsPull = false;
    meta.serverUpdatedAt = updatedAt; meta.lastSyncedAt = now(); meta.syncedFingerprint = fingerprintOf(data);
    meta.lastSyncStatus = 'success'; blocked = false; saveMeta();
  };

  /* Ambil data server. Menggantikan Working Data HANYA bila aman (TD 9.3):
       - tidak ada perubahan lokal pending, atau
       - ada, dan Recovery Backup yang valid isinya sama persis dengan Working Data saat ini.
     Pengecekan dan penggantian terjadi dalam satu blok sinkron setelah fetch, sehingga edit pengguna
     selama fetch tetap diperhitungkan. */
  async function pullGuarded(uid, myEpoch) {
    const s = await svc.getAppData(uid);
    if (epoch !== myEpoch || !A) return { stale: true };

    if (canon(s.data) === cur()) { markSynced(s.updatedAt); return { action: 'in-sync' }; } // identik (mis. ack upload hilang)
    if (!s.exists) {                                  // server kehilangan appData; data lokal satu-satunya salinan → terbitkan ulang
      meta.pendingChanges = true; meta.needsPull = false; meta.serverUpdatedAt = 0;
      if (meta.localRevision === meta.syncedRevision) meta.localRevision += 1;
      saveMeta();
      return { action: 'server-empty-repush' };
    }
    if (!isValidAppData(s.data)) throw new EsaError('data-invalid', 'Data di cloud tidak valid, tidak dimuat ke perangkat ini.');

    const wasPending = meta.pendingChanges;
    if (wasPending && !backupProtects()) { blocked = true; saveMeta(); return { blocked: true }; }

    if (!write(KEY.data(uid), s.data)) { storageError = MSG_STORAGE; throw new EsaError('unknown', MSG_STORAGE); }
    setData(s.data); canonNow = cur(); storageError = null;
    meta.localRevision += 1;
    markSynced(s.updatedAt);
    emit('data-replaced', { source: 'server', protectedByBackup: wasPending });
    return { action: 'pulled', protectedByBackup: wasPending };
  }

  async function refreshAccount(uid, myEpoch) {
    try {
      const acc = await svc.getAccount(uid);
      if (epoch !== myEpoch || !A) return;
      A.profile = acc.profile; A.settings = normSettings(acc.settings); writeSession(); emit('account');
    } catch (e) {
      if (toEsaError(e).code === 'account-not-found') throw e;   // lainnya: biarkan operasi sync yang melaporkan
    }
  }

  /* Akun sudah dihapus dari cloud (mis. di perangkat lain). Data lokal sengaja DIPERTAHANKAN. */
  function accountGone() {
    const userId = A.userId;
    teardown(); drop(KEY.session);
    emit('account-gone', { userId });
  }

  /* ============================================================
     Pengaturan akun
     ============================================================ */
  async function setAutoSync(on) {
    if (!A) return { ok: false, code: 'no-account' };
    if (settingsBusy) return { ok: false, code: 'busy' };
    const myEpoch = epoch, uid = A.userId;
    settingsBusy = true; emit('status');
    try {
      const s = await svc.updateSettings(uid, { autoSync: !!on });   // simpan ke Firebase DULU; gagal → tidak berpura-pura berhasil
      if (epoch !== myEpoch || !A) return STALE;
      A.settings = normSettings(s); writeSession();
      if (!autoSync()) { clearTimeout(tDeb); tDeb = null; clearTimeout(tRetry); tRetry = null; }
      else if (meta.pendingChanges) requestCycle('auto');           // tetap tunduk pada Recovery Safeguard
      return { ok: true, settings: { ...A.settings } };
    } catch (e) {
      const er = toEsaError(e, 'save-failed');
      return { ok: false, code: er.code, message: er.message };
    } finally { settingsBusy = false; if (epoch === myEpoch) emit('account'); }
  }

  /* Setelah UI memperbarui profil/pengaturan lewat firebase-service, panggil ini agar cache sesi ikut. */
  function cacheAccount(patch = {}) {
    if (!A) return;
    if (patch.profile) A.profile = { ...A.profile, ...patch.profile };
    if (patch.settings) A.settings = normSettings({ ...A.settings, ...patch.settings });
    writeSession(); emit('account');
  }

  /* ============================================================
     Recovery Backup & Restore
     ============================================================ */
  function createRecoveryBackup() {
    if (!A) return { ok: false, code: 'no-account' };
    if (!isValidAppData(data)) return { ok: false, code: 'invalid', message: 'Data kerja tidak valid. Backup dibatalkan.' };
    const snap = cloneData(data);
    const rec = { data: snap, createdAt: now(), sourceRevision: meta.localRevision, dataFingerprint: fingerprintOf(snap) };
    // Gagal tulis → backup lama tetap utuh (setItem yang gagal tidak mengubah nilai lama).
    if (!write(KEY.recovery(A.userId), rec)) return { ok: false, code: 'storage', message: 'Gagal menyimpan Recovery Backup (penyimpanan penuh atau diblokir). Backup sebelumnya tidak diubah.' };
    const back = loadBackup(A.userId);                         // verifikasi dengan membaca ulang
    if (!back.valid || back.canon !== canon(snap)) return { ok: false, code: 'verify-failed', message: 'Recovery Backup tidak lolos verifikasi setelah disimpan.' };
    bk = back;
    if (issue === 'backup-corrupt') issue = null;
    const proceeding = blocked && isOnline();
    emit('backup');
    if (blocked) requestCycle('auto');                         // pengguna sudah melindungi datanya → lanjutkan pemuatan data cloud
    return { ok: true, createdAt: rec.createdAt, sourceRevision: rec.sourceRevision, proceeding };
  }

  function restoreRecoveryBackup() {                           // konfirmasi adalah tugas UI (TD 11.8)
    if (!A) return { ok: false, code: 'no-account' };
    const r = read(KEY.recovery(A.userId));
    const back = loadBackup(A.userId);
    if (!back.exists) return { ok: false, code: 'no-backup', message: 'Belum ada Recovery Backup.' };
    if (!back.valid) return { ok: false, code: 'corrupt', message: 'Recovery Backup rusak dan tidak bisa dipulihkan.' };
    const restored = cloneData(r.value.data);
    if (!write(KEY.data(A.userId), restored)) return { ok: false, code: 'storage', message: MSG_STORAGE }; // memori tidak diubah
    setData(restored); canonNow = cur(); storageError = null;
    meta.localRevision += 1;
    meta.pendingChanges = fingerprintOf(data) !== meta.syncedFingerprint;   // beda dari keadaan tersinkron terakhir?
    if (!meta.pendingChanges) meta.syncedRevision = meta.localRevision;
    meta.lastSyncStatus = meta.pendingChanges ? 'pending' : 'idle';
    blocked = false; lastError = null; bk = back;                            // backup TIDAK dihapus
    saveMeta();
    emit('data-replaced', { source: 'restore' });
    if (meta.pendingChanges) scheduleSync();                                 // AutoSync ON → unggah; OFF → tunggu Synchronize
    return { ok: true, pending: meta.pendingChanges };
  }

  /* ============================================================
     Sesi akun
     ============================================================ */
  function startListeners() {
    stopListeners();
    fbConnected = null; fbSeen = false;
    unsubConn = svc.subscribeConnection((up) => {
      if (!A) return;
      const was = fbConnected;
      if (up) { fbSeen = true; fbConnected = true; }
      else if (fbSeen) fbConnected = false;   // false sebelum pernah tersambung = masih menyambung, bukan offline
      else return;
      emit('status');
      if (up && was === false) requestCycle('auto', { account: true });
    });
    unsubEnv = env.subscribe({
      online: () => { emit('status'); requestCycle('auto', { account: true }); },
      offline: () => emit('status'),
      visible: () => { if (A && now() - lastVisible >= T.visible) { lastVisible = now(); requestCycle('auto', { account: true }); } },
    });
  }
  function stopListeners() {
    try { unsubConn?.(); } catch (e) { /* abaikan */ }
    try { unsubEnv?.(); } catch (e) { /* abaikan */ }
    unsubConn = unsubEnv = null;
  }

  /* Bersihkan semua state akun di memori. Tidak menyentuh localStorage. */
  function teardown() {
    clearTimers(); stopListeners();
    epoch += 1;
    A = null; meta = null; bk = NO_BK; canonNow = '';
    setData(emptyAppData());
    blocked = false; lastError = null; storageError = null; issue = null; again = false; retryN = 0;
    closing = false; settingsBusy = false;
  }

  /* Aktifkan akun setelah login/registrasi berhasil (account = hasil firebase-service).
     fresh:true hanya untuk akun yang BARU didaftarkan (dataset kosong sah, tidak perlu ambil dari server). */
  async function activateAccount(account, { fresh = false } = {}) {
    if (!account || !isUserId(account.userId)) throw new EsaError('userid-invalid');
    if (A) await logout();
    const myEpoch = (epoch += 1);
    A = { userId: account.userId, profile: account.profile || {}, settings: normSettings(account.settings) };
    loadAccountStorage();
    if (fresh) {
      meta = newMeta(); canonNow = cur(); bk = NO_BK;
      let ts = Number(A.profile.createdAt) || 0;               // appData & profil ditulis dalam satu write → timestamp server sama
      try { const s = await svc.getAppDataMeta(A.userId); if (s.exists) ts = s.updatedAt; } catch (e) { /* pakai createdAt */ }
      if (epoch !== myEpoch || !A) return getSyncStatus();
      meta.serverUpdatedAt = ts; meta.syncedFingerprint = fingerprintOf(data);
      write(KEY.data(A.userId), data); saveMeta();
    }
    writeSession(); startListeners();
    lastVisible = now();
    emit('account');
    requestCycle('auto', { account: true });                   // rekonsiliasi di latar belakang; tidak ditunggu
    return getSyncStatus();
  }

  /* Pastikan yang terbaru tersimpan lokal, hentikan operasi akun ini, kosongkan memori, akhiri sesi.
     Data lokal, backup, dan metadata TIDAK dihapus. */
  async function logout() {
    if (!A) return { ok: true };
    closing = true; clearTimers();
    if (cur() !== canonNow) saveWorkingData();
    if (running) await Promise.race([running, sleep(T.logoutWait)]);   // biarkan upload yang berjalan selesai (terbatas waktu)
    if (A && cur() !== canonNow) saveWorkingData();
    if (!A) return { ok: true };
    teardown(); drop(KEY.session);
    emit('account');
    return { ok: true };
  }

  /* Hapus akun: cloud dulu. Lokal baru dibersihkan setelah cloud TERBUKTI terhapus. */
  async function deleteActiveAccount() {
    if (!A) return { ok: false, code: 'no-account' };
    const uid = A.userId;
    closing = true; clearTimers(); emit('status');
    if (running) await Promise.race([running, sleep(15000)]);   // jangan biarkan upload menghidupkan lagi data setelah dihapus
    try { await svc.deleteAccount(uid); }
    catch (e) {
      const er = toEsaError(e, 'delete-failed');
      closing = false; emit('status');
      if (A && meta.pendingChanges) scheduleSync();
      return { ok: false, code: er.code, message: er.message };
    }
    clearAccountStorage(uid);
    return { ok: true };
  }

  /* Hapus semua data lokal milik akun (data, backup, metadata, salinan rusak). Preferensi perangkat tidak disentuh. */
  function clearAccountStorage(userId) {
    const id = userId || A?.userId;
    if (!id) return;
    if (A && A.userId === id) { teardown(); drop(KEY.session); }
    [KEY.data(id), KEY.recovery(id), KEY.sync(id), KEY.corrupt(id)].forEach(drop);
    const s = read(KEY.session);
    if (s.state === 'ok' && s.value?.userId === id) drop(KEY.session);
    emit('account');
  }

  /* Dipanggil sekali saat aplikasi dibuka. Mengembalikan status; UI menunggu hasilnya sebelum menggambar data.
     status: 'no-session' | 'ready' (akun tervalidasi) | 'offline-ready' (memakai cache sesi) | 'account-gone' */
  async function initializeStorage() {
    const s = read(KEY.session);
    const c = s.state === 'ok' ? s.value : null;
    if (!c || !isUserId(c.userId)) {
      if (s.state !== 'missing') drop(KEY.session);            // sesi rusak hanya berisi identitas; login ulang tidak menghilangkan data
      return { status: 'no-session' };
    }
    let account = { userId: c.userId, profile: c.profile || {}, settings: c.settings }, validated = false;
    if (env.isOnline()) {
      try {
        const live = await Promise.race([svc.getAccount(c.userId), sleep(T.slowStart).then(() => null)]);
        if (live) { account = live; validated = true; }       // null = terlalu lambat: lanjut dengan cache, validasi diulang di latar belakang
      } catch (e) {
        if (toEsaError(e).code === 'account-not-found') { drop(KEY.session); return { status: 'account-gone', userId: c.userId }; }
      }
    }
    await activateAccount(account);
    return { status: validated ? 'ready' : 'offline-ready', account: getAccountInfo() };
  }

  function synchronize() { return requestCycle('manual'); }
  const getAccountInfo = () => (A ? { userId: A.userId, profile: { ...A.profile }, settings: { ...A.settings } } : null);
  const getData = () => data;
  const loadWorkingData = () => data;
  const clearIssue = () => { issue = null; emit('status'); };

  /* Preferensi perangkat (bukan pengaturan akun) */
  const getShowUserId = () => { const r = read(KEY.showUserId); return r.state === 'ok' ? r.value !== false : true; };
  const setShowUserId = (on) => { write(KEY.showUserId, !!on); emit('status'); };

  return {
    initializeStorage, activateAccount, logout, deleteActiveAccount, clearAccountStorage,
    loadWorkingData, getData, saveWorkingData,
    createRecoveryBackup, restoreRecoveryBackup,
    synchronize, setAutoSync, getSyncStatus, subscribe,
    getAccountInfo, cacheAccount, clearIssue, getShowUserId, setShowUserId,
  };
}

/* Instans bawaan untuk aplikasi */
const instance = createStorageSync();
export const {
  initializeStorage, activateAccount, logout, deleteActiveAccount, clearAccountStorage,
  loadWorkingData, getData, saveWorkingData,
  createRecoveryBackup, restoreRecoveryBackup,
  synchronize, setAutoSync, getSyncStatus, subscribe,
  getAccountInfo, cacheAccount, clearIssue, getShowUserId, setShowUserId,
} = instance;
