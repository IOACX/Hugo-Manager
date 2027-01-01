(() => {
  let preference;
  try { preference = localStorage.getItem('theme'); } catch { /* use system */ }
  document.documentElement.dataset.theme = preference === 'light' || preference === 'dark'
    ? preference : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
})();
