/* ESA Exercise Planner V5.0 — firebase-service.js
   Semua akses ke Realtime Database: akun, profil, pengaturan, appData, hapus akun.
   Tidak menyentuh DOM dan tidak tahu soal localStorage (itu tugas storage-sync.js).

   Setiap fungsi publik melempar EsaError { code, message }.
   `message` sudah berbahasa Indonesia dan aman ditampilkan ke pengguna
   (tidak pernah memuat hash, salt, atau detail internal database). */

import {
  db, configError, ref, get, set, update, remove, runTransaction, onValue, serverTimestamp,
  SCHEMA_VERSION, TIMEOUT_MS, CURRENT_HASH_VERSION, HASH_PARAMS,
} from './firebase-config.js';

/* ============================================================
   Error
   ============================================================ */
const MESSAGES = {
  'not-configured': 'Firebase belum dikonfigurasi. Isi js/firebase-config.js terlebih dulu.',
  'username-invalid': 'Nama pengguna 3-20 karakter: huruf kecil, angka, "-" atau "_", tanpa spasi.',
  'username-lowercase': 'Nama pengguna hanya boleh huruf kecil.',
  'display-invalid': 'Nama tampilan 1-24 karakter: huruf, angka, spasi, "-" atau "_".',
  'password-invalid': 'Kata sandi tidak valid.',
  'userid-invalid': 'Format User ID: 2 huruf, 8 angka, 1 huruf.',
  'profile-invalid': 'Data profil tidak valid.',
  'settings-invalid': 'Pengaturan tidak valid.',
  'data-invalid': 'Struktur data latihan tidak valid, tidak dikirim ke cloud.',
  'username-taken': 'Nama pengguna sudah dipakai.',
  'id-exhausted': 'Gagal membuat User ID unik. Coba lagi.',
  'invalid-credentials': 'Nama atau kata sandi salah.',
  'account-not-found': 'Akun tidak ditemukan.',
  'userid-login-disabled': 'Login dengan User ID dinonaktifkan untuk akun ini. Gunakan nama dan kata sandi.',
  'crypto-unavailable': 'Browser tidak mendukung enkripsi yang dibutuhkan. Buka lewat HTTPS.',
  'permission-denied': 'Akses ke database ditolak. Periksa aturan Realtime Database.',
  'network': 'Tidak bisa terhubung ke server. Periksa koneksi lalu coba lagi.',
  'timeout': 'Server terlalu lama merespons. Coba lagi.',
  'register-failed': 'Pendaftaran gagal. Tidak ada akun yang dibuat, silakan coba lagi.',
  'login-failed': 'Gagal masuk. Coba lagi.',
  'load-failed': 'Gagal mengambil data dari cloud.',
  'save-failed': 'Gagal menyimpan ke cloud.',
  'conflict': 'Data di cloud sudah berubah dari perangkat lain.',
  'delete-failed': 'Penghapusan data di cloud belum terkonfirmasi. Akun belum dihapus.',
  'unknown': 'Terjadi kesalahan. Coba lagi.',
};

export class EsaError extends Error {
  constructor(code, message, cause) {
    super(message || MESSAGES[code] || MESSAGES.unknown);
    this.name = 'EsaError';
    this.code = code;
    if (cause) this.cause = cause;
  }
}

/* Ubah error Firebase / jaringan menjadi EsaError yang ramah pengguna. */
export function toEsaError(e, fallback = 'unknown') {
  if (e instanceof EsaError) return e;
  const text = `${e?.code || ''} ${e?.message || ''}`;
  if (/permission[_-]denied/i.test(text)) return new EsaError('permission-denied', null, e);
  if (e?.code === 'timeout') return new EsaError('timeout', null, e);
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (offline || /network|offline|unavailable|disconnect|failed to fetch/i.test(text)) return new EsaError('network', null, e);
  return new EsaError(fallback, null, e);
}

/* Bungkus fungsi async: error apa pun menjadi EsaError. */
const guard = (fallback, fn) => async (...args) => {
  try { return await fn(...args); } catch (e) { throw toEsaError(e, fallback); }
};

/* Batas waktu. Catatan: RTDB menahan write saat offline sampai tersambung lagi,
   jadi tanpa ini sebuah set() bisa menggantung selamanya. */
const io = (promise, ms = TIMEOUT_MS) => {
  let t;
  const timer = new Promise((_, rej) => { t = setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'timeout' })), ms); });
  return Promise.race([promise, timer]).finally(() => clearTimeout(t));
};

const need = () => {
  if (!db) throw new EsaError('not-configured', /^Inisialisasi/.test(configError) ? configError : null);
  return db;
};
const r = (path) => ref(need(), path);

/* ============================================================
   Validasi & normalisasi
   ============================================================ */
export const PASSWORD_MIN = 6;
export const PASSWORD_MAX = 128;
const USERNAME_RE = /^[a-z0-9_-]{3,20}$/;
const USERID_RE = /^[A-Z]{2}\d{8}[A-Z]$/;
/* Nama tampilan: boleh spasi di tengah (tidak di awal/akhir, tidak ganda). */
const DISPLAY_RE = /^(?=.{1,24}$)[A-Za-z0-9_-]+(?: [A-Za-z0-9_-]+)*$/;

export const normalizeUsername = (u) => String(u ?? '').trim().toLowerCase();
export const normalizeUserId = (id) => String(id ?? '').trim().toUpperCase();
export const isUserId = (id) => typeof id === 'string' && USERID_RE.test(id);
/* Mengembalikan pesan error, atau '' bila valid. */
export const validateUsername = (u) => {
  const v = String(u ?? '').trim();
  if (/[A-Z]/.test(v)) return MESSAGES['username-lowercase'];   // huruf kapital ditolak, bukan diam-diam diubah
  return USERNAME_RE.test(v) ? '' : MESSAGES['username-invalid'];
};
export const validateDisplayName = (n) => (DISPLAY_RE.test(String(n ?? '')) ? '' : MESSAGES['display-invalid']);
export const validatePassword = (p) =>
  (typeof p === 'string' && p.length >= PASSWORD_MIN && p.length <= PASSWORD_MAX ? '' : `Kata sandi ${PASSWORD_MIN}-${PASSWORD_MAX} karakter.`);

export const initialsOf = (n) => ((String(n).match(/[A-Za-z]/g) || []).slice(0, 2).join('') || String(n).slice(0, 2)).toUpperCase().padEnd(2, 'X');

/* Angka acak seragam dan aman secara kriptografi (tanpa modulo bias). */
const randInt = (n) => {
  const limit = Math.floor(0x100000000 / n) * n;
  const a = new Uint32Array(1);
  do { crypto.getRandomValues(a); } while (a[0] >= limit);
  return a[0] % n;
};
/* Format tetap AB12345678C (2 huruf, 8 angka, 1 huruf). */
export const generateUserId = () => {
  const L = () => String.fromCharCode(65 + randInt(26));
  return L() + L() + String(randInt(1e8)).padStart(8, '0') + L();
};

/* ============================================================
   Struktur data latihan
   RTDB tidak menyimpan array/objek kosong dan mengubah array berlubang
   menjadi objek. normalizeAppData mengembalikan bentuk aslinya
   ({groups:[], days:[], done:{}}), jadi data dari server bisa
   dibandingkan persis dengan data lokal (dipakai fingerprint di storage-sync).
   ============================================================ */
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const toArray = (v) => {
  if (Array.isArray(v)) return v.filter((x) => x !== null && x !== undefined);
  if (isObj(v)) return Object.keys(v).sort((a, b) => a - b).map((k) => v[k]).filter((x) => x !== null && x !== undefined);
  return [];
};
export const emptyAppData = () => ({ groups: [], days: [], done: {} });

export function normalizeAppData(raw) {
  if (!isObj(raw)) return emptyAppData();
  return {
    groups: toArray(raw.groups).map((g) => (isObj(g) ? { ...g, items: toArray(g.items) } : g)),
    days: toArray(raw.days).map((d) => (isObj(d) && d.src === 'c' ? { ...d, list: toArray(d.list) } : d)),
    done: isObj(raw.done) ? raw.done : {},
  };
}

export function isValidAppData(d) {
  if (!isObj(d) || !Array.isArray(d.groups) || !Array.isArray(d.days) || !isObj(d.done)) return false;
  const okItem = (x) => isObj(x) && Number.isInteger(x.no) && typeof x.name === 'string';
  const okGroup = (g) => isObj(g) && typeof g.id === 'string' && typeof g.name === 'string' && Array.isArray(g.items) && g.items.every(okItem);
  const okDay = (x) => isObj(x) && typeof x.id === 'string' && typeof x.day === 'string'
    && (x.src === 'g' ? typeof x.gid === 'string' : x.src === 'c' && Array.isArray(x.list) && x.list.every(isObj));
  return d.groups.every(okGroup) && d.days.every(okDay);
}

/* Salinan bersih untuk dikirim: membuang undefined dan field asing (set() menolak undefined). */
function sanitizeAppData(d) {
  if (!isValidAppData(d)) throw new EsaError('data-invalid');
  return JSON.parse(JSON.stringify({ groups: d.groups, days: d.days, done: d.done }));
}

const normalizeSettings = (s) => ({
  allowUserIdLogin: s?.allowUserIdLogin === true, // hilang = tertutup (aman)
  autoSync: s?.autoSync !== false,
});

/* ============================================================
   Hash sandi (Web Crypto, PBKDF2-SHA256)
   BATASAN: hash di sisi klien bukan autentikasi server. Siapa pun yang bisa
   membaca database dapat memakai ulang hash tersebut (replay) atau menebak
   sandi secara offline. Ini keputusan proyek (tanpa Firebase Auth/backend).
   ============================================================ */
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const safeEqual = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
};

async function derive(password, salt, version) {
  const p = HASH_PARAMS[version];
  if (!p) throw new Error('hash version');
  if (!globalThis.crypto?.subtle) throw new EsaError('crypto-unavailable');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(password).normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: p.iterations, hash: p.hash }, key, 256));
}

export async function createCredentials(password) {
  const version = CURRENT_HASH_VERSION;
  const salt = crypto.getRandomValues(new Uint8Array(HASH_PARAMS[version].saltBytes));
  return { passwordHash: await derive(password, salt, version), passwordSalt: b64(salt), hashVersion: version };
}

export async function verifyPassword(password, cred) {
  if (!cred || typeof cred.passwordHash !== 'string' || typeof cred.passwordSalt !== 'string') return false;
  let h;
  try { h = await derive(password, unb64(cred.passwordSalt), cred.hashVersion); } catch (e) {
    if (e instanceof EsaError) throw e;
    return false; // salt rusak / versi hash tak dikenal → dianggap tidak cocok
  }
  return safeEqual(h, cred.passwordHash);
}

/* ============================================================
   Reservasi index (transaksi)
   Catatan penting RTDB: handler transaksi pertama kali dipanggil dengan nilai
   tebakan lokal (sering null) walau server sudah berisi data. Mengembalikan
   `undefined` pada panggilan itu membatalkan transaksi tanpa pernah melihat
   nilai server. Karena itu:
   - reserve: tebakan null → kembalikan nilai; server yang berbeda memicu
     panggilan ulang dengan nilai asli, lalu kita batalkan.
   - release: tebakan null → kembalikan null (tidak berbahaya); nilai milik
     orang lain → batalkan.
   ============================================================ */
async function reserve(path, value, allowSame = false) {
  const tx = await io(runTransaction(r(path), (cur) => (cur == null || (allowSame && cur === value) ? value : undefined)));
  return tx.committed && tx.snapshot.val() === value;
}
async function release(path, value) {
  await io(runTransaction(r(path), (cur) => (cur == null || cur === value ? null : undefined)));
}
const bestEffort = async (fn) => { try { await fn(); } catch (e) { /* pembersihan gagal tidak boleh menutupi error asli */ } };

async function reserveUserId() {
  for (let i = 0; i < 8; i++) {
    const id = generateUserId();
    if (await reserve(`userIdIndex/${id}`, true)) return id;
  }
  throw new EsaError('id-exhausted');
}

/* ============================================================
   Baca akun
   ============================================================ */
async function readAccount(id) {
  const [p, s] = await io(Promise.all([get(r(`users/${id}/profile`)), get(r(`users/${id}/settings`))]));
  if (!p.exists()) return null;
  return { userId: id, profile: p.val(), settings: normalizeSettings(s.val()), rawSettings: s.val() };
}
async function assertAccountExists(id) {
  const s = await io(get(r(`users/${id}/profile/username`)));
  if (!s.exists()) throw new EsaError('account-not-found');
}
const checkId = (userId) => {
  const id = normalizeUserId(userId);
  if (!isUserId(id)) throw new EsaError('userid-invalid');
  return id;
};

export const getAccount = guard('load-failed', async (userId) => {
  const a = await readAccount(checkId(userId));
  if (!a) throw new EsaError('account-not-found');
  return { userId: a.userId, profile: a.profile, settings: a.settings };
});

/* ============================================================
   Registrasi
   Urutan reservasi: User ID dulu, baru username. Alasannya: bila User ID
   bentrok dan harus diganti, index username tidak perlu diubah. (TD menulis
   username dulu; hasil akhirnya sama, hanya aman terhadap bentrok ID.)
   Gagal di langkah mana pun → semua yang sudah dibuat dibatalkan, dan index
   hanya dilepas bila masih bernilai milik kita.
   ============================================================ */
export const registerAccount = guard('register-failed', async (username, password, opts = {}) => {
  const e1 = validateUsername(username);
  if (e1) throw new EsaError('username-invalid', e1);
  const e2 = validatePassword(password);
  if (e2) throw new EsaError('password-invalid', e2);
  const name = String(username).trim();
  const norm = normalizeUsername(name);
  const color = /^#[0-9A-Fa-f]{6}$/.test(opts.avatarColor || '') ? opts.avatarColor : '#7BA7DE';

  need(); // gagal cepat bila Firebase belum dikonfigurasi, sebelum menghabiskan waktu untuk hashing
  const credentials = await createCredentials(password); // hash sebelum menulis apa pun

  let userId = null, nameReserved = false, recordTouched = false;
  try {
    userId = await reserveUserId();
    nameReserved = await reserve(`usernameIndex/${norm}`, userId);
    if (!nameReserved) throw new EsaError('username-taken');

    recordTouched = true;
    await io(set(r(`users/${userId}`), {
      credentials,
      profile: {
        username: name, displayName: name, initials: initialsOf(name), avatarColor: color,
        completionWeek: 0, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      },
      settings: { allowUserIdLogin: true, autoSync: true },
      appData: { schemaVersion: SCHEMA_VERSION, ...emptyAppData(), updatedAt: serverTimestamp() },
    }));
  } catch (e) {
    if (userId) {
      if (recordTouched) await bestEffort(() => io(remove(r(`users/${userId}`))));
      if (nameReserved) await bestEffort(() => release(`usernameIndex/${norm}`, userId));
      await bestEffort(() => release(`userIdIndex/${userId}`, true));
    }
    throw e;
  }

  // Akun sudah tercipta. Gagal membaca ulang tidak boleh membatalkan pendaftaran.
  try {
    const a = await readAccount(userId);
    if (a) return { userId, profile: a.profile, settings: a.settings };
  } catch (e) { /* jatuh ke nilai lokal */ }
  const now = Date.now();
  return {
    userId,
    profile: { username: name, displayName: name, initials: initialsOf(name), avatarColor: color, completionWeek: 0, createdAt: now, updatedAt: now },
    settings: { allowUserIdLogin: true, autoSync: true },
  };
});

/* ============================================================
   Login
   ============================================================ */
export const loginWithUsername = guard('login-failed', async (username, password) => {
  const bad = () => new EsaError('invalid-credentials');
  if (validateUsername(username) || typeof password !== 'string' || !password) throw bad();
  const norm = normalizeUsername(username);

  const userId = (await io(get(r(`usernameIndex/${norm}`)))).val();
  if (!isUserId(userId)) throw bad(); // tidak membedakan "nama tak ada" dan "sandi salah"

  const [c, p, s] = await io(Promise.all([
    get(r(`users/${userId}/credentials`)), get(r(`users/${userId}/profile`)), get(r(`users/${userId}/settings`)),
  ]));
  // Index sisa (mis. nama lama setelah ganti username) tidak boleh bisa dipakai login.
  if (!p.exists() || normalizeUsername(p.val().username) !== norm) throw bad();
  if (!(await verifyPassword(password, c.val()))) throw bad();
  return { userId, profile: p.val(), settings: normalizeSettings(s.val()) };
});

export const loginWithUserId = guard('login-failed', async (userId) => {
  const id = checkId(userId);
  const a = await readAccount(id);
  if (!a) throw new EsaError('account-not-found', 'User ID tidak ditemukan.');
  if (a.rawSettings?.allowUserIdLogin !== true) throw new EsaError('userid-login-disabled');
  return { userId: id, profile: a.profile, settings: a.settings };
});

/* ============================================================
   Profil & pengaturan
   ============================================================ */
export const updateProfile = guard('save-failed', async (userId, patch = {}) => {
  const id = checkId(userId);
  const out = {};
  if ('displayName' in patch) {
    if (typeof patch.displayName !== 'string' || validateDisplayName(patch.displayName)) throw new EsaError('profile-invalid', MESSAGES['display-invalid']);
    out.displayName = patch.displayName;
  }
  if ('initials' in patch) {
    if (!/^[A-Z]{2}$/.test(patch.initials)) throw new EsaError('profile-invalid', 'Isi tepat dua huruf (A-Z).');
    out.initials = patch.initials;
  }
  if ('avatarColor' in patch) {
    if (!/^#[0-9A-Fa-f]{6}$/.test(patch.avatarColor)) throw new EsaError('profile-invalid', 'Warna tidak valid.');
    out.avatarColor = patch.avatarColor;
  }
  if ('completionWeek' in patch) {
    if (!Number.isInteger(patch.completionWeek) || patch.completionWeek < 0) throw new EsaError('profile-invalid', 'Completion Week tidak valid.');
    out.completionWeek = patch.completionWeek;
  }
  if ('username' in patch) throw new EsaError('profile-invalid', 'Ganti username lewat changeUsername().');
  await assertAccountExists(id); // jangan membuat "akun hantu" bila akun sudah dihapus
  await io(update(r(`users/${id}/profile`), { ...out, updatedAt: serverTimestamp() }));
  return (await readAccount(id)).profile;
});

export const updateSettings = guard('save-failed', async (userId, patch = {}) => {
  const id = checkId(userId);
  const out = {};
  for (const k of ['allowUserIdLogin', 'autoSync']) {
    if (k in patch) {
      if (typeof patch[k] !== 'boolean') throw new EsaError('settings-invalid');
      out[k] = patch[k];
    }
  }
  await assertAccountExists(id);
  if (Object.keys(out).length) await io(update(r(`users/${id}/settings`), out));
  return (await readAccount(id)).settings;
});

/* Ganti username dengan jaminan keunikan global:
   reservasi nama baru → perbarui profil → baru lepas nama lama.
   Bila profil gagal diperbarui, reservasi baru dibatalkan. */
export const changeUsername = guard('save-failed', async (userId, newUsername) => {
  const id = checkId(userId);
  const e = validateUsername(newUsername);
  if (e) throw new EsaError('username-invalid', e);
  const name = String(newUsername).trim(), norm = normalizeUsername(name);

  const cur = await io(get(r(`users/${id}/profile/username`)));
  if (!cur.exists()) throw new EsaError('account-not-found');
  const oldNorm = normalizeUsername(cur.val());

  if (norm !== oldNorm) {
    if (!(await reserve(`usernameIndex/${norm}`, id, true))) throw new EsaError('username-taken');
  }
  try {
    await io(update(r(`users/${id}/profile`), { username: name, updatedAt: serverTimestamp() }));
  } catch (err) {
    if (norm !== oldNorm) await bestEffort(() => release(`usernameIndex/${norm}`, id));
    throw err;
  }
  // Nama lama dilepas hanya setelah semuanya berhasil. Gagal di sini tidak fatal:
  // loginWithUsername menolak index sisa karena tidak cocok dengan profil.
  if (norm !== oldNorm) await bestEffort(() => release(`usernameIndex/${oldNorm}`, id));
  return { username: name };
});

/* ============================================================
   Data latihan (appData)
   ============================================================ */
/* Mengembalikan { data, updatedAt, schemaVersion, exists }.
   appData hilang → dataset kosong (tanpa data demo). updatedAt = waktu SERVER. */
export const getAppData = guard('load-failed', async (userId) => {
  const id = checkId(userId);
  const snap = await io(get(r(`users/${id}/appData`)));
  const v = snap.val();
  if (!snap.exists() || !isObj(v)) return { data: emptyAppData(), updatedAt: 0, schemaVersion: SCHEMA_VERSION, exists: false };
  return { data: normalizeAppData(v), updatedAt: Number(v.updatedAt) || 0, schemaVersion: v.schemaVersion || SCHEMA_VERSION, exists: true };
});

/* Pembacaan murah (hanya updatedAt) untuk mendeteksi apakah server berubah sejak sinkron terakhir.
   Mengembalikan { exists, updatedAt }. appData hilang → exists:false; akun hilang → account-not-found. */
export const getAppDataMeta = guard('load-failed', async (userId) => {
  const id = checkId(userId);
  const snap = await io(get(r(`users/${id}/appData/updatedAt`)));
  if (snap.exists()) return { exists: true, updatedAt: Number(snap.val()) || 0 };
  await assertAccountExists(id);
  return { exists: false, updatedAt: 0 };
});

/* Menimpa appData dengan data yang diberikan ("publikasikan data lokal").
   Resolve hanya setelah server mengonfirmasi tulis DAN waktu server berhasil dibaca;
   gagal di mana pun → throw, sehingga pemanggil tidak pernah menandai "tersinkron" secara keliru.

   Opsi { expectedUpdatedAt }: compare-and-set atomik (transaksi). Bila appData di server sudah
   berubah sejak waktu itu (perangkat lain menulis), tulisan dibatalkan dengan EsaError 'conflict'
   dan data server tidak tersentuh. Tanpa opsi ini = publikasi paksa (dipakai tombol Synchronize manual).
   Mengembalikan { updatedAt } (waktu server). */
export const saveAppData = guard('save-failed', async (userId, data, { expectedUpdatedAt } = {}) => {
  const id = checkId(userId);
  const clean = sanitizeAppData(data);
  await assertAccountExists(id);
  const payload = { schemaVersion: SCHEMA_VERSION, ...clean, updatedAt: serverTimestamp() };
  if (expectedUpdatedAt === undefined) {
    await io(set(r(`users/${id}/appData`), payload));
  } else {
    // Handler transaksi pertama dipanggil dengan tebakan lokal (sering null) → boleh menulis;
    // bila server ternyata berisi data lain, handler dipanggil ulang dengan nilai asli dan kita batalkan.
    const tx = await io(runTransaction(r(`users/${id}/appData`), (cur) => {
      if (cur == null) return payload;
      return (Number(cur.updatedAt) || 0) === expectedUpdatedAt ? payload : undefined;
    }));
    if (!tx.committed) throw new EsaError('conflict');
  }
  const t = await io(get(r(`users/${id}/appData/updatedAt`)));
  const updatedAt = Number(t.val());
  if (!updatedAt) throw new EsaError('save-failed');
  return { updatedAt };
});

/* ============================================================
   Hapus akun
   Satu update multi-path atomik: record user + index username + index User ID
   terhapus bersamaan atau tidak sama sekali. Index username hanya ikut dihapus
   bila masih menunjuk ke akun ini. Sukses hanya dilaporkan setelah dibaca ulang
   dan terbukti hilang.
   ============================================================ */
export async function deleteAccount(userId) {
  try {
    const id = checkId(userId);
    const prof = await io(get(r(`users/${id}/profile`)));
    const paths = { [`users/${id}`]: null, [`userIdIndex/${id}`]: null };
    if (prof.exists()) {
      const norm = normalizeUsername(prof.val().username);
      const idx = await io(get(r(`usernameIndex/${norm}`)));
      if (idx.val() === id) paths[`usernameIndex/${norm}`] = null;
    }
    await io(update(ref(need()), paths));
    const check = await io(get(r(`users/${id}/profile`)));
    if (check.exists()) throw new EsaError('delete-failed');
    return true;
  } catch (e) {
    const cause = toEsaError(e, 'delete-failed');
    if (cause.code === 'delete-failed') throw cause;
    throw new EsaError('delete-failed', `${MESSAGES['delete-failed']} (${cause.message})`, e);
  }
}

/* ============================================================
   Koneksi
   ============================================================ */
/* Memanggil cb(true/false) setiap status sambungan ke server Firebase berubah.
   Ini lebih dapat dipercaya daripada navigator.onLine. Mengembalikan fungsi unsubscribe. */
export function subscribeConnection(cb) {
  if (!db) { cb(false); return () => {}; }
  return onValue(ref(db, '.info/connected'), (s) => cb(s.val() === true));
}

/* Uji baca ke database (untuk memverifikasi config + rules). Mengembalikan latensi ms. */
export const pingDatabase = guard('network', async () => {
  const t0 = Date.now();
  await io(get(r('usernameIndex/zz-ping')), 8000);
  return Date.now() - t0;
});
