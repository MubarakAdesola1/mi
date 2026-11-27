'use strict';

const $ = id => document.getElementById(id);
const setHidden = (element, hidden) => element?.classList.toggle('hidden', hidden);
const escapeHtml = value => SiteHelpers.escapeHtml(value);
const icon = name => `<svg class="icon" aria-hidden="true"><use href="#icon-${name}"></use></svg>`;
const dateLabel = value => value && !Number.isNaN(new Date(value).getTime()) ? new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
let authenticated = false;
let adminEventSource = null;
let activeTab = 'blogs';
let allAdminBlogs = [];
let allAdminBooks = [];
let allLeads = [];
let currentCategories = [];
let toastTimer;

const sections = {
  blogs: { title: 'Articles', description: 'Manage the articles on your website.', action: 'New article', target: 'write-blog', hash: 'articles' },
  books: { title: 'Publications', description: 'Manage your documents, research guides and toolkits.', action: 'Upload publication', target: 'upload', hash: 'publications' },
  leads: { title: 'Readers', description: 'Reader registrations from article and publication downloads.', hash: 'readers' },
  cats: { title: 'Categories', description: 'Organise your articles and publications.', hash: 'categories' },
  'write-blog': { title: 'New article', description: 'Write an article or save a draft for later.', hash: 'new-article' },
  upload: { title: 'Upload publication', description: 'Add a PDF document to your publication library.', hash: 'upload-publication' },
  write: { title: 'Create document', description: 'Turn your written content into a PDF publication.', hash: 'create-document' },
};

function notify(message, type = 'success') {
  const toast = $('admin-toast');
  clearTimeout(toastTimer);
  $('toast-message').textContent = message;
  $('toast-icon').innerHTML = icon(type === 'error' ? 'warning' : 'check');
  toast.classList.toggle('is-error', type === 'error');
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
  setHidden(toast, false);
  toastTimer = setTimeout(() => setHidden(toast, true), 5500);
}
$('toast-close').addEventListener('click', () => setHidden($('admin-toast'), true));

function toggleMenu(open) {
  document.body.classList.toggle('menu-open', open);
  $('menu-toggle').setAttribute('aria-expanded', String(open));
  $('menu-toggle').setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
  document.body.style.overflow = open ? 'hidden' : '';
  if (open) $('admin-sidebar').querySelector('.is-active')?.focus();
}
$('menu-toggle').addEventListener('click', () => toggleMenu(!document.body.classList.contains('menu-open')));
$('mobile-backdrop').addEventListener('click', () => toggleMenu(false));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && document.body.classList.contains('menu-open')) { toggleMenu(false); $('menu-toggle').focus(); }
  if (event.key === 'Tab' && document.body.classList.contains('menu-open')) {
    const items = [...$('admin-sidebar').querySelectorAll('a, button')].filter(element => !element.classList.contains('hidden'));
    if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items.at(-1).focus(); }
    else if (!event.shiftKey && document.activeElement === items.at(-1)) { event.preventDefault(); items[0].focus(); }
  }
});

function updateThemeButton() {
  const dark = document.documentElement.classList.contains('dark');
  $('theme-btn').innerHTML = icon(dark ? 'sun' : 'moon');
  $('theme-btn').setAttribute('aria-label', dark ? 'Use light theme' : 'Use dark theme');
}
$('theme-btn').addEventListener('click', () => {
  document.documentElement.classList.toggle('dark');
  localStorage.setItem('theme', document.documentElement.classList.contains('dark') ? 'dark' : 'light');
  updateThemeButton();
});
updateThemeButton();

function switchTab(name, updateUrl = true) {
  if (!sections[name]) return;
  activeTab = name;
  Object.keys(sections).forEach(key => {
    const button = $(`tab-btn-${key}`);
    button.classList.toggle('is-active', key === name);
    if (key === name) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
    setHidden($(`tab-pane-${key}`), key !== name);
  });
  const section = sections[name];
  $('page-title').textContent = section.title;
  $('header-location').textContent = section.title;
  $('page-description').textContent = section.description;
  document.title = `${section.title} — Maryam Irekeola`;
  setHidden($('primary-action'), !section.action);
  if (section.action) $('primary-action-label').textContent = section.action;
  setHidden($('summary-strip'), !['blogs', 'books', 'leads'].includes(name));
  toggleMenu(false);
  if (updateUrl) history.replaceState(null, '', `#${section.hash}`);
}
document.querySelectorAll('[data-tab]').forEach(button => button.addEventListener('click', () => switchTab(button.dataset.tab)));
$('primary-action').addEventListener('click', () => switchTab(sections[activeTab].target));

function showLogin() {
  authenticated = false;
  if (adminEventSource) { adminEventSource.close(); adminEventSource = null; }
  localStorage.removeItem('admin_token');
  localStorage.removeItem('fish_token');
  document.body.classList.remove('authenticated');
  toggleMenu(false);
  setHidden($('auth-loading'), true);
  setHidden($('login-section'), false);
  setHidden($('dashboard-section'), true);
  setHidden($('admin-sidebar'), true);
  setHidden($('admin-breadcrumb'), true);
  setHidden($('logout-btn'), true);
  if ($('modal-edit-blog').open) closeEditBlogModal();
  if ($('confirm-dialog').open) $('confirm-dialog').close();
}
function showDashboard(user = {}) {
  authenticated = true;
  document.body.classList.add('authenticated');
  setHidden($('auth-loading'), true);
  setHidden($('login-section'), true);
  setHidden($('dashboard-section'), false);
  setHidden($('admin-sidebar'), false);
  setHidden($('admin-breadcrumb'), false);
  setHidden($('logout-btn'), false);
  $('account-name').textContent = user.username || 'Administrator';
  $('account-avatar').textContent = (user.username || 'MI').slice(0, 2).toUpperCase();
  initAdminRealtime();
}
async function api(url, options = {}) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && url !== '/api/auth/login') showLogin();
  if (!response.ok || !data.success) throw new Error(data.error || 'The request could not be completed. Please try again.');
  return data;
}
async function loadDashboard() { await Promise.all([loadAdminBlogs(), loadAdminBooks(), loadCategories(), loadLeads()]); }
async function checkAuth() {
  try {
    const response = await fetch('/api/auth/me');
    const data = await response.json();
    if (!response.ok || !data.success) return showLogin();
    showDashboard(data.user);
    await loadDashboard();
  } catch { showLogin(); }
}
$('login-form').addEventListener('submit', async event => {
  event.preventDefault();
  setHidden($('login-error'), true);
  const button = $('login-submit-btn');
  setBusy(button, true, 'Signing in…');
  try {
    const data = await api('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: $('login-username').value, password: $('login-password').value }) });
    $('login-password').value = '';
    showDashboard(data.user);
    await loadDashboard();
  } catch (error) { $('login-error-msg').textContent = error.message; setHidden($('login-error'), false); }
  finally { setBusy(button, false); }
});
$('logout-btn').addEventListener('click', async () => {
  try { await api('/api/auth/logout', { method: 'POST' }); showLogin(); }
  catch (error) { if (authenticated) notify(error.message, 'error'); }
});
localStorage.removeItem('admin_token');
localStorage.removeItem('fish_token');

function setBusy(button, busy, message = 'Saving…') {
  if (busy) { button.dataset.original = button.innerHTML; button.innerHTML = `<span class="spinner" aria-hidden="true"></span>${escapeHtml(message)}`; }
  else if (button.dataset.original) { button.innerHTML = button.dataset.original; delete button.dataset.original; }
  button.disabled = busy;
  button.setAttribute('aria-busy', String(busy));
}
function showError(key, error) {
  const notice = $(`${key}-error`);
  notice.querySelector('span').textContent = error.message || 'Could not load this content. Please try again.';
  setHidden(notice, false);
}
function clearError(key) { setHidden($(`${key}-error`), true); }
function emptyState(name, filtered = false) {
  const article = name === 'articles';
  return `<div class="empty-state">${icon(article ? 'articles' : 'publications')}<h3>${filtered ? `No matching ${name}` : `No ${name} yet`}</h3><p>${filtered ? 'Try a different search or filter.' : article ? 'Write your first article to get started.' : 'Add your first PDF document to the library.'}</p>${filtered ? '' : `<button class="button" type="button" data-empty-action>${icon('plus')}${article ? 'New article' : 'Upload publication'}</button>`}</div>`;
}
function thumbnail(url, fallbackIcon) {
  let safe = '';
  if (typeof url === 'string' && !url.includes('maryam-avatar.jpg')) {
    if (/^\/(?:assets|api)\//.test(url)) safe = url;
    else { try { const parsed = new URL(url); if (parsed.protocol === 'https:') safe = parsed.href; } catch {} }
  }
  return `<span class="item-thumbnail">${safe ? `<img src="${escapeHtml(safe)}" alt="" loading="lazy" />` : icon(fallbackIcon)}</span>`;
}
function handleImageErrors(container) {
  container.querySelectorAll('img').forEach(image => image.addEventListener('error', () => { image.parentElement.innerHTML = icon('articles'); }));
}

async function loadAdminBlogs() {
  if (!authenticated) return;
  clearError('blogs');
  setHidden($('admin-blogs-loading'), false);
  setHidden($('admin-blogs-list'), true);
  try {
    const data = await api('/api/admin/blogs');
    allAdminBlogs = data.blogs || [];
    $('blogs-count').textContent = allAdminBlogs.length;
    filterAndRenderBlogs();
    if (currentCategories.length) renderCategories();
  } catch (error) { if (authenticated) showError('blogs', error); }
  finally { setHidden($('admin-blogs-loading'), true); }
}
function filterAndRenderBlogs() {
  const query = $('articles-search').value.trim().toLowerCase();
  const status = $('articles-status').value;
  renderAdminBlogs(allAdminBlogs.filter(post => (!query || `${post.title} ${post.author || ''} ${post.excerpt || ''}`.toLowerCase().includes(query)) && (status === 'all' || (status === 'published' ? post.published : !post.published))));
}
function renderAdminBlogs(blogs) {
  const list = $('admin-blogs-list');
  setHidden(list, false);
  $('article-result-count').textContent = `${blogs.length} ${blogs.length === 1 ? 'article' : 'articles'}`;
  if (!blogs.length) {
    list.innerHTML = emptyState('articles', allAdminBlogs.length > 0);
    list.querySelector('[data-empty-action]')?.addEventListener('click', () => switchTab('write-blog'));
    return;
  }
  list.innerHTML = `<table class="content-table"><thead><tr><th scope="col">Title</th><th scope="col">Category</th><th scope="col">Status</th><th scope="col">Updated</th><th scope="col" class="actions-cell"><span class="sr-only">Actions</span></th></tr></thead><tbody></tbody></table>`;
  blogs.forEach(post => {
    const row = document.createElement('tr');
    row.innerHTML = `<td><div class="item-title">${thumbnail(post.cover_url, 'articles')}<div class="item-copy"><button class="title-link item-name" type="button" data-edit>${escapeHtml(post.title)}</button><p class="item-subtitle">${escapeHtml(post.excerpt || post.author || '')}</p></div></div></td>
      <td><span class="category-label">${escapeHtml(post.category || 'General')}</span></td>
      <td><span class="status-badge ${post.published ? 'published' : ''}"><span class="status-dot"></span>${post.published ? 'Published' : 'Draft'}</span></td>
      <td class="date-cell">${dateLabel(post.updated_at || post.created_at)}</td>
      <td class="actions-cell"><div class="row-actions">${post.published ? `<a href="/blog/${encodeURIComponent(post.id)}" target="_blank" rel="noopener" class="icon-button" aria-label="View article" title="View article">${icon('external')}</a>` : ''}<button type="button" class="icon-button" data-edit aria-label="Edit article" title="Edit article">${icon('edit')}</button><button type="button" class="icon-button danger" data-delete aria-label="Delete article" title="Delete article">${icon('delete')}</button></div></td>`;
    row.querySelectorAll('[data-edit]').forEach(button => button.addEventListener('click', () => openEditBlogModal(post.id)));
    row.querySelector('[data-delete]').addEventListener('click', () => deleteBlog(post.id));
    list.querySelector('tbody').appendChild(row);
  });
  handleImageErrors(list);
}
$('articles-search').addEventListener('input', filterAndRenderBlogs);
$('articles-status').addEventListener('change', filterAndRenderBlogs);

async function loadAdminBooks() {
  if (!authenticated) return;
  clearError('books');
  setHidden($('admin-books-loading'), false);
  setHidden($('admin-books-list'), true);
  try {
    const data = await api('/api/books');
    allAdminBooks = data.books || [];
    $('books-count').textContent = allAdminBooks.length;
    filterAndRenderBooks();
    if (currentCategories.length) renderCategories();
  } catch (error) { if (authenticated) showError('books', error); }
  finally { setHidden($('admin-books-loading'), true); }
}
function filterAndRenderBooks() {
  const query = $('publications-search').value.trim().toLowerCase();
  const category = $('publications-category').value;
  renderAdminBooks(allAdminBooks.filter(book => (!query || `${book.title} ${book.author || ''} ${book.description || ''}`.toLowerCase().includes(query)) && (category === 'all' || category === book.category)));
}
function renderAdminBooks(books) {
  const list = $('admin-books-list');
  setHidden(list, false);
  $('publication-result-count').textContent = `${books.length} ${books.length === 1 ? 'publication' : 'publications'}`;
  if (!books.length) {
    list.innerHTML = emptyState('publications', allAdminBooks.length > 0);
    list.querySelector('[data-empty-action]')?.addEventListener('click', () => switchTab('upload'));
    return;
  }
  list.innerHTML = `<table class="content-table"><thead><tr><th scope="col">Title</th><th scope="col">Category</th><th scope="col">Pages</th><th scope="col">Added</th><th scope="col" class="actions-cell"><span class="sr-only">Actions</span></th></tr></thead><tbody></tbody></table>`;
  books.forEach(book => {
    const row = document.createElement('tr');
    row.innerHTML = `<td><div class="item-title">${thumbnail(book.cover_url, 'publications')}<div class="item-copy"><a class="title-link item-name" href="/api/documents/${encodeURIComponent(book.id)}/view" target="_blank" rel="noopener">${escapeHtml(book.title)}</a><p class="item-subtitle">${escapeHtml(book.author || book.description || '')}</p></div></div></td>
      <td><span class="category-label">${escapeHtml(book.category || 'General')}</span></td><td class="date-cell">${escapeHtml(book.page_count ?? '—')}</td><td class="date-cell">${dateLabel(book.created_at)}</td>
      <td class="actions-cell"><div class="row-actions"><a href="/api/documents/${encodeURIComponent(book.id)}/view" class="icon-button" target="_blank" rel="noopener" title="View PDF" aria-label="View PDF">${icon('external')}</a><button type="button" class="icon-button danger" data-delete aria-label="Delete publication" title="Delete publication">${icon('delete')}</button></div></td>`;
    row.querySelector('[data-delete]').addEventListener('click', () => deleteBook(book.id));
    list.querySelector('tbody').appendChild(row);
  });
  handleImageErrors(list);
}
$('publications-search').addEventListener('input', filterAndRenderBooks);
$('publications-category').addEventListener('change', filterAndRenderBooks);

async function loadLeads() {
  if (!authenticated) return;
  clearError('leads');
  setHidden($('leads-loading'), false);
  setHidden($('leads-table-container'), true);
  setHidden($('leads-empty'), true);
  try { const data = await api('/api/admin/downloads'); allLeads = data.downloads || []; $('leads-count').textContent = allLeads.length; filterAndRenderLeads(); }
  catch (error) { if (authenticated) showError('leads', error); }
  finally { setHidden($('leads-loading'), true); }
}
function filterAndRenderLeads() {
  const query = $('leads-search-input').value.trim().toLowerCase();
  const type = $('leads-filter-type').value;
  renderLeads(allLeads.filter(lead => (!query || `${lead.visitor_name || ''} ${lead.visitor_email || ''} ${lead.book_title || ''}`.toLowerCase().includes(query)) && (type === 'all' || type === (lead.item_type || 'book'))));
}
function renderLeads(leads) {
  $('leads-count').textContent = allLeads.length;
  setHidden($('leads-table-container'), !leads.length);
  setHidden($('leads-empty'), !!leads.length);
  $('leads-empty').querySelector('h3').textContent = allLeads.length ? 'No matching readers' : 'No readers yet';
  $('leads-empty').querySelector('p').textContent = allLeads.length ? 'Try a different search or source.' : 'Reader registrations will appear here.';
  $('readers-result-count').textContent = `${leads.length} ${leads.length === 1 ? 'registration' : 'registrations'}`;
  $('leads-tbody').innerHTML = leads.map(lead => `<tr><td class="reader-name">${escapeHtml(lead.visitor_name)}</td><td><a href="mailto:${escapeHtml(lead.visitor_email)}">${escapeHtml(lead.visitor_email)}</a></td><td><span class="status-badge">${lead.item_type === 'blog' ? 'Article' : 'Publication'}</span></td><td class="source-title">${escapeHtml(lead.book_title)}</td><td class="date-cell">${dateLabel(lead.created_at)}</td></tr>`).join('');
  $('btn-export-csv').disabled = !allLeads.length;
}
$('leads-search-input').addEventListener('input', filterAndRenderLeads);
$('leads-filter-type').addEventListener('change', filterAndRenderLeads);
$('btn-export-csv').addEventListener('click', () => {
  if (!allLeads.length) return;
  const headers = 'Reader Name,Email Address,Source Type,Document Title,Timestamp\n';
  const rows = allLeads.map(lead => [lead.visitor_name, lead.visitor_email, lead.item_type === 'blog' ? 'Article' : 'Publication', lead.book_title, new Date(lead.created_at).toISOString()].map(SiteHelpers.csvCell).join(',')).join('\n');
  const url = URL.createObjectURL(new Blob([headers + rows + '\n'], { type: 'text/csv;charset=utf-8;' }));
  const link = document.createElement('a'); link.href = url; link.download = `reader-registrations-${new Date().toISOString().slice(0, 10)}.csv`; document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
function initAdminRealtime() {
  if (!authenticated || adminEventSource) return;
  adminEventSource = new EventSource('/api/admin/realtime/stream');
  adminEventSource.onmessage = event => {
    try { const data = JSON.parse(event.data); if (data.type === 'NEW_DOWNLOAD_LEAD' && data.payload && !allLeads.some(lead => lead.id === data.payload.id)) { allLeads.unshift(data.payload); filterAndRenderLeads(); } } catch {}
  };
}

async function loadCategories() {
  if (!authenticated) return;
  clearError('cats');
  try { const data = await api('/api/categories'); currentCategories = data.categories || []; $('categories-count').textContent = currentCategories.length; renderCategories(); populateCategorySelects(); }
  catch (error) { if (authenticated) showError('cats', error); }
}
function renderCategories() {
  const list = $('categories-list'); list.innerHTML = '';
  if (!currentCategories.length) { list.innerHTML = '<div class="empty-state"><h3>No categories yet</h3><p>Add a category to organise your content.</p></div>'; return; }
  currentCategories.forEach(category => {
    const row = document.createElement('div'); row.className = 'category-row';
    const count = [...allAdminBlogs, ...allAdminBooks].filter(item => item.category === category.name).length;
    const general = category.name.toLowerCase() === 'general';
    row.innerHTML = `<span class="category-name">${icon('categories')}${escapeHtml(category.name)}${general ? '<span class="status-badge">Default</span>' : ''}</span><span class="category-meta"><span class="category-item-count">${count} ${count === 1 ? 'item' : 'items'}</span>${general ? '' : `<button type="button" class="icon-button danger" data-delete title="Delete category" aria-label="Delete ${escapeHtml(category.name)}">${icon('delete')}</button>`}</span>`;
    row.querySelector('[data-delete]')?.addEventListener('click', () => deleteCategory(category.id, category.name));
    list.appendChild(row);
  });
}
function populateCategorySelects() {
  ['blog-category-select', 'edit-post-category', 'upload-category-select', 'write-category-select', 'publications-category'].forEach(id => {
    const select = $(id), previous = select.value;
    select.innerHTML = id === 'publications-category' ? '<option value="all">All categories</option>' : '';
    currentCategories.forEach(category => { const option = document.createElement('option'); option.value = category.name; option.textContent = category.name; option.defaultSelected = id !== 'publications-category' && category.name === 'General'; select.appendChild(option); });
    if ([...select.options].some(option => option.value === previous)) select.value = previous;
    else if (id !== 'publications-category' && currentCategories.some(category => category.name === 'General')) select.value = 'General';
  });
}
$('form-add-category').addEventListener('submit', async event => {
  event.preventDefault(); const button = event.currentTarget.querySelector('button'); setBusy(button, true, 'Adding…');
  try { await api('/api/categories', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: $('input-new-cat').value.trim() }) }); $('input-new-cat').value = ''; await loadCategories(); notify('Category added.'); }
  catch (error) { notify(error.message, 'error'); }
  finally { setBusy(button, false); }
});

const editors = { 'post-content': $('post-editor'), 'edit-post-content': $('edit-post-editor') };
function syncEditor(id) { $(id).value = editors[id].textContent.trim() ? editors[id].innerHTML.trim() : ''; }
Object.entries(editors).forEach(([id, editor]) => {
  editor.addEventListener('input', () => syncEditor(id));
  editor.addEventListener('paste', event => { event.preventDefault(); document.execCommand('insertText', false, event.clipboardData.getData('text/plain')); syncEditor(id); });
});
function formatDoc(id, format) {
  const editor = editors[id]; if (!editor) return;
  editor.focus();
  if (format === 'b' || format === 'i') document.execCommand(format === 'b' ? 'bold' : 'italic');
  else document.execCommand('formatBlock', false, format === 'quote' ? 'blockquote' : format);
  syncEditor(id);
}
document.querySelectorAll('[data-format]').forEach(button => {
  button.addEventListener('mousedown', event => event.preventDefault());
  button.addEventListener('click', () => formatDoc(button.dataset.editor, button.dataset.format));
});
function updatePublishLabel() { $('btn-submit-blog').textContent = $('post-status').value === 'false' ? 'Save draft' : 'Publish article'; }
$('post-status').addEventListener('change', updatePublishLabel);
$('form-publish-blog').addEventListener('submit', async event => {
  event.preventDefault(); const form = event.currentTarget; syncEditor('post-content');
  if (!$('post-content').value) { notify('Add some article content before saving.', 'error'); $('post-editor').focus(); return; }
  const button = $('btn-submit-blog'), draft = $('post-status').value === 'false'; setBusy(button, true, draft ? 'Saving draft…' : 'Publishing…');
  try {
    await api('/api/blogs', { method: 'POST', body: new FormData(form) });
    form.reset(); $('post-editor').innerHTML = ''; $('post-content').value = ''; switchTab('blogs'); await loadAdminBlogs(); notify(draft ? 'Draft saved.' : 'Article published.');
  } catch (error) { notify(error.message, 'error'); }
  finally { setBusy(button, false); updatePublishLabel(); }
});
function openEditBlogModal(id) {
  const post = allAdminBlogs.find(item => Number(item.id) === Number(id)); if (!post) return;
  $('edit-post-id').value = post.id; $('edit-post-title').value = post.title; $('edit-post-author').value = post.author || 'Maryam Irekeola, PhD';
  $('edit-post-category').value = post.category || 'General'; $('edit-post-status').value = post.published ? 'true' : 'false'; $('edit-post-excerpt').value = post.excerpt || '';
  // The API sanitizes stored article HTML before returning it to the editor.
  $('edit-post-editor').innerHTML = post.content || ''; syncEditor('edit-post-content'); $('edit-post-cover-file').value = '';
  $('modal-edit-blog').showModal();
}
function closeEditBlogModal() { $('modal-edit-blog').close(); }
$('close-edit-dialog').addEventListener('click', closeEditBlogModal);
$('cancel-edit-dialog').addEventListener('click', closeEditBlogModal);
$('form-edit-blog').addEventListener('submit', async event => {
  event.preventDefault(); syncEditor('edit-post-content');
  if (!$('edit-post-content').value) { notify('Add some article content before saving.', 'error'); $('edit-post-editor').focus(); return; }
  const button = $('btn-save-edit-blog'); setBusy(button, true);
  const form = new FormData();
  ['title', 'author', 'category', 'excerpt', 'content', 'status'].forEach(field => form.append(field === 'status' ? 'published' : field, $(`edit-post-${field}`).value));
  if ($('edit-post-cover-file').files[0]) form.append('cover_file', $('edit-post-cover-file').files[0]);
  try { await api(`/api/blogs/${encodeURIComponent($('edit-post-id').value)}`, { method: 'PUT', body: form }); closeEditBlogModal(); await loadAdminBlogs(); notify('Article updated.'); }
  catch (error) { notify(error.message, 'error'); }
  finally { setBusy(button, false); }
});

function confirmDeletion(title, message, label = 'Delete') {
  if ($('confirm-dialog').open) return Promise.resolve(false);
  return new Promise(resolve => {
    const dialog = $('confirm-dialog'); $('confirm-title').textContent = title; $('confirm-message').textContent = message; $('confirm-delete').textContent = label;
    let answered = false;
    const finish = value => { if (answered) return; answered = true; dialog.close(); resolve(value); cleanup(); };
    const yes = () => finish(true), no = () => finish(false);
    const cancel = event => { event.preventDefault(); finish(false); };
    const cleanup = () => { $('confirm-delete').removeEventListener('click', yes); $('confirm-cancel').removeEventListener('click', no); dialog.removeEventListener('cancel', cancel); dialog.removeEventListener('close', no); };
    $('confirm-delete').addEventListener('click', yes); $('confirm-cancel').addEventListener('click', no); dialog.addEventListener('cancel', cancel); dialog.addEventListener('close', no);
    dialog.showModal(); $('confirm-cancel').focus();
  });
}
async function deleteBlog(id) {
  if (!(await confirmDeletion('Delete article?', 'This article will be removed from your website. This action cannot be undone.', 'Delete article'))) return;
  try { await api(`/api/blogs/${encodeURIComponent(id)}`, { method: 'DELETE' }); await loadAdminBlogs(); notify('Article deleted.'); }
  catch (error) { notify(error.message, 'error'); }
}
async function deleteBook(id) {
  if (!(await confirmDeletion('Delete publication?', 'This publication will be removed from your library. This action cannot be undone.', 'Delete publication'))) return;
  try { await api(`/api/books/${encodeURIComponent(id)}`, { method: 'DELETE' }); await loadAdminBooks(); notify('Publication deleted.'); }
  catch (error) { notify(error.message, 'error'); }
}
async function deleteCategory(id, name) {
  if (!(await confirmDeletion('Delete category?', `Content in “${name}” will move to General.`, 'Delete category'))) return;
  try { await api(`/api/categories/${encodeURIComponent(id)}`, { method: 'DELETE' }); await Promise.all([loadCategories(), loadAdminBlogs(), loadAdminBooks()]); notify('Category deleted.'); }
  catch (error) { notify(error.message, 'error'); }
}
$('form-upload-book').addEventListener('submit', async event => {
  event.preventDefault(); const form = event.currentTarget, button = $('btn-submit-upload'); setBusy(button, true, 'Uploading…');
  try { await api('/api/books', { method: 'POST', body: new FormData(form) }); form.reset(); switchTab('books'); await loadAdminBooks(); notify('Publication uploaded.'); }
  catch (error) { notify(error.message, 'error'); }
  finally { setBusy(button, false); }
});
$('write-text-area').addEventListener('input', () => { $('char-counter').textContent = `${$('write-text-area').value.length.toLocaleString()} characters`; });
$('form-write-book').addEventListener('submit', async event => {
  event.preventDefault(); const form = event.currentTarget, button = $('btn-submit-write'); setBusy(button, true, 'Creating…');
  try { await api('/api/books', { method: 'POST', body: new FormData(form) }); form.reset(); $('char-counter').textContent = '0 characters'; switchTab('books'); await loadAdminBooks(); notify('Publication created.'); }
  catch (error) { notify(error.message, 'error'); }
  finally { setBusy(button, false); }
});
const retry = { blogs: loadAdminBlogs, books: loadAdminBooks, leads: loadLeads, cats: loadCategories };
document.querySelectorAll('[data-retry]').forEach(button => button.addEventListener('click', () => retry[button.dataset.retry]()));
const initial = Object.keys(sections).find(key => sections[key].hash === location.hash.slice(1)) || 'blogs';
switchTab(initial, false);
checkAuth();
