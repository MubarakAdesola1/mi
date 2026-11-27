(function (root, factory) {
  const helpers = factory();
  if (typeof module === 'object' && module.exports) module.exports = helpers;
  else {
    root.SiteHelpers = helpers;
    if (!localStorage.getItem('theme') && localStorage.getItem('theme-preference')) {
      localStorage.setItem('theme', localStorage.getItem('theme-preference'));
    }
  }
})(typeof window === 'undefined' ? globalThis : window, function () {
  function escapeHtml(value) {
    return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function csvCell(value) {
    let clean = String(value ?? '');
    if (/^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(clean)) clean = "'" + clean;
    return '"' + clean.replace(/"/g, '""') + '"';
  }
  function categoryLabel(value, fallback) {
    const category = typeof value === 'string' ? value.trim() : '';
    return category && !/^(all|general)$/i.test(category) ? category : fallback;
  }
  return { escapeHtml, csvCell, categoryLabel };
});
