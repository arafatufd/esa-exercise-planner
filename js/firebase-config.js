/* ESA Exercise Planner V5.0 — firebase-config.js
   Hanya inisialisasi Firebase App + Realtime Database dan konstanta bersama.
   Tidak ada logika akun atau data latihan di file ini.

   Semua import Firebase memakai SATU versi SDK (FIREBASE_SDK) agar tidak bentrok.
   File lain tidak boleh meng-import Firebase langsung; ambil dari sini. */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js';
import {
  getDatabase, ref, get, set, update, remove, runTransaction, onValue, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-database.js';

export const FIREBASE_SDK = '11.0.2';

/* ============================================================
   ISI DI SINI — salin dari Firebase Console:
   Project settings → General → Your apps → Web app → firebaseConfig.
   databaseURL ada di Build → Realtime Database (bentuk https://xxxx-default-rtdb.<region>.firebasedatabase.app).
   Jangan isi dengan nilai karangan. Selama masih "ISI_DI_SINI", aplikasi
   menolak semua operasi cloud dengan pesan yang jelas (bukan crash).
   ============================================================ */
export const PLACEHOLDER = 'ISI_DI_SINI';
export const firebaseConfig = {
  apiKey: "AIzaSyCehdMlIrm3V-d2CtwIekS1dLZ-Ogcg618",
  authDomain: "esa-exercise-planner.firebaseapp.com",
  databaseURL: "https://esa-exercise-planner-default-rtdb.firebaseio.com",
  projectId: "esa-exercise-planner",
  storageBucket: "esa-exercise-planner.firebasestorage.app",
  messagingSenderId: "349994700125",
  appId: "1:349994700125:web:99abde63804c378ee42cb4"
};

// Hanya field ini yang wajib untuk Realtime Database.
const REQUIRED = ['apiKey', 'databaseURL', 'projectId', 'appId'];

export const isFirebaseConfigured =
  REQUIRED.every((k) => typeof firebaseConfig[k] === 'string' && firebaseConfig[k].trim() && !firebaseConfig[k].includes(PLACEHOLDER)) &&
  /^https:\/\/.+/.test(firebaseConfig.databaseURL);

/* Instance database. null bila belum dikonfigurasi atau inisialisasi gagal,
   supaya impor modul ini tidak pernah membuat seluruh aplikasi mati. */
export let configError = isFirebaseConfigured ? '' : 'Firebase belum dikonfigurasi.';
export let db = null;
if (isFirebaseConfigured) {
  try {
    db = getDatabase(initializeApp(firebaseConfig));
  } catch (e) {
    configError = 'Inisialisasi Firebase gagal: ' + (e?.message || e);
    db = null;
  }
}

// Fungsi database dipakai ulang oleh firebase-service.js (satu sumber versi SDK).
export { ref, get, set, update, remove, runTransaction, onValue, serverTimestamp };

/* ---------- Konstanta bersama ---------- */
export const SCHEMA_VERSION = 1;          // versi struktur appData
export const TIMEOUT_MS = 15000;          // batas tunggu operasi database
export const CURRENT_HASH_VERSION = 1;    // versi hash untuk akun baru

/* Parameter hash per versi. Akun menyimpan hashVersion, jadi login selalu memakai
   parameter yang sama dengan saat sandi dibuat. Untuk menaikkan iterasi di masa depan:
   tambah versi 2 di sini, ubah CURRENT_HASH_VERSION; akun lama tetap bisa login. */
export const HASH_PARAMS = {
  1: { iterations: 310000, hash: 'SHA-256', saltBytes: 16 },
};
