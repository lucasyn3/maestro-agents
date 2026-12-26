// Runs before anything is drawn, so that whoever uses the light theme never sees a dark flash (see src/theme.ts).
try {
  if (localStorage.getItem('maestro.tema') === 'light') document.documentElement.dataset.theme = 'light';
} catch {
  // No storage in private mode: the dark theme it is.
}
