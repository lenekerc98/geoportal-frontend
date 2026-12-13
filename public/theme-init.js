// Aplica el tema guardado antes del primer render (evita parpadeo). Externo para cumplir la CSP.
(function () {
  try {
    var savedTheme = localStorage.getItem('catastro_theme_v2') || 'light';
    document.documentElement.setAttribute('data-theme', savedTheme);
  } catch { /* noop */ }
})();
