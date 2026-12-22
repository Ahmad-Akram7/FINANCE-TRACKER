// Runs before first paint so a saved light/dark choice never flashes the wrong theme.
try {
  var t = localStorage.getItem('ledger-theme');
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
} catch (e) {}
