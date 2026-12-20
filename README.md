# ESA Exercise Planner

![Version](https://img.shields.io/badge/version-6.5.0-4F7FBF) ![Stack](https://img.shields.io/badge/stack-HTML%20%7C%20CSS%20%7C%20JavaScript-E3B552) ![Backend](https://img.shields.io/badge/backend-Firebase%20Realtime%20Database-orange)

A lightweight workout planner: build exercise groups, schedule training days, run per-exercise timers and track weekly progress. Accounts are stored in Firebase Realtime Database, so your plan follows you across devices and still works offline.

**Bahasa Indonesia:** aplikasi perencana latihan ringan. Susun kelompok latihan, atur hari latihan, jalankan timer, dan pantau progres mingguan. Data tersimpan per akun di Firebase dan tetap bisa dipakai offline. Antarmuka aplikasi berbahasa Indonesia.

---

## Features

- **Exercise groups and movements:** sets, reps or duration, tempo, intensity, rest time, technique notes and video link.
- **Training days:** assign a group (or a custom mix of movements) to a weekday for a chosen number of weeks.
- **Workout view:** per-movement Start/Rest timers, pause/resume, completion checkmarks, weekly progress ring.
- **Accounts without Firebase Auth:** globally unique lowercase username, auto-generated User ID, optional password-less User ID login, PBKDF2-SHA256 password hashing.
- **Sync:** AutoSync or manual Synchronize, offline support, retry with backoff, compare-and-set uploads so one device cannot silently overwrite another.
- **Recovery Backup:** manual backup and restore on the device. Cloud data is never loaded over unsynced local changes unless a matching Recovery Backup protects them. There is no automatic merge.
- **Account management:** edit profile (display name may contain spaces), change username, account settings, full account deletion (cloud and local, success reported only after verification).
- **Demo mode:** before logging in, a read-only sample plan is shown. Adding or changing anything requires an account.
- **UI:** mobile-first, light/dark theme, animated splash screen, installable icons and link-preview image.

## Tech stack

Vanilla HTML, CSS and JavaScript (ES modules). No build step and no framework. The only dependency is the Firebase JS SDK (modular, v11.0.2), loaded from the official CDN.

## Project structure

```
index.html              App shell and dialogs
style.css               All styles (themes, layouts, components)
database.rules.json     Firebase Realtime Database security rules
FIREBASE-SETUP.md       Detailed Firebase setup and rules checklist
js/
  firebase-config.js    Your Firebase project config (you fill this in)
  firebase-service.js   Accounts, hashing, profile, settings, cloud read/write
  storage-sync.js       Local storage, sync engine, Recovery Backup
  script.js             UI and workout logic
img/                    Favicons, app icons, Open Graph image, web manifest
```

## Getting started

1. **Create a Firebase project** and a **Realtime Database**. Do not enable Firebase Authentication; the app does not use it.
2. **Fill in `js/firebase-config.js`** with the values from your Firebase web app (replace every `ISI_DI_SINI` in `firebaseConfig`). Leave the `PLACEHOLDER` constant as it is. Without a valid config the app shows a notice and login does not work.
3. **Publish the rules:** copy `database.rules.json` into Firebase Console, Realtime Database, Rules, then Publish. Re-publish after every update of this file.
4. **Serve the folder over HTTP.** ES modules do not run from `file://`:
   ```bash
   python3 -m http.server 8080
   # open http://localhost:8080
   ```
5. Optional: deploy to **GitHub Pages** (Settings, Pages, deploy from branch). Add your domain to Firebase authorized settings if you restrict API key usage.

Full details and a rules test checklist are in [`FIREBASE-SETUP.md`](FIREBASE-SETUP.md).

## Data and storage model

Working data keeps one shape per account: `{ groups, days, done }`.

| Where | What |
|---|---|
| Firebase `usernameIndex/`, `userIdIndex/` | Global uniqueness of usernames and User IDs |
| Firebase `users/{id}/` | `credentials`, `profile`, `settings`, `appData` |
| `localStorage` `esa-data:{id}` | Working data of the account on this device |
| `localStorage` `esa-recovery:{id}` | Recovery Backup |
| `localStorage` `esa-sync:{id}` | Sync metadata (revisions, pending changes) |
| `localStorage` `esa-session` | Active session and cached profile (for offline start) |

## Security notes

This app has **no backend and no Firebase Authentication**. Please understand the limits:

- Passwords are hashed in the browser with PBKDF2-SHA256 and a per-user salt. This protects against plaintext storage, but a client-side hash is not equal to server-side authentication.
- Security rules can validate data shape and restrict broad access, but without Firebase Auth they cannot prove who is writing. Treat the database as suitable for personal and low-risk data, not sensitive information.
- Never commit service-account keys. The Firebase web config is not a secret, but restrict your API key in Google Cloud Console where possible.
- Password-less User ID login can be turned off per account in Account Settings.

## Link preview and icons

Icons and the Open Graph image live in `img/`. In `index.html`, replace every `GANTI-URL-SITUS` with your absolute site URL (for example `https://username.github.io/repo-name`); social scrapers require absolute URLs. See [`img/README.md`](img/README.md) for file specs.

## Known limitations

- Two tabs on the same account on the same device can overwrite each other's local data.
- Manual Synchronize publishes this device's data and can overwrite newer cloud data (the app warns before and after).
- The Completion Week counter may miss an increment if it was done offline.
- There is no import of data from versions before 5.0.0.

## Changelog

- **6.5.0:** sidebar logo alignment fixed on tablet/desktop, mobile top navbar height locked.
- **6.1.0:** demo mode, spaces allowed in display name, lowercase-only usernames, consistent navbar height, centered User ID, new splash screen, favicons and Open Graph image.
- **5.0.0:** Firebase Realtime Database accounts, per-account data, AutoSync and manual sync, Recovery Backup, account deletion.
- **4.0.0:** local-only planner with groups, training days, timers and weekly progress.

## License

No license has been set yet. Add a `LICENSE` file to state how others may use this code.
