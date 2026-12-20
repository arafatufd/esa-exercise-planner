/* ESA Exercise Planner V5.0 — js/script.js
   UI + logika latihan. Akses Firebase lewat firebase-service.js, penyimpanan/sinkronisasi lewat storage-sync.js.
   Semua perubahan data latihan melewati save() → Store.saveWorkingData() (satu jalur, per akun). */
import * as Store from './storage-sync.js';
import { STATUS_LABEL } from './storage-sync.js';
import * as Svc from './firebase-service.js';
import { isFirebaseConfigured } from './firebase-config.js';

(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const root = document.documentElement;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const COL = ['var(--blue)', 'var(--gold)', '#A99BE6', '#7CCDB8'];
  const DAYS = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];
  const DAYCOL = ['#7BA7DE', '#7CCDB8', '#E3B552', '#A99BE6', '#F0A08C', '#EFA6C8', '#B5D77A'];
  const go = (h) => (location.hash = h);
  const ico = (n) => `<svg class="ic"><use href="#i-${n}"/></svg>`;
  const currentPage = () => (location.hash.slice(1) || 'home').split('/')[0];

  /* ---------- Tema ---------- */
  const setTheme = (t) => {
    root.dataset.theme = t;
    $('meta[name="theme-color"]').content = t === 'dark' ? '#0E1626' : '#F4F8FD';
  };
  let st = null;
  try { st = localStorage.getItem('esa-theme'); } catch (e) {}
  setTheme(st || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  $('#tht').onclick = () => {
    const n = root.dataset.theme === 'dark' ? 'light' : 'dark';
    setTheme(n);
    try { localStorage.setItem('esa-theme', n); } catch (e) {}
  };

  /* ---------- Data kerja (per akun) ----------
     D adalah objek tetap milik Store. Isinya diganti di tempat saat akun berganti, data cloud dimuat,
     atau Recovery Backup dipulihkan, jadi referensi D tidak pernah basi. */
  const D = Store.getData();
  const acct = () => Store.getAccountInfo();
  const save = () => {
    const r = Store.saveWorkingData();
    if (r && r.ok === false && r.message) notify(r.message);
    return r;
  };
  /* Data demo (sebelum login). Hanya untuk dilihat: tidak pernah disimpan, tidak pernah disinkronkan. */
  const dm = (no, name, muscle, sets, mode, val, rest = 90, x = {}) => ({ no, name, muscle, sets, mode, val, rest, tempo: '', intensity: '', notes: '', video: '', ...x });
  const DEMO = {
    groups: [
      { id: 'demo-g1', name: 'Push Day Dada dan Bahu', desc: 'Fokus dorongan atas tubuh dengan bench press, overhead press, dan finishing triceps.', items: [
        dm(1, 'Bench Press', 'Dada', 4, 'reps', 8, 120, { tempo: '3–1–1', intensity: 'RPE 8', notes: '• Bahu ditarik ke belakang\n• Turunkan bar sampai menyentuh dada bawah' }),
        dm(2, 'Overhead Press', 'Bahu', 3, 'reps', 12, 90, { intensity: 'RPE 7' }),
        dm(3, 'Triceps Pushdown', 'Triceps', 3, 'reps', 15, 60),
        dm(4, 'Plank', 'Core', 3, 'dur', 30, 60)] },
      { id: 'demo-g2', name: 'Pull Day Punggung', desc: 'Tarikan vertikal dan horizontal untuk punggung lebar, ditutup dengan biceps curl.', items: [
        dm(1, 'Lat Pulldown', 'Punggung', 4, 'reps', 12, 90),
        dm(2, 'Barbell Row', 'Punggung', 3, 'reps', 8, 120, { tempo: '2–0–1' }),
        dm(3, 'Biceps Curl', 'Biceps', 3, 'reps', 12, 60)] },
      { id: 'demo-g3', name: 'Leg Day', desc: 'Squat, romanian deadlift, dan lunge dengan istirahat lebih panjang.', items: [
        dm(1, 'Back Squat', 'Paha depan', 4, 'reps', 6, 150, { intensity: 'RPE 8' }),
        dm(2, 'Romanian Deadlift', 'Hamstring', 3, 'reps', 8, 120),
        dm(3, 'Walking Lunge', 'Gluteus', 3, 'reps', 12, 90),
        dm(4, 'Wall Sit', 'Paha depan', 2, 'dur', 30, 60)] },
    ],
    days: [{ id: 'demo-d1', day: 'Senin', weeks: 8, src: 'g', gid: 'demo-g1' }, { id: 'demo-d2', day: 'Rabu', weeks: 8, src: 'g', gid: 'demo-g2' }, { id: 'demo-d3', day: 'Jumat', weeks: 8, src: 'g', gid: 'demo-g3' }],
    done: {},
  };
  /* Data yang sedang ditampilkan: milik akun bila login, demo bila belum. Perubahan hanya lewat D (butuh akun). */
  const V = () => (acct() ? D : DEMO);
  const grp = (id) => V().groups.find((g) => g.id === id);
  const fmt = (x) => (x.mode === 'dur' ? `${x.val}s` : x.val) + `×${x.sets}`;
  const byNo = (a) => [...a].sort((x, y) => x.no - y.no);
  const dayItems = (d) => d.src === 'g'
    ? byNo(grp(d.gid)?.items || [])
    : [...d.list].sort((a, b) => a.ord - b.ord).map((p) => ({ ...(grp(p.gid)?.items.find((x) => x.no === p.no) || {}), no: p.ord })).filter((x) => x.name);
  const dayDur = (d) => Math.round(dayItems(d).reduce((a, x) => a + (+x.rest || 0) + 60, 0) / 60);
  const dayTitle = (d) => d.src === 'g' ? (grp(d.gid)?.name || 'Kelompok dihapus') : 'Susunan sendiri';
  const dayTarget = (d) => d.src === 'g' && !grp(d.gid) ? 'Kelompok sudah dihapus' : [...new Set(dayItems(d).map((x) => x.muscle))].slice(0, 3).join(', ') || 'Belum ada gerakan';

  const prog = () => { let t = 0, n = 0; V().days.forEach((d) => dayItems(d).forEach((x) => { t++; if (V().done[d.id + ':' + x.no]) n++; })); return { t, n }; };
  const full = () => prog().t > 0 && prog().n === prog().t;

  /* ---------- Akun & tampilan akun ---------- */
  const PAL = ['#7BA7DE', '#E3B552', '#A99BE6', '#F0A08C', '#EFA6C8', '#7CCDB8', '#B5D77A', '#4F7FBF', '#FFFFFF', '#111827'];
  const fg = (c) => (c === '#111827' || c === '#4F7FBF' ? '#fff' : '#1E2A3D');
  const rnd = (n) => Math.floor(Math.random() * n);
  const errMsg = (e) => (e && e.name === 'EsaError' ? e.message : 'Terjadi kesalahan. Coba lagi.');
  const fmtTime = (t) => new Date(t).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
  const SHORT = { idle: 'Terbaru', pending: 'Menunggu', syncing: 'Sinkron...', success: 'Tersinkron', offline: 'Offline', error: 'Gagal', protected: 'Terlindungi', blocked: 'Backup' };
  let lm = 'n';          // mode login: n = nama+sandi, i = User ID, r = daftar
  let authBusy = false;
  const pf = (m) => { const e = $('#perr'); if (e) e.textContent = m; };
  const LOWER_MSG = Svc.validateUsername('A');   // pesan resmi dari service: hanya huruf kecil

  const busyBtn = (b, on, label) => {
    if (!b) return;
    if (on) { b.dataset.t = b.textContent; b.textContent = label; b.disabled = true; b.classList.add('busy'); }
    else { if (b.dataset.t) b.textContent = b.dataset.t; b.disabled = false; b.classList.remove('busy'); }
  };
  const authUI = (on, b, label) => {
    $$('.login button, .login input').forEach((e) => { e.disabled = on; });
    if (b && b.isConnected) busyBtn(b, on, label);
  };

  const row = (ic, c, t, act, sub = '', cls = '') => `<button class="mrow ${cls}" data-act="${act}"><span class="mi" style="background:${c}">${ico(ic)}</span><span class="mt">${t}</span>${sub}${ico('chev').replace('class="ic"', 'class="ic chv"')}</button>`;
  const aboutCard = () => `<div class="about"><div><b>Tentang aplikasi</b><small>Versi ${VER}</small></div><div class="about-b"><button class="btn-ghost" data-act="intro">Perkenalan</button><button class="btn-ghost" data-act="upd">Apa yang baru</button></div></div>`;
  const demoBar = () => (acct() ? '' : `<div class="demobar"><div><b>Mode demo</b><span>Ini contoh rencana latihan, hanya untuk dilihat. Masuk untuk membuat rencanamu sendiri.</span></div><button data-go="profile">Masuk</button></div>`);
  const needLogin = (cls = '') => `data-act="needlogin"${cls ? ` class="${cls}"` : ''}`;

  const cfgWarn = () => (isFirebaseConfigured ? '' : '<p class="notice">Firebase belum dikonfigurasi. Isi <code>js/firebase-config.js</code> agar login dan sinkronisasi berfungsi.</p>');
  const loginView = () => {
    const reg = lm === 'r';
    const head = `<span class="lock">${ico('lock')}</span><h2>${reg ? 'Buat akun baru' : 'Masuk ke akunmu'}</h2><p>${reg ? 'Daftar untuk menyimpan latihanmu di cloud dan memakainya di banyak perangkat.' : 'Login untuk menyimpan profil dan menyinkronkan rencana latihanmu.'}</p>`;
    const tabs = reg ? '' : `<div class="seg" style="margin-bottom:16px"><button data-act="lmode" data-v="n" class="${lm === 'n' ? 'on' : ''}">Nama dan sandi</button><button data-act="lmode" data-v="i" class="${lm === 'i' ? 'on' : ''}">User ID</button></div>`;
    let body;
    if (reg) {
      body = `<label for="rn">Username</label><input id="rn" class="nm-in" maxlength="20" placeholder="Nama pengguna" autocomplete="username" autocapitalize="none" spellcheck="false"><p class="fh">3-20 karakter: huruf, angka, "-" atau "_", tanpa spasi. Username harus unik.</p>
        <label for="rp">Kata sandi</label><input id="rp" type="password" placeholder="Minimal ${Svc.PASSWORD_MIN} karakter" autocomplete="new-password">
        <label for="rc">Ulangi kata sandi</label><input id="rc" type="password" placeholder="Ketik ulang kata sandi" autocomplete="new-password">
        <p class="err" id="perr"></p><button class="btn-blue" data-primary data-act="reg">Daftar</button><button class="btn-ghost" data-act="lmode" data-v="n">Sudah punya akun? Masuk</button>`;
    } else if (lm === 'n') {
      body = `<label for="ln">Username</label><input id="ln" class="nm-in" maxlength="20" placeholder="Nama pengguna" autocomplete="username" autocapitalize="none" spellcheck="false"><label for="lp">Kata sandi</label><input id="lp" type="password" placeholder="Masukkan kata sandi" autocomplete="current-password"><p class="err" id="perr"></p><button class="btn-blue" data-primary data-act="login">Masuk</button><button class="btn-ghost" data-act="lmode" data-v="r">Daftar akun baru</button>`;
    } else {
      body = `<label for="li">User ID</label><input id="li" maxlength="11" placeholder="AB12345678C" autocomplete="off"><p class="err" id="perr"></p><button class="btn-blue" data-primary data-act="loginid">Masuk dengan User ID</button><p class="hint" style="margin:12px 0 0">Hanya berfungsi bila akun mengizinkan login dengan User ID. Lupa nama atau sandi? Gunakan ini tanpa sandi.</p><button class="btn-ghost" data-act="lmode" data-v="r">Daftar akun baru</button>`;
    }
    return `<div class="login">${cfgWarn()}${head}${tabs}${body}</div>`;
  };
  const acctView = () => {
    const a = acct(), p = a.profile, col = p.avatarColor || PAL[0], s = Store.getSyncStatus();
    return `<div class="acct"><button class="avatar" data-act="editp" style="background:${col};color:${fg(col)}" aria-label="Edit profil">${esc(p.initials || '??')}<span class="pen">${ico('pen')}</span></button>
      <h2 class="uname">${esc(p.displayName || p.username || '')}</h2>
      <div class="uname2">@${esc(p.username || '')}</div>
      ${Store.getShowUserId() ? `<div class="uid"><span>${a.userId}</span><button class="cp" data-act="copyid" aria-label="Salin User ID">${ico('copy')}</button></div>` : ''}
      <div class="stats2"><div class="st"><b>${D.days.length}</b><span>Hari latihan per minggu</span></div><div class="st"><b>${p.completionWeek || 0}</b><span>Completion Week</span></div></div>
      <div class="menu">${row('crown', '#E3B552', 'Premium', 'prem', '<em class="soon">Segera hadir</em>')}${row('sync', '#7BA7DE', 'Sinkronisasi', 'sync', `<em class="soon" data-s="${s.state}">${SHORT[s.state]}</em>`)}${row('sliders', '#8896AB', 'Pengaturan akun', 'settings')}${row('pen', '#A99BE6', 'Edit profil', 'editp')}</div>
      <div class="menu">${row('out', '#8896AB', 'Logout', 'out')}${row('trash', '#D9534F', 'Hapus Akun', 'delacc', '', 'danger')}</div></div>`;
  };
  const prev = () => {
    const av = $('#ep-av'), c = $('#ep-c .on')?.dataset.v || PAL[0];
    av.textContent = $('#ep-i').value.toUpperCase() || '?'; av.style.background = c; av.style.color = fg(c);
  };

  /* Dialog Sinkronisasi + Recovery */
  const cntTxt = (c) => (c ? `${c.groups} kelompok · ${c.items} gerakan · ${c.days} hari` : '-');
  const yesno = (v) => (v ? '<span class="sy-ok">Ya</span>' : '<span class="sy-no">Tidak</span>');
  const drawSy = () => {
    const box = $('#sy-b'), s = Store.getSyncStatus();
    if (!box) return;
    if (!s.active) { box.innerHTML = '<p class="cfm">Masuk dulu untuk memakai sinkronisasi.</p>'; return; }
    const bk = s.backup, cls = ['idle', 'success'].includes(s.state) ? 'ok' : ['blocked', 'error'].includes(s.state) ? 'warn' : '';
    const detail = s.state === 'blocked' ? 'Perubahan lokalmu belum dihapus dan sedang dilindungi.' : s.lastError ? s.lastError.message : s.storageError ? s.storageError : s.pending ? 'Ada perubahan yang belum tersinkron.' : 'Semua perubahan sudah tersinkron.';
    box.innerHTML = `<div class="sy-st ${cls}"><b>${esc(s.label)}</b><span>${esc(detail)}</span></div>
      ${s.needsBackup ? `<div class="sy-warn"><span>${esc(s.blockMessage)}</span><button class="btn-blue" data-act="bak">Buat Recovery Backup</button></div>` : ''}
      <dl class="kv"><dt>Koneksi</dt><dd>${s.online ? 'Online' : 'Offline'}</dd><dt>Perubahan tertunda</dt><dd>${s.pending ? 'Ya' : 'Tidak'}</dd><dt>Terakhir tersinkron</dt><dd>${s.lastSyncedAt ? fmtTime(s.lastSyncedAt) : 'Belum pernah'}</dd></dl>
      <label class="tgrow"><span><b>AutoSync</b><small>${s.autoSync ? 'Aktif: perubahan diunggah otomatis' : 'Nonaktif: tekan Synchronize untuk mengunggah'}</small></span><input type="checkbox" class="tg" id="sy-a"${s.autoSync ? ' checked' : ''}${s.settingsBusy ? ' disabled' : ''}></label>
      ${s.autoSync ? '' : `<button class="btn-blue${s.busy ? ' busy' : ''}" data-act="syncnow"${s.busy ? ' disabled' : ''}>${s.busy ? 'Menyinkronkan...' : 'Synchronize'}</button><p class="sy-note">${s.pending ? 'Synchronize menerbitkan data di perangkat ini ke cloud dan dapat menimpa data cloud yang lebih baru. Untuk berjaga-jaga, buat Recovery Backup dulu.' : 'Tidak ada perubahan lokal. Synchronize akan memuat data cloud bila lebih baru.'}</p>`}
      <div class="sy-sec"><h3>Recovery Backup</h3>
        <div class="cmp"><div class="cur"><b>Data kerja saat ini</b>${cntTxt(s.working)}<span>Revisi ${s.localRevision}</span></div><div><b>Recovery Backup</b>${bk.valid ? cntTxt(bk.counts) : bk.corrupt ? 'Rusak' : 'Belum ada'}<span>${bk.valid ? 'Dibuat ' + fmtTime(bk.createdAt) : '—'}</span></div></div>
        <dl class="kv"><dt>Status backup</dt><dd>${bk.corrupt ? 'Rusak' : bk.valid ? 'Valid' : 'Belum ada'}</dd><dt>Melindungi perubahan lokal saat ini</dt><dd>${bk.valid ? yesno(bk.protectsCurrent) : '-'}</dd></dl>
        <div class="sy-b"><button class="btn-blue" data-act="bak">Buat Recovery Backup</button><button class="btn-ghost" data-act="pul"${bk.valid ? '' : ' disabled'}>Pulihkan Recovery Backup</button></div>
        <p class="sy-note">Backup tersimpan di perangkat ini, terpisah dari data kerja, dan tidak pernah ditimpa otomatis. Memulihkan tidak menghapus backup.</p></div>`;
  };
  const report = (r) => {
    if (r.ok) {
      if (r.action === 'uploaded') return r.overwroteNewerServer ? notify('Tersinkron. Data cloud yang lebih baru telah ditimpa data perangkat ini.') : toast('Berhasil disinkronkan');
      if (r.action === 'pulled') return toast('Data cloud terbaru dimuat');
      return toast('Sudah terbaru');
    }
    if (['busy', 'stale', 'no-account'].includes(r.code)) return;
    notify(r.message || 'Sinkronisasi gagal.');
  };

  /* Dialog Pengaturan akun */
  const drawSt = () => {
    const a = acct();
    if (!a) return;
    $('#st-b').innerHTML = `<label class="tgrow"><span><b>Login dengan User ID</b><small>Izinkan masuk hanya dengan User ID tanpa kata sandi. Tersimpan di akun (cloud).</small></span><input type="checkbox" class="tg" id="st-u"${a.settings.allowUserIdLogin ? ' checked' : ''}></label>
      <label class="tgrow"><span><b>Tampilkan User ID</b><small>Hanya mengatur tampilan di perangkat ini.</small></span><input type="checkbox" class="tg" id="st-s"${Store.getShowUserId() ? ' checked' : ''}></label>
      <p class="err" id="st-e"></p>`;
  };

  /* Banner peringatan global + chip status */
  const ISSUE = {
    'working-corrupt': 'Data lokal di perangkat ini rusak sehingga tidak dipakai. Salinannya disimpan terpisah dan data terbaru dimuat dari cloud.',
    'meta-reset': 'Catatan sinkronisasi perangkat ini hilang atau rusak. Data lokalmu dianggap belum tersinkron dan dicocokkan dengan cloud.',
    'backup-corrupt': 'Recovery Backup rusak dan tidak bisa dipakai. Buat yang baru bila diperlukan.',
    'storage-unavailable': 'Penyimpanan lokal browser tidak tersedia. Perubahan tidak akan tersimpan di perangkat ini.',
  };
  const drawChip = (s = Store.getSyncStatus()) => {
    const c = $('#chip');
    if (!c) return;
    c.hidden = !s.active;
    if (!s.active) return;
    const v = (!s.online || s.lastError?.code === 'network') && !['blocked', 'syncing'].includes(s.state) ? 'offline' : s.state; // offline selalu terlihat, bukan hanya saat ada perubahan tertunda
    c.dataset.s = v; c.title = STATUS_LABEL[v]; $('.chip-t', c).textContent = SHORT[v];
  };
  const drawWarn = (s = Store.getSyncStatus()) => {
    const el = $('#warn');
    if (!el) return;
    let h = '';
    if (s.active) {
      if (s.needsBackup) h += `<div class="warnbar"><div><b>Data lokalmu sedang dilindungi</b><p>${esc(s.blockMessage)}</p></div><button data-act="bak">Buat Recovery Backup</button></div>`;
      if (s.storageError) h += `<div class="warnbar bad"><div><b>Penyimpanan lokal bermasalah</b><p>${esc(s.storageError)}</p></div></div>`;
      if (s.issue && ISSUE[s.issue]) h += `<div class="warnbar"><div><b>Perlu perhatian</b><p>${esc(ISSUE[s.issue])}</p></div><button data-act="issx">Mengerti</button></div>`;
    }
    if (el.innerHTML !== h) el.innerHTML = h;
  };

  /* ---------- Toast ---------- */
  let tt;
  const toast = (m) => {
    const t = $('#toast');
    t.textContent = m; t.classList.add('show');
    clearTimeout(tt); tt = setTimeout(() => t.classList.remove('show'), 1800);
  };

  /* ---------- Timer ---------- */
  let T = null, pt;
  const mmss = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  const notify = (m) => {
    $('#pop-t').textContent = m; $('#pop').classList.add('show');
    clearTimeout(pt); pt = setTimeout(() => $('#pop').classList.remove('show'), 4500);
  };
  // Satu timer aktif per halaman: saat berjalan Start = Pause/Lanjut, Rest = Reset
  const sync = (blk) => {
    const on = blk.classList.contains('run'), p = blk.classList.contains('paused'), x = $('#de')._items?.[+blk.dataset.i];
    const s = $('.b-start', blk), r = $('.b-rest', blk);
    s.classList.toggle('on', on); r.classList.toggle('on', on);
    s.textContent = on ? (p ? 'Lanjut' : 'Pause') : 'Start'; r.textContent = on ? 'Reset' : 'Rest';
    s.disabled = !on && x?.mode !== 'dur';
  };
  const stop = () => { if (T) { clearInterval(T.id); const el = T.el; el.classList.remove('run', 'fin', 'paused'); T = null; sync(el); } };
  const tick = () => {
    const blk = T.el, l = Math.max(0, T.end - Date.now());
    blk.style.setProperty('--p', (1 - l / (T.secs * 1000)) * 360 + 'deg');
    $('.tring b', blk).textContent = mmss(Math.ceil(l / 1000));
    if (l) return;
    clearInterval(T.id);
    blk.classList.replace('run', 'fin'); $('.tt', blk).textContent = T.after; sync(blk);
    notify(`${$('h3', blk).textContent}: ${T.after}`);
    T.id = setTimeout(stop, 4000);
  };
  const play = () => { T.end = Date.now() + T.left; clearInterval(T.id); T.id = setInterval(tick, 200); tick(); };
  const run = (blk, secs, label, after) => {
    stop(); blk.classList.add('run'); $('.tt', blk).textContent = label;
    T = { el: blk, secs, left: secs * 1000, label, after }; sync(blk); play();
  };
  const pauseT = () => {
    const blk = T.el;
    if (blk.classList.contains('paused')) { blk.classList.remove('paused'); $('.tt', blk).textContent = T.label; play(); }
    else { clearInterval(T.id); T.left = Math.max(0, T.end - Date.now()); blk.classList.add('paused'); $('.tt', blk).textContent = 'Dijeda'; }
    sync(blk);
  };

  /* ---------- Dialog konfirmasi & menu ---------- */
  let cfFn, mid, mk, gedit = null;
  const ask = (t, m, fn, label = 'Ya, lanjut') => { $('#cf-t').textContent = t; $('#cf-m').textContent = m; $('#cf-y').textContent = label; cfFn = fn; $('#cf').showModal(); };
  const menu = (id, k) => {
    const d = k === 'g' ? grp(id) : D.days.find((x) => x.id === id);
    if (!d) return;
    mid = id; mk = k;
    $('#mn-t').textContent = k === 'g' ? d.name : `${d.day}: ${dayTitle(d)}`;
    $('[data-act=mnedit]').textContent = k === 'g' ? 'Edit kelompok latihan' : 'Edit hari latihan';
    $('[data-act=mndel]').textContent = k === 'g' ? 'Hapus kelompok latihan' : 'Hapus hari latihan';
    $('#mn').showModal();
  };

  /* ---------- Perkenalan & catatan update ---------- */
  const VER = '6.1.0';
  const LOG = [
    ['Mode demo', 'Belum punya akun? Lihat contoh kelompok dan hari latihan lebih dulu. Untuk menambah atau mengubah data, masuk dulu.'],
    ['Nama tampilan boleh spasi', 'Contoh: "Arafat UFD". Username tetap tanpa spasi.'],
    ['Username huruf kecil', 'Username memakai huruf kecil saja. Huruf kapital langsung diberi tahu saat mengetik.'],
    ['Tampilan lebih rapi', 'Tinggi navbar konsisten di semua browser, User ID rata tengah, jarak di Pengaturan akun diperbaiki.'],
    ['Layar pemuatan baru', 'Animasi pembuka yang lebih halus, ikut tema terang atau gelap.'],
    ['Ikon dan pratinjau tautan', 'Disiapkan di folder img/ untuk favicon dan gambar saat tautan dibagikan.'],
  ];
  const SLIDES = [
    { ic: 'dumb', c: 'var(--blue)', t: 'Selamat datang di ESA Exercise Planner', d: 'Susun, jalankan, dan pantau latihan harianmu dalam satu aplikasi yang ringan dan rapi.' },
    { ic: 'plus', c: 'var(--gold)', t: 'Susun kelompok dan gerakan', d: 'Buat kelompok latihan, lalu isi dengan gerakan lengkap: sets, reps atau durasi, tempo, dan waktu istirahat.' },
    { ic: 'play', c: '#A99BE6', t: 'Atur hari dan mulai latihan', d: 'Tentukan hari dan lama program, lalu jalankan gerakan dengan timer Start dan Rest di setiap blok.' },
    { ic: 'check', c: '#7CCDB8', t: 'Pantau progres mingguan', d: 'Centang gerakan yang selesai dan lihat progresmu di ring Home. Tekan lama untuk edit atau hapus.' },
  ];
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
  let si = 0;
  const drawSlide = () => {
    const last = si === SLIDES.length - 1;
    $$('#slides .sl').forEach((e, i) => e.classList.toggle('on', i === si));
    $$('#dots i').forEach((e, i) => e.classList.toggle('on', i === si));
    $('#inext').textContent = last ? 'Mulai' : 'Lanjut';
    $('#intro .skip').style.visibility = last ? 'hidden' : 'visible';
  };
  const openIntro = () => {
    si = 0;
    $('#slides').innerHTML = SLIDES.map((x) => `<div class="sl" style="--c:${x.c}"><div class="art"><i></i><i></i>${ico(x.ic)}</div><h2>${x.t}</h2><p>${x.d}</p></div>`).join('');
    $('#dots').innerHTML = SLIDES.map(() => '<i></i>').join('');
    drawSlide(); $('#intro').showModal();
  };
  const openUpd = () => {
    $('#upd-v').textContent = 'Versi ' + VER;
    $('#upd-l').innerHTML = LOG.map(([t, d]) => `<li><b>${t}</b><span>${d}</span></li>`).join('');
    $('#upd').showModal();
  };

  $('#intro').addEventListener('close', () => { lsSet('esa-intro', '1'); lsSet('esa-ver', VER); });
  $('#upd').addEventListener('close', () => lsSet('esa-ver', VER));

  /* ---------- Halaman ---------- */
  const back = (to, title, sub) => `<div class="back-bar"><button class="back" data-go="${to}" aria-label="Kembali">${ico('back')}</button><h2>${esc(title)}</h2></div>${sub ? `<p class="sub">${esc(sub)}</p>` : ''}`;
  const R = {};
  const B = {};

  R.home = () => {
    const X = V(), on = !!acct();
    return demoBar() + `<div class="panel"><div class="hero">
    <div class="ring" aria-hidden="true"><svg viewBox="0 0 100 100"><circle class="r-bg" cx="50" cy="50" r="42"/><circle class="r-fg" cx="50" cy="50" r="42" style="stroke-dashoffset:${264 * (1 - (prog().t ? prog().n / prog().t : 0))}"/></svg><b>${prog().n}/${prog().t}<small>minggu ini</small></b></div>
    <h1>Susun latihanmu hari ini</h1><p>${full() ? 'Semua latihan minggu ini selesai. Siap mulai lagi?' : 'Atur gerakan, set, dan waktu istirahat dalam satu tempat.'}</p>
    <div class="stats"><span><b>${X.groups.length}</b> kelompok</span><span><b>${X.groups.reduce((a, g) => a + g.items.length, 0)}</b> gerakan</span><span><b>${X.days.length}</b> hari</span></div>
    ${on && full() ? `<button class="btn-reset" data-act="resetw">Reset progress minggu ini</button>` : ''}<button class="btn-gold" data-act="${on ? 'newg' : 'needlogin'}">${ico('plus')}Tambah Latihan Baru</button></div>
    <div class="list-wrap"><h2 class="sec">Kelompok latihan</h2><div class="egl">${X.groups.length ? X.groups.map((g, i) => `
      <article class="note" role="button" tabindex="0" data-go="group/${g.id}" data-id="${g.id}" style="--c:${COL[i % 4]}"><h3>${esc(g.name)}</h3><span class="count">${g.items.length} latihan</span><p>${esc(g.desc || 'Belum ada deskripsi')}</p></article>`).join('') : '<div class="empty sm"><h3>Belum ada kelompok latihan</h3><p>Tekan "Tambah Latihan Baru" untuk membuat kelompok pertamamu.</p></div>'}</div></div></div>`;
  };

  R.exercises = () => demoBar() + `<button class="add-day" ${acct() ? 'data-go="ds"' : 'data-act="needlogin"'}><span class="plus">${ico('plus')}</span><span>Tambah Hari Latihan</span></button>
    <div class="days">${V().days.map((d, i) => `<article class="day" role="button" tabindex="0" data-go="de/${d.id}" data-id="${d.id}" style="--c:${DAYCOL[DAYS.indexOf(d.day)]}">
      <div class="badge"><b>${d.day.slice(0, 3)}</b><small>${d.weeks} minggu</small></div>
      <div class="info"><h3>${esc(dayTitle(d))}</h3><span class="target">${esc(dayTarget(d))}</span>
      <div class="meta"><span>${dayItems(d).length} latihan</span><span>${dayDur(d)} menit</span></div></div></article>`).join('')}</div>`;

  R.profile = () => (acct() ? acctView() : loginView()) + aboutCard();

  R.group = (id) => {
    const g = grp(id);
    if (!g) return R.home();
    const on = !!acct(), add = on ? `data-go="ea/${g.id}"` : 'data-act="needlogin"';
    return demoBar() + back('home', g.name, g.desc) + (g.items.length
      ? byNo(g.items).map((x) => `<div class="row"${on ? ` role="button" tabindex="0" data-go="ea/${g.id}/${x.no}"` : ''}><span class="no">${x.no}</span><span class="nm">${esc(x.name)}<small>${esc(x.muscle)}</small></span><span class="rs">${fmt(x)}</span></div>`).join('') + `<button class="add-row" ${add}>${ico('plus')}Tambah gerakan</button>`
      : `<div class="empty"><span class="plus">${ico('dumb')}</span><h3>Belum ada gerakan</h3><p>Tambahkan gerakan pertama untuk kelompok ini.</p><button class="btn-gold" ${add}>${ico('plus')}Tambah gerakan pertama</button></div>`);
  };

  const opts = (a, f = (x) => x) => a.map((x) => `<option value="${x}">${f(x)}</option>`).join('');
  R.ea = (id, no) => {
    const g = grp(id);
    if (!g) return R.home();
    const n = Math.max(0, ...g.items.map((x) => x.no)) + 1;
    return back('group/' + id, no ? 'Edit Gerakan' : 'Tambah Gerakan', g.name) + `<div class="form m-reps" id="f">
      <div class="row2"><label>Nomor urut*<input id="f-no" type="number" min="1" value="${n}"></label><label>Sets*<select id="f-sets">${opts([1, 2, 3, 4, 5])}</select></label></div>
      <label>Nama gerakan*<input id="f-name" maxlength="50" placeholder="Contoh: Bench Press"></label>
      <label>Target otot<input id="f-mus" maxlength="40" placeholder="Unknown"></label>
      <div class="seg"><button data-act="mode" data-v="reps" class="on">Reps</button><button data-act="mode" data-v="dur">Duration</button></div>
      <label class="o-reps">Reps*<select id="f-reps">${opts([3, 6, 8, 12, 15, 20])}</select></label>
      <label class="o-dur">Duration*<select id="f-dur">${opts(['20', '30', '60'], (x) => x + 's')}<option value="c">Custom</option></select></label>
      <label class="o-cus">Custom (detik)<input id="f-cus" type="number" min="5" max="900" placeholder="45"></label>
      <label>Tempo<input id="f-tempo" maxlength="9" placeholder="3–1–1"></label>
      <label>Intensity<input id="f-int" maxlength="40" placeholder="Contoh: RPE 8"></label>
      <label>Catatan teknik<textarea id="f-notes" placeholder="Ketik “- ” untuk bullet atau “1. ” untuk numbering"></textarea></label>
      <label>Rest duration (detik)<input id="f-rest" type="number" min="5" max="900" placeholder="90"></label>
      <label>Video URL<input id="f-vid" type="url" placeholder="https://"></label>
      <p class="err" id="err"></p><button class="btn-blue" data-act="saveex" data-g="${id}" data-e="${no || ''}">Simpan</button>${no ? `<button class="btn-danger" data-act="delex" data-g="${id}" data-e="${no}">Hapus Gerakan</button>` : ''}</div>`;
  };

  R.ds = (id) => `${back('exercises', id ? 'Edit Hari Latihan' : 'Setup Hari Latihan')}<div class="form m-g" id="f2">
    <p class="lbl">Hari latihan</p><div class="chips" id="c-day">${DAYS.map((d, i) => `<button data-act="chip" data-v="${d}" class="${i ? '' : 'on'}">${d.slice(0, 3)}</button>`).join('')}</div>
    <p class="lbl">Lama program</p><div class="step"><button data-act="wk" data-d="-1" aria-label="Kurangi">−</button><b id="wk">4</b><span>minggu</span><button data-act="wk" data-d="1" aria-label="Tambah">+</button></div>
    <div class="seg"><button class="on" data-act="dsm" data-v="g">Pakai kelompok</button><button data-act="dsm" data-v="c">Susun sendiri</button></div>
    <div class="o-g"><p class="lbl">Pilih kelompok</p><div class="chips" id="c-grp" style="margin-top:14px">${D.groups.map((g, i) => `<button data-act="chip" data-v="${g.id}" class="${i ? '' : 'on'}">${esc(g.name)}</button>`).join('')}</div></div>
    <div class="o-c"><p class="lbl">Centang gerakan, lalu isi nomor urutnya</p>${D.groups.map((g) => g.items.length ? `<p class="lbl" style="margin-top:14px">${esc(g.name)}</p>` + byNo(g.items).map((x) => `<label class="pick"><input type="checkbox" data-g="${g.id}" data-n="${x.no}"><span>${esc(x.name)} <small>${fmt(x)}</small></span><input class="ord" type="number" min="1" placeholder="Urut" disabled></label>`).join('') : '').join('')}</div>
    <p class="err" id="err"></p><button class="btn-blue" data-act="savedays" data-e="${id || ''}">Simpan</button></div>`;

  R.de = (id) => {
    const d = V().days.find((x) => x.id === id), on = !!acct();
    if (!d) return R.exercises();
    const items = dayItems(d);
    return demoBar() + back('exercises', `${d.day}: ${dayTitle(d)}`, `${d.weeks} minggu, ${items.length} latihan, ${dayDur(d)} menit`) + (items.length ? `<div class="blk-list">${items.map((x, i) => `
      <article class="blk${on && D.done[d.id + ':' + x.no] ? ' done' : ''}" data-i="${i}" style="--c:${COL[i % 4]}">
        <span class="wm" aria-hidden="true">${String(x.no).padStart(2, '0')}</span>
        <div class="bh"><span class="no">${x.no}</span><div><h3>${esc(x.name)}</h3><span class="mus"><i></i>${esc(x.muscle)}</span></div>${on ? `<button class="chk" data-act="chk" aria-label="Tandai selesai">${ico('check')}</button>` : ''}</div>
        <div class="stat3"><div><b>${x.val}${x.mode === 'dur' ? '<small>s</small>' : ''}</b><span>${x.mode === 'dur' ? 'Durasi' : 'Reps'}</span></div><div><b>${x.sets}</b><span>Sets</span></div><div><b>${x.rest}<small>s</small></b><span>Rest</span></div></div>
        ${x.tempo || x.intensity ? `<div class="tags">${x.tempo ? `<span class="tempo">${x.tempo.split('–').map((n) => `<i>${esc(n)}</i>`).join('')}<em>Tempo</em></span>` : ''}${x.intensity ? `<span class="int">${esc(x.intensity)}</span>` : ''}</div>` : ''}
        ${x.notes ? `<div class="nt"><b>Catatan teknik</b>${esc(x.notes)}</div>` : ''}
        ${on ? '<div class="tm"><div class="tring"><b>00:00</b></div><span class="tt"></span></div>' : ''}
        <div class="foot">${/^https?:\/\//.test(x.video) ? `<a class="vid" href="${esc(x.video)}" target="_blank" rel="noopener">${ico('play')}Tonton video</a>` : ''}
        ${on ? '<div class="acts"><button class="b-start" data-act="start">Start</button><button class="b-rest" data-act="rest">Rest</button></div>' : ''}</div>
      </article>`).join('')}</div>`
      : `<div class="empty">${d.src === 'g' && !grp(d.gid) ? `<h3>Kelompok sudah dihapus</h3><p>Edit hari ini untuk memilih kelompok lain.</p><button class="btn-gold" data-go="ds/${d.id}">Edit hari latihan</button>` : `<h3>Belum ada gerakan</h3><p>Kelompok ini masih kosong. Tambahkan gerakan lewat halaman kelompok.</p><button class="btn-gold" data-go="group/${d.gid}">Buka kelompok</button>`}</div>`);
  };
  B.de = (pg, id) => {
    const d = V().days.find((x) => x.id === id);
    if (!d) return;
    pg._items = dayItems(d); pg._day = d;
    if (acct()) $$('.blk', pg).forEach(sync);
  };
  B.ea = (pg, id, no) => {
    const x = no && grp(id)?.items.find((i) => i.no === +no);
    if (!x) return;
    const v = (k, val) => { $('#' + k).value = val; };
    v('f-no', x.no); v('f-name', x.name); v('f-mus', x.muscle === 'Unknown' ? '' : x.muscle); v('f-sets', x.sets);
    if (x.mode === 'dur') {
      A.mode($('[data-act=mode][data-v=dur]'));
      const std = ['20', '30', '60'].includes(String(x.val));
      v('f-dur', std ? x.val : 'c');
      if (!std) { $('#f').classList.add('cus'); v('f-cus', x.val); }
    } else v('f-reps', x.val);
    v('f-tempo', x.tempo); v('f-int', x.intensity); v('f-notes', x.notes); v('f-rest', x.rest); v('f-vid', x.video);
  };
  B.ds = (pg, id) => {
    const d = id && D.days.find((x) => x.id === id);
    if (!d) return;
    $('#wk').textContent = d.weeks;
    const cd = $('#c-day'); $$('button', cd).forEach((b) => b.classList.toggle('on', b.dataset.v === d.day)); cd.classList.add('dis');
    if (d.src === 'c') {
      A.dsm($('[data-act=dsm][data-v=c]'));
      d.list.forEach((p) => {
        const c = $(`.pick input[data-g="${p.gid}"][data-n="${p.no}"]`);
        if (c) { c.checked = true; const o = $('.ord', c.parentNode); o.disabled = false; o.value = p.ord; }
      });
    } else $$('#c-grp button').forEach((b) => b.classList.toggle('on', b.dataset.v === d.gid));
  };

  /* ---------- Router ---------- */
  const PARENT = { group: 'home', ea: 'home', ds: 'exercises', de: 'exercises' };
  let lastAcct = null;
  const route = () => {
    stop();
    let [p, a, c] = (location.hash.slice(1) || 'home').split('/');
    if (!R[p]) p = 'home';
    if (!acct() && (p === 'ea' || p === 'ds')) p = 'home';   // menambah/mengubah data butuh akun; halaman lihat (demo) boleh
    lastAcct = acct()?.userId ?? null;
    const pg = $('#' + p);
    const h = R[p](a, c);
    if (h != null) pg.innerHTML = h;
    B[p] && B[p](pg, a, c);
    $$('.page').forEach((e) => e.classList.toggle('on', e === pg));
    $$('.nav button').forEach((b) => {
      const on = b.dataset.p === (PARENT[p] || p);
      b.classList.toggle('on', on);
      on ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
    });
    scrollTo({ top: 0 });
  };
  /* Render ulang akibat event dari Store (cloud/restore/akun) tanpa lompat ke atas dan tanpa
     merusak form yang sedang diisi atau timer yang sedang berjalan. */
  const refreshView = () => {
    const p = currentPage();
    if (p === 'ea' || p === 'ds' || (p === 'de' && T)) return false;
    const y = scrollY; route(); scrollTo({ top: y });
    return true;
  };
  addEventListener('hashchange', route);
  $$('.nav button').forEach((b) => (b.onclick = () => go(b.dataset.p)));

  /* ---------- Aksi ---------- */
  const dlg = $('#dlg');
  const val = (id) => $('#' + id).value.trim();
  const fail = (m) => { $('#err').textContent = m; };
  const A = {
    newg() { gedit = null; $('#g-h').textContent = 'Kelompok latihan baru'; $('#g-name').value = ''; $('#g-desc').value = ''; $('#gerr').textContent = ''; dlg.showModal(); },
    gcancel() { dlg.close(); },
    gsave() {
      const name = val('g-name');
      if (!name) { $('#gerr').textContent = 'Nama kelompok wajib diisi.'; return; }
      if (gedit) { const o = grp(gedit); o.name = name; o.desc = val('g-desc'); save(); dlg.close(); return route(); }
      const g = { id: 'g' + Date.now(), name, desc: val('g-desc'), items: [] };
      D.groups.push(g); save(); dlg.close(); go('group/' + g.id);
    },
    mode(b) {
      $$('.seg button', b.parentNode).forEach((x) => x.classList.toggle('on', x === b));
      const f = $('#f'); f.classList.toggle('m-reps', b.dataset.v === 'reps'); f.classList.toggle('m-dur', b.dataset.v === 'dur');
    },
    saveex(b) {
      const g = grp(b.dataset.g), dur = $('#f').classList.contains('m-dur'), e = b.dataset.e || '';
      const no = parseInt(val('f-no')), name = val('f-name');
      let tempo = val('f-tempo').replace(/[-—]/g, '–');
      let v = dur ? ($('#f-dur').value === 'c' ? parseInt(val('f-cus')) : +$('#f-dur').value) : +$('#f-reps').value;
      if (!no || no < 1) return fail('Nomor urut harus berupa angka mulai dari 1.');
      if (g.items.some((x) => x.no === no && String(x.no) !== e)) return fail(`Nomor urut ${no} sudah dipakai di kelompok ini.`);
      if (!name) return fail('Nama gerakan wajib diisi.');
      if (!v || v < 5 && dur) return fail('Isi durasi custom minimal 5 detik.');
      if (tempo && !/^\d+–\d+–\d+$/.test(tempo)) return fail('Format tempo harus angka–angka–angka, contoh 3–1–1.');
      const vid = val('f-vid');
      if (vid && !/^https?:\/\//.test(vid)) return fail('Video URL harus diawali http:// atau https://.');
      const o = ({ no, name, muscle: val('f-mus') || 'Unknown', sets: +$('#f-sets').value, mode: dur ? 'dur' : 'reps', val: v, tempo, intensity: val('f-int'), notes: $('#f-notes').value.trim(), rest: parseInt(val('f-rest')) || 90, video: vid });
      e ? (g.items[g.items.findIndex((x) => String(x.no) === e)] = o) : g.items.push(o);
      save(); go('group/' + g.id);
    },
    chip(b) { $$('.on', b.parentNode).forEach((x) => x.classList.remove('on')); b.classList.add('on'); },
    wk(b) { const w = $('#wk'); w.textContent = Math.min(52, Math.max(1, +w.textContent + +b.dataset.d)); },
    dsm(b) {
      $$('.seg button', b.parentNode).forEach((x) => x.classList.toggle('on', x === b));
      const f = $('#f2'); f.classList.toggle('m-g', b.dataset.v === 'g'); f.classList.toggle('m-c', b.dataset.v === 'c');
    },
    savedays(b) {
      const old = b.dataset.e && D.days.find((x) => x.id === b.dataset.e);
      const day = old ? old.day : $('#c-day .on').dataset.v, weeks = +$('#wk').textContent;
      let d = { id: old ? old.id : 'd' + Date.now(), day, weeks };
      if ($('#f2').classList.contains('m-g')) {
        const gid = $('#c-grp .on')?.dataset.v;
        if (!gid) return fail('Pilih kelompok latihan terlebih dulu.');
        if (!grp(gid).items.length) return fail('Kelompok ini masih kosong. Tambahkan gerakan dulu.');
        Object.assign(d, { src: 'g', gid });
      } else {
        const picks = $$('.pick input[type=checkbox]:checked').map((c) => ({ gid: c.dataset.g, no: +c.dataset.n, ord: parseInt($('.ord', c.parentNode).value) }));
        if (!picks.length) return fail('Pilih minimal satu gerakan.');
        if (picks.some((p) => !p.ord || p.ord < 1)) return fail('Isi nomor urut untuk setiap gerakan yang dipilih.');
        if (new Set(picks.map((p) => p.ord)).size < picks.length) return fail('Nomor urut tidak boleh sama.');
        Object.assign(d, { src: 'c', list: picks });
      }
      Object.keys(D.done).forEach((k) => k.startsWith(d.id + ':') && delete D.done[k]);
      D.days = D.days.filter((x) => x.day !== day).concat(d); save(); go('exercises');
    },
    start(b) {
      const blk = b.closest('.blk');
      if (blk.classList.contains('run')) return pauseT();
      const x = $('#de')._items[+blk.dataset.i];
      if (x.mode === 'dur') run(blk, x.val, 'Gerakan berjalan', 'Gerakan selesai');
    },
    rest(b) {
      const blk = b.closest('.blk');
      if (blk.classList.contains('run')) return stop();
      run(blk, $('#de')._items[+blk.dataset.i].rest, 'Istirahat', 'Istirahat selesai');
    },
    chk(b) {
      const blk = b.closest('.blk'), pg = $('#de'), k = pg._day.id + ':' + pg._items[+blk.dataset.i].no;
      if (D.done[k]) delete D.done[k]; else D.done[k] = 1;
      blk.classList.toggle('done', !!D.done[k]); save();
    },
    delex(b) {
      const g = grp(b.dataset.g), e = b.dataset.e;
      ask('Hapus gerakan ini?', 'Gerakan akan dihapus dari kelompok latihan.', () => { g.items = g.items.filter((x) => String(x.no) !== e); save(); go('group/' + g.id); });
    },
    mnedit() {
      $('#mn').close();
      if (mk !== 'g') return go('ds/' + mid);
      const g = grp(mid); gedit = mid; $('#g-h').textContent = 'Edit kelompok latihan';
      $('#g-name').value = g.name; $('#g-desc').value = g.desc || ''; $('#gerr').textContent = ''; dlg.showModal();
    },
    mndel() {
      $('#mn').close();
      if (mk === 'g') {
        const g = grp(mid), used = D.days.filter((x) => x.src === 'g' && x.gid === mid).length;
        return ask('Hapus kelompok latihan?', `${g.name} beserta ${g.items.length} gerakannya akan dihapus.${used ? ` ${used} hari latihan yang memakainya akan menjadi kosong.` : ''}`, () => { D.groups = D.groups.filter((x) => x.id !== mid); save(); route(); });
      }
      const d = D.days.find((x) => x.id === mid);
      ask('Hapus hari latihan?', `${d.day} akan dihapus beserta progress selesainya.`, () => {
        D.days = D.days.filter((x) => x.id !== mid);
        Object.keys(D.done).forEach((k) => k.startsWith(mid + ':') && delete D.done[k]);
        save(); route();
      });
    },
    cfno(b) { $(b.dataset.d ? '#' + b.dataset.d : '#cf').close(); },
    cfyes() {
      $('#cf').close();
      const r = cfFn && cfFn();
      if (r && r.catch) r.catch((e) => { console.error(e); notify('Terjadi kesalahan. Coba lagi.'); });
    },
    resetw() {
      ask('Reset progress minggu ini?', 'Semua centang selesai dihapus dan progress kembali ke 0.', () => {
        D.done = {}; save(); route();
        const a = acct();
        if (a) { // Completion Week tersimpan di profil (cloud); gagal → jangan berpura-pura berhasil
          Svc.updateProfile(a.userId, { completionWeek: (a.profile.completionWeek || 0) + 1 })
            .then((p) => { if (acct()?.userId === a.userId) Store.cacheAccount({ profile: p }); })
            .catch(() => notify('Progress direset, tetapi Completion Week belum tersimpan ke cloud.'));
        }
      });
    },
    popx() { clearTimeout(pt); $('#pop').classList.remove('show'); },

    /* --- Login / daftar --- */
    lmode(b) { lm = b.dataset.v; route(); },
    async login(b) {
      if (authBusy) return;
      const n = val('ln'), p = $('#lp').value;
      if (!n || !p) return pf('Isi username dan kata sandi.');
      if (/[A-Z]/.test(n)) return pf(LOWER_MSG);
      authBusy = true; pf(''); authUI(true, b, 'Memproses...');
      try {
        const acc = await Svc.loginWithUsername(n, p);
        await Store.activateAccount(acc);
        lm = 'n'; route(); toast('Berhasil masuk');
      } catch (e) { pf(errMsg(e)); }
      finally { authBusy = false; authUI(false, b); }
    },
    async reg(b) {
      if (authBusy) return;
      const n = val('rn'), p = $('#rp').value, c = $('#rc').value;
      const e1 = Svc.validateUsername(n); if (e1) return pf(e1);
      const e2 = Svc.validatePassword(p); if (e2) return pf(e2);
      if (p !== c) return pf('Konfirmasi kata sandi tidak sama.');
      authBusy = true; pf(''); authUI(true, b, 'Membuat akun...');
      try {
        const acc = await Svc.registerAccount(n, p, { avatarColor: PAL[rnd(8)] });
        await Store.activateAccount(acc, { fresh: true });
        lm = 'n'; route(); toast('Akun dibuat. Selamat datang!');
      } catch (e) { pf(errMsg(e)); }
      finally { authBusy = false; authUI(false, b); }
    },
    async loginid(b) {
      if (authBusy) return;
      const id = val('li').toUpperCase();
      if (!/^[A-Z]{2}\d{8}[A-Z]$/.test(id)) return pf('Format User ID: 2 huruf, 8 angka, 1 huruf.');
      authBusy = true; pf(''); authUI(true, b, 'Memproses...');
      try {
        const acc = await Svc.loginWithUserId(id);
        await Store.activateAccount(acc);
        lm = 'n'; route(); toast('Berhasil masuk');
      } catch (e) { pf(errMsg(e)); }
      finally { authBusy = false; authUI(false, b); }
    },
    out() {
      const s = Store.getSyncStatus();
      ask('Keluar dari akun?', (s.pending ? 'Perubahan yang belum tersinkron tetap tersimpan di perangkat ini dan disinkronkan saat kamu masuk lagi. ' : '') + 'Kamu bisa masuk lagi dengan username dan sandi atau User ID.', async () => {
        await Store.logout(); lm = 'n'; route(); toast('Berhasil keluar');
      });
    },
    copyid() {
      const t = acct().userId, ok = () => toast('User ID disalin');
      (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(ok, () => {
        const a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select();
        try { document.execCommand('copy'); ok(); } catch (e) { toast('Gagal menyalin'); }
        a.remove();
      });
    },
    prem() { toast('Premium segera hadir'); },
    needlogin() { toast('Masuk dulu untuk menambah atau mengubah data'); go('profile'); },

    /* --- Profil & pengaturan --- */
    editp() {
      const p = acct().profile;
      $('#ep-u').value = p.username || ''; $('#ep-i').value = p.initials || ''; $('#ep-n').value = p.displayName || ''; $('#ep-e').textContent = '';
      $('#ep-c').innerHTML = PAL.map((c) => `<button class="sw${c === p.avatarColor ? ' on' : ''}" data-act="sw" data-v="${c}" style="background:${c}" aria-label="Warna ${c}"></button>`).join('');
      prev(); $('#ep').showModal();
    },
    sw(b) { A.chip(b); prev(); },
    async eps(b) {
      const a = acct(), e = (m) => { $('#ep-e').textContent = m; };
      const ini = val('ep-i').toUpperCase(), disp = val('ep-n').replace(/\s+/g, ' '), uname = val('ep-u');
      const color = $('#ep-c .on')?.dataset.v || a.profile.avatarColor;
      const eu = Svc.validateUsername(uname); if (eu) return e(eu);
      if (!/^[A-Z]{2}$/.test(ini)) return e('Isi tepat dua huruf (A-Z).');
      const ed = Svc.validateDisplayName(disp); if (ed) return e(ed);
      const d = $('#ep'); d.dataset.busy = '1'; $('#ep-x').disabled = true; busyBtn(b, true, 'Menyimpan...'); e('');
      const same = () => acct()?.userId === a.userId;
      try {
        if (uname !== a.profile.username) { await Svc.changeUsername(a.userId, uname); if (same()) Store.cacheAccount({ profile: { username: uname } }); }
        const p = await Svc.updateProfile(a.userId, { displayName: disp, initials: ini, avatarColor: color });
        if (same()) Store.cacheAccount({ profile: p });
        d.close(); route(); toast('Profil diperbarui');
      } catch (er) { e(errMsg(er)); }
      finally { delete d.dataset.busy; $('#ep-x').disabled = false; busyBtn(b, false); }
    },
    settings() { drawSt(); $('#st').showModal(); },

    /* --- Sinkronisasi & Recovery --- */
    sync() { if (!acct()) return; drawSy(); $('#sy').showModal(); },
    async syncnow() { report(await Store.synchronize()); drawSy(); },
    bak() {
      const r = Store.createRecoveryBackup();
      if (r.ok) toast(r.proceeding ? 'Backup dibuat. Memuat data cloud...' : 'Recovery Backup dibuat'); else notify(r.message || 'Gagal membuat Recovery Backup.');
      drawSy();
    },
    pul() {
      ask('Pulihkan Recovery Backup?', 'Memulihkan akan mengganti Data kerja saat ini dengan Recovery Backup yang tersimpan. Recovery Backup itu sendiri tetap tersedia.', () => {
        const r = Store.restoreRecoveryBackup();
        if (!r.ok) return notify(r.message || 'Gagal memulihkan.');
        toast(r.pending ? 'Data dipulihkan. Menunggu sinkronisasi.' : 'Data dipulihkan');
        drawSy(); refreshView();
      }, 'Pulihkan');
    },
    issx() { Store.clearIssue(); },

    /* --- Hapus akun --- */
    delacc() { $('#da-c').textContent = String(100 + rnd(900)); $('#da-i').value = ''; $('#da-e').textContent = ''; $('#da').showModal(); },
    async dayes(b) {
      const d = $('#da');
      if (val('da-i') !== $('#da-c').textContent) { $('#da-e').textContent = 'Kode tidak cocok.'; return; }
      d.dataset.busy = '1'; $('#da-x').disabled = true; busyBtn(b, true, 'Menghapus...'); $('#da-e').textContent = '';
      let r;
      try { r = await Store.deleteActiveAccount(); } catch (e) { r = { ok: false, message: errMsg(e) }; }
      delete d.dataset.busy; $('#da-x').disabled = false; busyBtn(b, false);
      if (r.ok) { d.close(); lm = 'n'; route(); toast('Akun dihapus'); }
      else $('#da-e').textContent = (r.message || 'Penghapusan gagal.') + ' Akunmu belum dihapus dan datamu masih utuh.';
    },

    intro() { openIntro(); },
    introx() { $('#intro').close(); },
    inext() { if (si >= SLIDES.length - 1) return $('#intro').close(); si++; drawSlide(); },
    upd() { openUpd(); },
    updx() { $('#upd').close(); },
    soon() { toast('Fitur ini segera hadir'); },
  };
  const NEEDS_ACCOUNT = new Set(['newg', 'gsave', 'saveex', 'savedays', 'delex', 'mnedit', 'mndel', 'chk', 'start', 'rest', 'resetw']);
  let lp, lf = false;
  document.addEventListener('pointerdown', (e) => {
    const d = e.target.closest('.day, .note');
    if (!d || !acct()) return;   // menu edit/hapus hanya untuk akun
    lf = false; lp = setTimeout(() => { lf = true; menu(d.dataset.id, d.classList.contains('note') ? 'g' : 'd'); }, 550);
  });
  ['pointerup', 'pointercancel'].forEach((t) => document.addEventListener(t, () => clearTimeout(lp)));
  document.addEventListener('scroll', () => clearTimeout(lp), { passive: true });
  document.addEventListener('contextmenu', (e) => { if (e.target.closest('.day, .note')) e.preventDefault(); });
  document.addEventListener('click', (e) => {
    if (lf) { lf = false; return; }
    const a = e.target.closest('[data-act]');
    if (a) {
      if (!acct() && NEEDS_ACCOUNT.has(a.dataset.act)) return A.needlogin();   // pagar cadangan: demo tidak pernah mengubah data
      const r = A[a.dataset.act]?.(a);
      if (r && r.catch) r.catch((er) => { console.error(er); notify('Terjadi kesalahan. Coba lagi.'); });
      return;
    }
    const g = e.target.closest('[data-go]');
    if (g) go(g.dataset.go);
    // Konfirmasi dan hapus akun tidak boleh tertutup tak sengaja; dialog yang sedang memproses juga tidak.
    if (e.target.tagName === 'DIALOG' && !e.target.dataset.busy && !e.target.matches('#cf, #da')) e.target.close();
  });
  document.addEventListener('cancel', (e) => { if (e.target.dataset?.busy) e.preventDefault(); }, true); // tombol Esc saat memproses
  $$('[data-soon]').forEach((b) => b.setAttribute('data-act', 'soon'));
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (e.key === 'Enter' && t.matches('[role=button][data-go]')) return go(t.dataset.go);
    if (e.key === 'Enter' && t.matches('.login input')) { e.preventDefault(); return $('.login [data-primary]')?.click(); }
    if (t.id === 'f-notes' && e.key === 'Enter') { // lanjutkan bullet / numbering
      const s = t.selectionStart, ln = t.value.slice(0, s).split('\n').pop(), m = ln.match(/^(• |(\d+)\. )/);
      if (!m) return;
      e.preventDefault();
      if (ln === m[0]) t.setRangeText('', s - ln.length, s, 'end');
      else t.setRangeText('\n' + (m[2] ? `${+m[2] + 1}. ` : '• '), s, t.selectionEnd, 'end');
    }
  });
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.classList.contains('nm-in')) {
      const v = t.value.replace(/[^A-Za-z0-9_-]/g, ''); if (v !== t.value) t.value = v;
      const box = t.id === 'ep-u' ? $('#ep-e') : $('#perr');          // huruf kapital: error langsung, nilai tidak diubah diam-diam
      if (box) { if (/[A-Z]/.test(v)) box.textContent = LOWER_MSG; else if (box.textContent === LOWER_MSG) box.textContent = ''; }
    }
    if (t.classList.contains('dn-in')) { const v = t.value.replace(/[^A-Za-z0-9 _-]/g, '').replace(/^ +/, '').replace(/ {2,}/g, ' '); if (v !== t.value) t.value = v; }
    if (t.id === 'ep-i') t.value = t.value.replace(/[^A-Za-z]/g, '').toUpperCase();
    if (t.id === 'li') t.value = t.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (t.closest('#ep')) prev();
    if (t.id === 'f-notes' && /^[-*] /m.test(t.value)) { const s = t.selectionStart; t.value = t.value.replace(/^[-*] /gm, '• '); t.setSelectionRange(s, s); }
  });
  document.addEventListener('change', async (e) => {
    const t = e.target;
    if (t.id === 'sy-a') {            // AutoSync (disimpan ke Firebase dulu; gagal → kembali ke nilai sebenarnya)
      const r = await Store.setAutoSync(t.checked);
      if (r.ok) toast(r.settings.autoSync ? 'AutoSync aktif' : 'AutoSync dimatikan');
      else if (r.code !== 'busy' && r.code !== 'stale') notify(r.message || 'Gagal menyimpan pengaturan.');
      drawSy();
    }
    if (t.id === 'st-u') {            // Allow User ID Login (akun, cloud)
      const a = acct(), on = t.checked, er = $('#st-e'); t.disabled = true; er.textContent = '';
      try {
        const s = await Svc.updateSettings(a.userId, { allowUserIdLogin: on });
        if (acct()?.userId === a.userId) Store.cacheAccount({ settings: s });
        toast(on ? 'Login dengan User ID diaktifkan' : 'Login dengan User ID dinonaktifkan');
      } catch (x) { t.checked = !on; er.textContent = errMsg(x); }
      finally { t.disabled = false; }
    }
    if (t.id === 'st-s') { Store.setShowUserId(t.checked); if (currentPage() === 'profile') refreshView(); } // Show User ID (perangkat)
    if (t.id === 'f-dur') $('#f').classList.toggle('cus', t.value === 'c');
    if (t.matches('.pick input[type=checkbox]')) { const o = $('.ord', t.parentNode); o.disabled = !t.checked; if (t.checked) o.focus(); else o.value = ''; }
  });

  /* ---------- Event dari Store (status, data cloud, akun) ---------- */
  Store.subscribe((ev, s) => {
    drawChip(s); drawWarn(s);
    if ($('#sy').open) drawSy();
    if (ev.type === 'account') {
      if (($('#st').open) && acct()) { /* dialog pengaturan menjaga state-nya sendiri */ }
      if ((acct()?.userId ?? null) !== lastAcct || currentPage() === 'profile') refreshView();
    } else if (ev.type === 'data-replaced') {
      if (ev.source === 'server') {
        const shown = refreshView();
        notify((ev.protectedByBackup ? 'Data cloud terbaru dimuat. Perubahan lokalmu aman di Recovery Backup, tekan Pulihkan untuk mengembalikannya.' : 'Data cloud terbaru dimuat.') + (shown ? '' : ' Tutup halaman ini untuk melihat perubahan.'));
      } else refreshView();
    } else if (ev.type === 'blocked') {
      notify('Perubahan lokalmu dilindungi. Buat Recovery Backup untuk memuat data cloud terbaru.');
    } else if (ev.type === 'account-gone') {
      notify('Akun ini sudah dihapus dari cloud. Data di perangkat ini dipertahankan.');
      route();
    }
  });

  /* ---------- Mulai ---------- */
  (async () => {
    const t0 = performance.now(), boot = $('#boot'), bst = $('#boot-st');
    $('#boot-v').textContent = 'Versi ' + VER;
    if (lsGet('esa-session')) bst.textContent = 'Memeriksa akunmu...';
    const slow = setTimeout(() => { bst.textContent = 'Menghubungkan ke server...'; }, 1500);
    let r = { status: 'no-session' };
    try { r = await Store.initializeStorage(); } catch (e) { console.error(e); }
    clearTimeout(slow);
    route(); drawChip(); drawWarn();                                   // isi halaman sebelum layar pemuatan dibuka
    bst.textContent = r.status === 'no-session' ? 'Siap' : r.status === 'offline-ready' ? 'Siap (offline)' : 'Akunmu siap';
    await new Promise((res) => setTimeout(res, Math.max(0, 1000 - (performance.now() - t0))));   // tampil minimal 1 detik agar tidak berkedip
    boot.classList.add('off'); setTimeout(() => boot.remove(), 700);
    if (r.status === 'account-gone') notify('Akun ini sudah dihapus dari cloud. Data di perangkat ini dipertahankan.');
    if (!lsGet('esa-intro')) openIntro();
    else if (lsGet('esa-ver') !== VER) openUpd();
  })();
})();
