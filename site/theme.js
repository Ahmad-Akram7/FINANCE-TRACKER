// Apply a saved theme before the stylesheet paints to prevent a theme flash.
try {
  const theme = localStorage.getItem('ledger-theme');
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
} catch {
  // Storage may be disabled; the system preference remains the fallback.
}
