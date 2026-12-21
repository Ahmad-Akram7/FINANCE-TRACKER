# Ledger

<p align="center">
  <img src="Docs/ledger-overview.svg" alt="Illustrative Ledger desktop and mobile interface overview" width="100%">
</p>

<p align="center">
  <strong>A personal money ledger that runs in your browser and keeps its records on your device.</strong><br>
  Track spending, income, budgets, and money owed without creating an account.
</p>

<p align="center">
  <a href="https://ahmad-akram7.github.io/FINANCE-TRACKER/"><strong>Open Ledger</strong></a>
  ·
  <a href="https://github.com/Ahmad-Akram7/FINANCE-TRACKER/actions/workflows/pages.yml">Deployment workflow</a>
  ·
  <a href="LICENSE">MIT license</a>
</p>

<p align="center">
  <img alt="GitHub Pages deployment" src="https://github.com/Ahmad-Akram7/FINANCE-TRACKER/actions/workflows/pages.yml/badge.svg">
  <img alt="Static web app" src="https://img.shields.io/badge/app-static%20PWA-287653">
  <img alt="No account required" src="https://img.shields.io/badge/account-not%20required-64748b">
</p>

## What Ledger does

Ledger is a small, installable personal finance app. Its browser version is a static web app: there is no application server, account system, bank connection, or remote database.

- **Monthly overview:** see income, spending, net balance, and outstanding debt totals.
- **Transactions:** add, edit, delete, search, and filter income and expenses by month.
- **Debts:** record money you lent or borrowed, track repayments, and mark entries as settled.
- **Budgets:** set recurring monthly limits for individual expense categories and see how much remains.
- **Categories:** create and edit income and expense categories.
- **Currency display:** choose a currency for formatting. Changing the setting does not convert existing amounts.
- **Themes:** use automatic, light, or dark appearance.
- **Backups:** export all Ledger data to JSON, restore a backup, or merge it with the data already on the device.
- **CSV export:** download transaction records for use in a spreadsheet.
- **Install and offline use:** install Ledger from a supported browser. Its service worker caches the app shell for later offline visits.

## Interface

The image above is an illustration of the current app layout, not a captured screenshot. Its figures are sample data.

The app is responsive and uses a compact navigation bar on smaller screens. The main sections are Home, Money, Debts, Budget, and More.

## Open the app

**Live website:** [ahmad-akram7.github.io/FINANCE-TRACKER](https://ahmad-akram7.github.io/FINANCE-TRACKER/)

The website is deployed from the `site/` directory by GitHub Actions. The workflow publishes the contents of that directory to GitHub Pages.

If the site does not load, check the [Pages deployment workflow](https://github.com/Ahmad-Akram7/FINANCE-TRACKER/actions/workflows/pages.yml) and confirm that the repository's Pages source is set to **GitHub Actions** under Settings → Pages.

## Run locally

You need a modern browser and Python for the simplest local server option. No package installation or build step is required.

From the repository root:

```powershell
cd site
python -m http.server 8080
```

Open [http://localhost:8080](http://localhost:8080).

Serve the app over localhost or HTTPS. Service workers do not run from ordinary `file://` URLs.

## Data storage and privacy

Ledger stores its records in the browser on the device where you use it:

| Data | Storage |
|---|---|
| Transactions | IndexedDB, with localStorage fallback |
| Budgets, categories, debts, people, and preferences | Stored in the Ledger data object in IndexedDB, with localStorage fallback |
| App shell | Service-worker cache |

The app does not send financial records to a Ledger server. There is no account, cloud sync, bank integration, or multi-device synchronisation. Data in one browser does not automatically appear on another device.

**Local storage is not encryption.** Anyone with access to the same browser profile may be able to access its stored data. Browser storage can also be cleared by the user, browser settings, or device maintenance. Avoid entering passwords or full account numbers, and keep backup files somewhere secure.

### Back up your data

1. Open **More → Backup and transfer**.
2. Select **Save backup file**.
3. Keep the downloaded JSON file somewhere safe.
4. On another device, open Ledger and choose **Import backup**.

Import offers two options:

- **Merge:** adds records and updates matching records. It does not delete existing records.
- **Replace:** replaces the current Ledger data on that device with the selected backup.

The CSV export contains transaction records. Use the JSON backup when you need to preserve the complete Ledger dataset, including budgets and debt entries.

## GitHub Pages deployment

The workflow is [`.github/workflows/pages.yml`](.github/workflows/pages.yml).

It runs when files under `site/` or the Pages workflow change on `main`, and can also be started manually from the Actions tab. The job uploads `site/` as the Pages artifact and deploys it.

To deploy:

1. Push a change to `site/` on the `main` branch.
2. Open the repository's **Actions** tab.
3. Check the **Deploy Ledger to GitHub Pages** run.
4. Confirm the deployment job succeeds.

The current Pages deployment serves the Ledger browser app at the repository root URL. The old browser interface is no longer part of the deployment.

## Project structure

```text
FINANCE-TRACKER/
├── site/
│   ├── index.html       # App shell and navigation
│   ├── app.js           # UI, interactions, storage, import/export
│   ├── core.js          # Finance calculations and backup validation
│   ├── styles.css       # Responsive interface styles
│   ├── theme.js         # Early theme setup
│   ├── sw.js            # Offline app-shell cache
│   ├── manifest.json    # Installable PWA metadata
│   └── icons/           # App icons
├── Docs/
│   └── ledger-overview.svg
└── .github/
    └── workflows/
        └── pages.yml    # GitHub Pages deployment
```

The browser app is plain HTML, CSS, and JavaScript modules. It does not require a frontend framework or bundler.

## Maintenance notes

- When changing the app shell, update the `VERSION` constant in `site/sw.js` so installed clients receive a new service-worker cache.
- Keep relative asset paths working under the project URL path `/FINANCE-TRACKER/`; GitHub Pages project sites are hosted below the account's domain.
- Test transaction creation, reload persistence, backup export/import, and offline reopening in a browser before relying on a release.
- A successful GitHub Actions run confirms deployment, not the correctness of every browser interaction.

## License

Released under the [MIT License](LICENSE).
