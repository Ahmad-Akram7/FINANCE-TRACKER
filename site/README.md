# Ledger

A private, offline-first money and debt ledger. No account or remote service is required.

## Run locally

Serve this directory over HTTP (service workers do not run from ordinary `file://` URLs):

```bash
python -m http.server 8080
```

Open `http://localhost:8080`.

## Data and backups

Ledger stores data in IndexedDB, with local storage as a fallback. Use **More → Backup and transfer → Save backup file** regularly. Import supports merge and replace.

## Release notes

The service worker uses a versioned cache. Change `VERSION` in `sw.js` for each release.
