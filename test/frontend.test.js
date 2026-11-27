const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const helpers = require('../assets/js/helpers');
const { renderPublicPage } = require('../src/public-pages');
const root = path.join(__dirname, '..');
const source = file => fs.readFileSync(path.join(root, file), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

async function page(t, file, options = {}) {
  const markup = file === 'admin/index.html' ? source(file) : renderPublicPage(file);
  const dom = new JSDOM(markup, { url: 'https://site.test/' + (options.route || (file === 'index.html' ? '' : file)), runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  await tick();
  const window = dom.window;
  window.__runClassic = code => new vm.Script(code).runInContext(dom.getInternalVMContext());
  window.matchMedia = () => ({ matches: false, addEventListener() {} });
  window.alerts = []; window.alert = message => window.alerts.push(message);
  window.streams = [];
  window.EventSource = class { constructor(url) { this.url = url; window.streams.push(this); } close() { this.closed = true; } };
  if (!window.HTMLDialogElement.prototype.showModal) {
    window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); this.dispatchEvent(new window.Event('close')); };
  }
  window.fetch = async () => ({ ok: true, status: 200, json: async () => ({ success: false, blogs: [], books: [], downloads: [], categories: [] }) });
  if (options.legacyTheme) window.localStorage.setItem('theme-preference', options.legacyTheme);
  window.eval(source('assets/js/helpers.js'));
  if (options.fontSize !== undefined) window.localStorage.setItem('user-font-size', options.fontSize);
  if (file !== 'admin/index.html') {
    window.__runClassic(source('assets/js/accessibility.js'));
    window.__runClassic(source('assets/js/site-header.js'));
    window.__runClassic(source('assets/js/downloads.js'));
  }
  return window;
}
function inlineScripts(window, file) {
  for (const match of source(file).matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (match[1].includes('/assets/admin/admin.js')) window.__runClassic(source('assets/admin/admin.js'));
    if (!/\bsrc\s*=/.test(match[1]) && !match[2].includes('tailwind.config')) window.eval(match[2]);
  }
}

test('all public routes share the homepage header without duplicate control IDs', async t => {
  const headers = [];
  for (const file of ['index.html', 'blog.html', 'post.html']) {
    const window = await page(t, file);
    const header = window.document.querySelector('header');
    headers.push(header.outerHTML);
    assert.equal(header.querySelector('a').getAttribute('href'), '/');
    assert(header.querySelector('a[href="/#research"]'));
    assert(header.textContent.includes('Request Collaboration'));
    const ids = [...window.document.querySelectorAll('[id]')].map(element => element.id);
    assert.equal(ids.length, new Set(ids).size, file);
    assert(window.document.getElementById('site-search-input'));
    if (file === 'blog.html') assert(window.document.getElementById('search-input'));
  }
  assert.equal(headers[0], headers[1]);
  assert.equal(headers[0], headers[2]);
});
test('shared header search, theme, collaboration, and mobile menu work on every public page', async t => {
  for (const file of ['index.html', 'blog.html', 'post.html']) {
    const window = await page(t, file);
    const document = window.document;
    document.querySelector('.open-search-trigger').click();
    assert(!document.getElementById('site-search-modal').classList.contains('hidden'));
    assert.equal(document.activeElement.id, 'site-search-input');
    document.getElementById('site-search-close-btn').click();
    document.querySelector('.open-booking-trigger').click();
    assert(!document.getElementById('site-booking-modal').classList.contains('hidden'));
    document.getElementById('site-booking-close-btn').click();
    document.getElementById('theme-toggle-btn').click();
    assert(document.documentElement.classList.contains('dark'));
    document.getElementById('mobile-menu-btn').click();
    assert.equal(document.getElementById('mobile-drawer').getAttribute('aria-hidden'), 'false');
    assert.equal(document.getElementById('mobile-menu-btn').getAttribute('aria-expanded'), 'true');
    document.querySelector('.mobile-nav-link').dispatchEvent(new window.Event('click'));
    assert.equal(document.getElementById('mobile-drawer').getAttribute('aria-hidden'), 'true');
    assert.equal(document.getElementById('mobile-menu-btn').getAttribute('aria-expanded'), 'false');
  }
});
test('contact delivery errors retain the form and values instead of showing success', async t => {
  const window = await page(t, 'index.html');
  window.fetch = async () => ({ ok: false, status: 500, json: async () => ({ success: false }) });
  window.eval(source('assets/js/main.js')); window.initContactForm();
  const form = window.document.getElementById('contact-form');
  window.document.getElementById('message').value = 'Retain this inquiry';
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await tick();
  assert.equal(form.classList.contains('hidden'), false);
  assert.equal(window.document.getElementById('contact-success-box').classList.contains('hidden'), true);
  assert.equal(window.document.getElementById('message').value, 'Retain this inquiry');
  assert.equal(window.alerts.length, 1);
});
test('successful contact delivery retains the existing confirmation behavior', async t => {
  const window = await page(t, 'index.html');
  window.fetch = async () => ({ ok: true, json: async () => ({ success: 'true' }) });
  window.eval(source('assets/js/main.js')); window.initContactForm();
  window.document.getElementById('contact-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  await tick();
  assert(window.document.getElementById('contact-form').classList.contains('hidden'));
  assert(!window.document.getElementById('contact-success-box').classList.contains('hidden'));
  assert.equal(window.alerts.length, 0);
});
test('search renders malicious text as text without creating executable elements', async t => {
  const window = await page(t, 'index.html');
  window.eval(source('assets/js/main.js')); window.initSearchModal();
  const input = window.document.getElementById('site-search-input');
  const payload = '<img src=x onerror="window.injected=true">';
  input.value = payload; input.dispatchEvent(new window.Event('input', { bubbles: true }));
  const results = window.document.getElementById('site-search-results');
  assert.equal(results.querySelector('img'), null);
  assert(results.textContent.includes(payload));
});
test('quoted article and book titles keep working through bound click handlers', async t => {
  const window = await page(t, 'blog.html');
  inlineScripts(window, 'blog.html');
  const title = "Researcher's Guide";
  const payload = "');window.injected=true;//";
  const calls = [];
  window.promptDownload = (...args) => calls.push(['download', ...args]);
  window.openShareModal = (...args) => calls.push(['share', ...args]);
  window.openReader = (...args) => calls.push(['read', ...args]);
  window.renderBlogs([{ id: 1, title, excerpt: payload, created_at: new Date().toISOString() }]);
  window.document.querySelector('[data-action="download-blog"]').click();
  window.document.querySelector('[data-action="share-blog"]').click();
  assert.equal(calls[0][2], title);
  assert.equal(calls[1][3], payload);
  window.renderBooks([{ id: 2, title: payload, author: title, view_url: '/api/documents/2/view', download_url: '/api/documents/2/download' }]);
  window.document.querySelector('[data-action="read-book"]').click();
  window.document.querySelector('[data-action="download-book"]').click();
  assert.equal(calls[2][4], payload);
  assert.equal(calls[3][2], payload);
  assert.equal(window.injected, undefined);
  assert.equal(window.document.querySelector('[data-action][onclick]'), null);
});
test('admin browser session uses cookies and opens its private stream only after login', async t => {
  const window = await page(t, 'admin/index.html');
  window.localStorage.setItem('admin_token', 'legacy-token');
  window.localStorage.setItem('fish_token', 'legacy-token');
  inlineScripts(window, 'admin/index.html');
  await tick();
  assert.equal(window.localStorage.getItem('admin_token'), null);
  assert.equal(window.localStorage.getItem('fish_token'), null);
  assert.equal(window.streams.length, 0);
  window.fetch = async url => ({ ok: true, status: 200, json: async () => url === '/api/auth/login' ? { success: true, user: { username: 'admin' } } : { success: true, blogs: [], books: [], categories: [], downloads: [] } });
  window.document.getElementById('login-username').value = 'admin';
  window.document.getElementById('login-password').value = 'strong-test-password';
  window.document.getElementById('login-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  await tick();
  assert.equal(window.streams.length, 1);
  assert.equal(window.streams[0].url, '/api/admin/realtime/stream');
  assert.equal(window.localStorage.getItem('admin_token'), null);
  assert(window.document.getElementById('login-section').classList.contains('hidden'));
  window.document.getElementById('logout-btn').click();
  await tick();
  assert.equal(window.streams[0].closed, true);
  assert(!window.document.getElementById('login-section').classList.contains('hidden'));
});
test('CSV export neutralizes formula prefixes and preserves normal quoted values', () => {
  for (const value of ['=WEBSERVICE("https://attacker.test")', '+1+1', '-1+1', '@SUM(A1)', '\t=1', '\n=1', '  =1']) assert(helpers.csvCell(value).startsWith('"\''));
  assert.equal(helpers.csvCell('Reader "Example"'), '"Reader ""Example"""');
  assert.equal(helpers.csvCell('reader@example.com'), '"reader@example.com"');
});
test('public category filters keep one catch-all and still include General content', async t => {
  const window = await page(t, 'blog.html');
  inlineScripts(window, 'blog.html');
  window.renderCategoryPills([{ name: 'General' }, { name: 'All' }, { name: 'Research Guides' }]);
  assert.deepEqual([...window.document.querySelectorAll('.cat-pill')].map(button => button.textContent.trim()), ['All', 'Research Guides']);
  const requests = [];
  window.fetch = async url => {
    requests.push(url);
    return { ok: true, json: async () => url.startsWith('/api/blogs') ? { success: true, blogs: [{ id: 1, title: 'Uncategorized article', category: 'General', published: true }] } : { success: true, books: [] } };
  };
  await window.loadData();
  assert(requests.includes('/api/blogs'));
  assert(window.document.getElementById('items-grid').textContent.includes('Uncategorized article'));
  assert.equal(helpers.categoryLabel('General', 'Article'), 'Article');
});
test('font controls work on every public page and remain within supported sizes', async t => {
  for (const file of ['index.html', 'blog.html', 'post.html']) {
    const window = await page(t, file);
    window.SiteAccessibility.initFontSizeControls();
    assert.equal(window.document.querySelectorAll('#font-scale-plus').length, 1);
    window.document.getElementById('font-scale-plus').click();
    assert.equal(window.document.documentElement.style.fontSize, '17px');
    for (let i = 0; i < 10; i++) window.document.getElementById('font-scale-plus').click();
    assert.equal(window.document.documentElement.style.fontSize, '20px');
    assert(window.document.getElementById('font-scale-plus').disabled);
    for (let i = 0; i < 10; i++) window.document.getElementById('font-scale-minus').click();
    assert.equal(window.document.documentElement.style.fontSize, '14px');
    assert(window.document.getElementById('font-scale-minus').disabled);
    window.document.getElementById('font-scale-reset').click();
    assert.equal(window.document.documentElement.style.fontSize, '16px');
    assert.equal(window.localStorage.getItem('user-font-size'), '16');
  }
});
test('reading size is restored on navigation and invalid stored values are normalized', async t => {
  const first = await page(t, 'blog.html');
  first.document.getElementById('font-scale-plus').click();
  const next = await page(t, 'post.html', { fontSize: first.localStorage.getItem('user-font-size') });
  assert.equal(next.document.documentElement.style.fontSize, '17px');
  const invalid = await page(t, 'post.html', { fontSize: 'not-a-number' });
  assert.equal(invalid.document.documentElement.style.fontSize, '16px');
  const oversize = await page(t, 'blog.html', { fontSize: '1000' });
  assert.equal(oversize.document.documentElement.style.fontSize, '20px');
});
test('reader controls adjust PDF zoom as well as surrounding text', async t => {
  const window = await page(t, 'blog.html');
  inlineScripts(window, 'blog.html');
  window.openReader(1, '/api/documents/1/view', '/api/documents/1/download', 'Publication', 'Author');
  const frame = window.document.getElementById('modal-pdf-iframe');
  assert(frame.src.endsWith('#zoom=100'));
  window.document.getElementById('font-scale-plus').click();
  assert(frame.src.endsWith('#zoom=106'));
  assert.equal(window.document.getElementById('modal-newtab-btn').href, frame.src);
  window.document.getElementById('font-scale-reset').click();
  assert(frame.src.endsWith('#zoom=100'));
  window.closeReader();
  window.document.getElementById('font-scale-plus').click();
  assert.equal(frame.getAttribute('src'), '');
});
test('publication and article headings omit the Live Sync badge', async t => {
  for (const file of ['blog.html', 'post.html']) {
    const window = await page(t, file);
    assert.equal(window.document.getElementById('realtime-status-pill'), null);
    assert.doesNotMatch(window.document.querySelector('header').textContent, /live\s+sync/i);
  }
});
test('admin navigation updates the page and closes the mobile menu', async t => {
  const window = await page(t, 'admin/index.html');
  inlineScripts(window, 'admin/index.html');
  await tick();
  window.showDashboard({ username: 'editor' });
  window.document.getElementById('menu-toggle').click();
  assert.equal(window.document.getElementById('menu-toggle').getAttribute('aria-expanded'), 'true');
  window.document.getElementById('tab-btn-books').click();
  assert.equal(window.document.getElementById('page-title').textContent, 'Publications');
  assert.equal(window.document.getElementById('tab-btn-books').getAttribute('aria-current'), 'page');
  assert.equal(window.document.getElementById('menu-toggle').getAttribute('aria-expanded'), 'false');
  assert.equal(window.document.getElementById('tab-pane-books').classList.contains('hidden'), false);
  assert.equal(window.document.getElementById('tab-pane-blogs').classList.contains('hidden'), true);
});
test('article filters distinguish published content and drafts', async t => {
  const window = await page(t, 'admin/index.html');
  inlineScripts(window, 'admin/index.html');
  await tick();
  window.showDashboard();
  window.fetch = async () => ({ ok: true, status: 200, json: async () => ({ success: true, blogs: [
    { id: 1, title: 'Published research', published: true, category: 'General' },
    { id: 2, title: "Researcher's draft", published: false, category: 'General' },
  ] }) });
  await window.loadAdminBlogs();
  const status = window.document.getElementById('articles-status');
  status.value = 'draft'; status.dispatchEvent(new window.Event('change'));
  assert.equal(window.document.querySelectorAll('#admin-blogs-list tbody tr').length, 1);
  assert(window.document.getElementById('admin-blogs-list').textContent.includes("Researcher's draft"));
  assert.equal(window.document.getElementById('blogs-count').textContent, '2');
  const search = window.document.getElementById('articles-search');
  search.value = 'unmatched'; search.dispatchEvent(new window.Event('input'));
  assert(window.document.getElementById('admin-blogs-list').textContent.includes('No matching articles'));
});
test('article editor submits formatted content and draft status through the existing API', async t => {
  const window = await page(t, 'admin/index.html');
  inlineScripts(window, 'admin/index.html');
  await tick();
  window.showDashboard();
  const sent = [];
  window.fetch = async (url, options = {}) => {
    if (options.method === 'POST') sent.push({ url, body: options.body });
    return { ok: true, status: 200, json: async () => ({ success: true, blogs: [], books: [], categories: [], downloads: [] }) };
  };
  const editor = window.document.getElementById('post-editor');
  editor.innerHTML = '<h2>A useful heading</h2><p>Formatted article content.</p>';
  editor.dispatchEvent(new window.Event('input'));
  window.document.getElementById('post-status').value = 'false';
  window.document.getElementById('post-status').dispatchEvent(new window.Event('change'));
  assert.equal(window.document.getElementById('btn-submit-blog').textContent, 'Save draft');
  window.document.getElementById('form-publish-blog').dispatchEvent(new window.Event('submit', { cancelable: true }));
  await tick(); await tick();
  assert.equal(sent[0].url, '/api/blogs');
  assert.equal(sent[0].body.get('published'), 'false');
  assert.equal(sent[0].body.get('content'), '<h2>A useful heading</h2><p>Formatted article content.</p>');
  assert.equal(editor.innerHTML, '');
  assert.equal(window.document.getElementById('toast-message').textContent, 'Draft saved.');
});
test('admin uses plain product labels and has no prefilled login credentials', async t => {
  const window = await page(t, 'admin/index.html');
  const body = window.document.body.textContent;
  assert.doesNotMatch(body, /\b(neon|live|executive|taxonomy|compiler|console)\b/i);
  assert.equal(window.document.getElementById('login-username').value, '');
  assert.equal(window.document.getElementById('login-password').value, '');
});
test('homepage theme respects the shared preference and migrates the previous key', async t => {
  const window = await page(t, 'index.html', { legacyTheme: 'dark' });
  assert.equal(window.localStorage.getItem('theme'), 'dark');
  assert(window.document.documentElement.classList.contains('dark'));
});

test('category controls are hidden with zero or one distinct category and reset removed filters', async t => {
  const window = await page(t, 'blog.html');
  inlineScripts(window, 'blog.html');
  const filters = window.document.getElementById('category-filters');
  for (const categories of [[], [{ name: 'General' }], [{ name: 'Research' }], [{ name: 'Research' }, { name: 'research' }, { name: 'All' }]]) {
    window.renderCategoryPills(categories);
    assert(filters.classList.contains('hidden'));
    assert.equal(filters.children.length, 0);
  }
  window.renderCategoryPills([{ name: 'Research' }, { name: 'Teaching' }]);
  assert(!filters.classList.contains('hidden'));
  assert.deepEqual([...filters.children].map(element => element.textContent.trim()), ['All', 'Research', 'Teaching']);
  filters.querySelector('[data-cat="Teaching"]').click();
  const requests = [];
  window.fetch = async url => {
    requests.push(url);
    return { ok: true, json: async () => ({ success: true, blogs: [], books: [] }) };
  };
  window.renderCategoryPills([{ name: 'Research' }]);
  await tick();
  assert(filters.classList.contains('hidden'));
  assert(requests.includes('/api/blogs'));
  assert(requests.every(url => !url.includes('category=')));
});
test('related articles use identical text-only cards regardless of cover or category', async t => {
  const window = await page(t, 'post.html');
  inlineScripts(window, 'post.html');
  const posts = [
    { id: 1, title: 'Current' },
    { id: 2, title: 'Covered research', excerpt: 'Research summary', category: 'Research', cover_url: '/assets/img/maryam-avatar.jpg' },
    { id: 3, title: 'Uncovered research', excerpt: 'Article summary', category: 'General' },
    { id: 4, title: '<img src=x onerror=alert(1)>', excerpt: '<script>bad()</script>', category: 'Teaching' },
  ];
  window.renderRelatedArticles(posts, '1');
  const grid = window.document.getElementById('related-grid');
  assert.equal(grid.children.length, 3);
  assert.equal(new Set([...grid.children].map(card => card.className)).size, 1);
  assert.equal(grid.querySelector('img, i, svg, script'), null);
  assert(grid.textContent.includes('<img src=x onerror=alert(1)>'));
  assert.deepEqual([...grid.children].map(card => card.querySelector('span').textContent), ['Read article', 'Read article', 'Read article']);
  window.renderRelatedArticles([posts[0]], 1);
  assert(grid.parentElement.classList.contains('hidden'));
  window.renderRelatedArticles(posts, 1);
  assert(!grid.parentElement.classList.contains('hidden'));
});
test('article and library gates download verified PDFs and retain details after failures', async t => {
  for (const file of ['post.html', 'blog.html']) {
    const window = await page(t, file, { route: file === 'post.html' ? 'blog/7' : 'blog' });
    const document = window.document;
    const article = { id: 7, title: "Reader's Research", slug: 'readers-research', category: 'General', content: '<p>Article</p>', created_at: '2026-11-24' };
    const requests = [];
    const anchors = [];
    let validPdf = false;
    window.URL.createObjectURL = blob => { assert.equal(blob.type, 'application/pdf'); return 'blob:https://site.test/pdf'; };
    window.URL.revokeObjectURL = () => {};
    window.HTMLAnchorElement.prototype.click = function () { anchors.push({ href: this.href, filename: this.download }); };
    window.fetch = async (url, options) => {
      requests.push({ url, options });
      if (url === '/api/blogs/7') return { ok: true, json: async () => ({ success: true, blog: article }) };
      if (url === '/api/blogs') return { ok: true, json: async () => ({ success: true, blogs: [] }) };
      if (url.endsWith('capture-download')) return { ok: true, json: async () => ({ success: true, download_url: '/api/blogs/7/download?ticket=test' }) };
      return new Response(validPdf ? '%PDF-1.7 valid-fixture' : '<html>Error</html>', { headers: { 'content-type': validPdf ? 'application/pdf' : 'text/html' } });
    };
    inlineScripts(window, file);
    if (file === 'post.html') {
      assert(source(file).indexOf('id="post-gate-modal"') < source(file).indexOf('const postGateModal'));
      await window.loadArticle();
      document.querySelector('button[onclick="openArticleDownloadGate()"]')?.click();
      window.openArticleDownloadGate();
    } else window.promptDownload(7, article.title, 'blog');
    const prefix = file === 'post.html' ? 'post-gate' : 'gate';
    const modal = document.getElementById(file === 'post.html' ? 'post-gate-modal' : 'download-gate-modal');
    const form = document.getElementById(file === 'post.html' ? 'post-gate-form' : 'gate-download-form');
    const success = document.getElementById(file === 'post.html' ? 'post-gate-success' : 'gate-success-msg');
    const submit = document.getElementById(prefix + '-submit-btn');
    assert(!modal.classList.contains('hidden'));
    document.getElementById(prefix + '-name').value = 'Reader';
    document.getElementById(prefix + '-email').value = 'reader@example.com';
    form.dispatchEvent(new window.Event('submit', { cancelable: true }));
    await tick(); await tick();
    assert(!form.classList.contains('hidden'));
    assert(success.classList.contains('hidden'));
    assert(!document.getElementById(prefix + '-error').classList.contains('hidden'));
    assert.equal(document.getElementById(prefix + '-name').value, 'Reader');
    assert.equal(submit.disabled, false);
    assert.equal(anchors.length, 0);
    validPdf = true;
    form.dispatchEvent(new window.Event('submit', { cancelable: true }));
    await tick(); await tick();
    assert(form.classList.contains('hidden'));
    assert(!success.classList.contains('hidden'));
    assert.equal(anchors.length, 1);
    assert(anchors[0].href.startsWith('blob:'));
    assert(anchors[0].filename.endsWith('.pdf'));
    const capture = requests.find(request => request.url.endsWith('capture-download'));
    assert.deepEqual(JSON.parse(capture.options.body), { name: 'Reader', email: 'reader@example.com' });
    assert(requests.some(request => request.url === 'https://site.test/api/blogs/7/download?ticket=test'));
  }
});
test('PDF downloader rejects external links and invalid PDF bytes', async t => {
  const window = await page(t, 'blog.html');
  let requests = 0;
  window.fetch = async () => { requests++; return new Response('<html>Invalid</html>', { headers: { 'content-type': 'application/pdf' } }); };
  await assert.rejects(window.SiteDownloads.download('https://other.test/api/blogs/1/download'), /invalid/);
  assert.equal(requests, 0);
  await assert.rejects(window.SiteDownloads.download('/api/blogs/1/download?ticket=test'), /could not be prepared/);
});
