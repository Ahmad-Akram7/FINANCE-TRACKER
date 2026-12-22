# Ledger for Android

A private, local-first personal finance app for Android.

## Download

Get the latest **Ledger-Finance-Tracker.apk** from [GitHub Releases](https://github.com/Ahmad-Akram7/FINANCE-TRACKER/releases).

## Build

The Android package uses Capacitor to bundle the app assets from `site/` into an Android WebView. The `site/` directory is retained strictly as the Android app's local UI bundle; it is not deployed as a website and does not require a hosted URL.

The GitHub Actions workflow builds a debug APK:

1. Installs Node.js and Java 21.
2. Installs Capacitor 7.
3. Generates the Android wrapper and copies the bundled app assets.
4. Builds `android/app/build/outputs/apk/debug/app-debug.apk`.
5. Uploads the APK and attaches it to a GitHub Release.

Run the workflow manually from **Actions → Build Android APK and publish GitHub Release → Run workflow**. Automatic builds run when the Android UI bundle or Android workflow documentation changes on `main`.

## Local data and privacy

- Data is stored locally in the Android app's WebView storage.
- The Android app does not require a website, hosted API, bank connection, account, or cloud sync.
- Android app data is separate from data in other browser installations.
- Export JSON backups regularly. Storage is not encrypted at rest.

## Project layout

- `site/` — local HTML, CSS, JavaScript, and icons bundled inside the Android APK.
- `.github/workflows/android-apk-release.yml` — Android build and release automation.
- `Docs/ANDROID-APK.md` — installation, backup, and Android testing notes.
- `LICENSE` — project license.

## Signing

Workflow builds are debug-signed for testing. A production signing key is not configured. Do not treat debug APKs as production releases.
