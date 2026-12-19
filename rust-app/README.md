# Ledger — Rust edition

Ledger is a local-first personal finance tracker. The browser application is compiled from Rust to WebAssembly; application state, validation, calculations, and interactions live in Rust. The browser provides the storage and file APIs. There is no JavaScript application layer, hosted API, bank connection, or account requirement.

## Run locally

Install the stable Rust toolchain, add the WebAssembly target, and install Trunk:

```sh
rustup target add wasm32-unknown-unknown
cargo install trunk
cd rust-app
trunk serve
```

Open the local address printed by Trunk. Build a production bundle with:

```sh
trunk build --release
```

## Data and privacy

- New Ledger data is stored in this browser profile using local storage.
- Export a JSON backup before clearing browser data or changing devices.
- Restore accepts Ledger JSON backups, including the previous browser app's backup format.
- The previous browser app remains available at `/legacy/` after deployment. Its transaction database uses IndexedDB; open it to export a JSON backup, then restore that file in the Rust app.
- The legacy browser app, Android WebView app, and Python CLI have separate stores. They do not sync.
- The application does not encrypt browser storage, connect to banks, sync across devices, or convert currencies.

## Included workflows

- Income, expense, and savings-transfer records
- Current-month cash-flow summary and category spending
- Search, review, and delete transactions
- Category budgets
- Savings goals
- Person-based khata balances and equal 2–3 person splits
- JSON backup and restore
- Light and dark appearances

## Implementation

- Rust + Yew, compiled to WebAssembly with Trunk
- Serde for validated data serialization
- Browser local storage for local persistence
- No handwritten JavaScript application code

## Design

The interface uses a restrained graphite palette, translucent surfaces with backdrop blur, fine borders, compact navigation, tabular financial figures, and a single mint accent. Glass is reserved for surfaces where it separates content from the page rather than being applied to every control.

The visual cleanup is informed by **unslop** by Damir Sokolovsky, licensed under CC BY 4.0.
