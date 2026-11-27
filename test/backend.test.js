const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Readable } = require('node:stream');
const { EventEmitter } = require('node:events');
const { PGlite } = require('@electric-sql/pglite');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { createDatabase } = require('../src/db');
const { runMigration, provisionAdmin } = require('../scripts/migrate');
const { createAuth, assertConfiguration } = require('../src/auth');
const { createRealtime } = require('../src/realtime');
const { createApp } = require('../server');
const storageApi = require('../src/storage');
const { createPdfCache } = require('../src/pdf-cache');
const { rateLimit } = require('../src/rate-limit');
const SECRET = 'isolated-test-signing-secret-0123456789';
const PASSWORD = 'isolated-admin-password-123';
let postgres, db, pdf;

before(async () => {
  postgres = new PGlite();
  db = createDatabase({
    query: (sql, params) => postgres.query(sql, params),
    transaction: statements => postgres.transaction(async tx => {
      const results = [];
      for (const statement of statements) results.push(await tx.query(typeof statement === 'string' ? statement : statement.text, typeof statement === 'string' ? [] : statement.params || []));
      return results;
    }),
  });
  await runMigration({ db, env: {} });
  await provisionAdmin({ db, username: 'regression-admin', password: PASSWORD });
  pdf = (await storageApi.generateBrandedPdf({ title: 'Fixture', text: 'Isolated document', author: 'Fixture', category: 'General' })).buffer;
});
after(async () => { await postgres?.close(); });

async function fixture(t, overrides = {}) {
  const objects = new Map([['books/uploads/fixture.pdf', pdf]]);
  const database = { ...db, ...overrides.db };
  const storage = {
    ...storageApi,
    checkConnection: async () => true,
    objectKeyFromUrl: url => typeof url === 'string' && url.startsWith('https://storage.test/assets/') ? url.slice('https://storage.test/assets/'.length) : null,
    uploadToStorage: async (buffer, key, type) => { objects.set(key, buffer); return { publicUrl: `https://storage.test/assets/${key}` }; },
    getObjectStream: async key => {
      if (!objects.has(key)) throw new Error('Missing object');
      return { Body: Readable.from([objects.get(key)]), ContentType: 'text/html', ContentLength: objects.get(key).length };
    },
    deleteObject: async key => objects.delete(key),
    ...overrides.storage,
  };
  const auth = createAuth({ db: database, secret: SECRET });
  const realtime = createRealtime();
  const server = http.createServer(createApp({ db: database, storage, auth, realtime }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { realtime.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const url = `http://127.0.0.1:${server.address().port}`;
  const request = (route, options = {}) => fetch(url + route, options);
  const login = async () => {
    const response = await request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'regression-admin', password: PASSWORD }) });
    assert.equal(response.status, 200);
    return { cookie: response.headers.get('set-cookie').split(';')[0], response, body: await response.json() };
  };
  return { request, login, auth, realtime, objects };
}
async function book() {
  return db.createBook({ title: "Researcher's Guide", category: 'General', pdf_url: 'https://storage.test/assets/books/uploads/fixture.pdf', pdf_key: 'books/uploads/fixture.pdf' });
}
async function blog(published = true) {
  return db.createBlog({ title: "Researcher's Article", category: 'General', content: '<h2>Heading</h2><p>Article content</p>', published });
}

test('fresh and repeated migrations create ordered schema and category constraints without default credentials', async () => {
  await runMigration({ db, env: {} });
  const versions = await db.query('SELECT version FROM schema_migrations');
  assert.deepEqual(versions.rows.map(row => row.version), [1]);
  assert.equal((await db.query("SELECT id FROM admin_users WHERE username = 'admin'")).rows.length, 0);
  assert.equal((await db.query("SELECT conname FROM pg_constraint WHERE conname IN ('books_category_fkey', 'blogs_category_fkey')")).rows.length, 2);
  await assert.rejects(db.createBook({ title: 'Invalid category', category: 'Missing category', pdf_url: 'https://example.com/file.pdf' }), error => error.code === '23503');
});
test('migration disables the existing legacy password and provisioning rejects weak replacements', async () => {
  const hash = await bcrypt.hash('admin123', 4);
  await db.query("INSERT INTO admin_users (username, password_hash) VALUES ('legacy-test', $1)", [hash]);
  await runMigration({ db, env: {} });
  const user = await db.getAdminByUsername('legacy-test');
  assert.equal(await bcrypt.compare('admin123', user.password_hash), false);
  await assert.rejects(provisionAdmin({ db, username: 'weak-test', password: 'admin123' }));
  await db.query("DELETE FROM admin_users WHERE username = 'legacy-test'");
});
test('missing signing secrets fail closed and legacy or download tokens cannot authorize admins', async t => {
  assert.throws(() => assertConfiguration(null));
  assert.throws(() => assertConfiguration('short'));
  const f = await fixture(t);
  const forged = jwt.sign({ id: 1, role: 'admin' }, 'maryam-secret-key-2026');
  for (const token of [forged, f.auth.downloadTicket('book', 1, 1)]) {
    const response = await f.request('/api/admin/downloads', { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(response.status, 401);
  }
});
test('login creates an HttpOnly session; logout revokes it on the server', async t => {
  const f = await fixture(t);
  const { cookie, response, body } = await f.login();
  assert.match(response.headers.get('set-cookie'), /HttpOnly/);
  assert.match(response.headers.get('set-cookie'), /SameSite=Strict/);
  assert.equal(body.token, undefined);
  assert.equal((await f.request('/api/admin/downloads', { headers: { Cookie: cookie } })).status, 200);
  assert.equal((await f.request('/api/auth/logout', { method: 'POST', headers: { Cookie: cookie } })).status, 200);
  assert.equal((await f.request('/api/admin/downloads', { headers: { Cookie: cookie } })).status, 401);
});
test('current roles and password changes invalidate an existing session', async t => {
  const f = await fixture(t);
  const { cookie } = await f.login();
  const before = await db.getAdminByUsername('regression-admin');
  try {
    await db.query("UPDATE admin_users SET role = 'viewer' WHERE id = $1", [before.id]);
    assert.equal((await f.request('/api/auth/me', { headers: { Cookie: cookie } })).status, 401);
    await db.query("UPDATE admin_users SET role = 'admin', password_hash = $1 WHERE id = $2", [await bcrypt.hash('different-strong-password', 4), before.id]);
    assert.equal((await f.request('/api/auth/me', { headers: { Cookie: cookie } })).status, 401);
  } finally { await db.query("UPDATE admin_users SET role = 'admin', password_hash = $1 WHERE id = $2", [before.password_hash, before.id]); }
});
test('protected mutations reject cross-origin cookie requests and throttle repeated logins', async t => {
  const f = await fixture(t);
  const { cookie } = await f.login();
  assert.equal((await f.request('/api/categories', { method: 'POST', headers: { Cookie: cookie, Origin: 'https://attacker.test', 'Content-Type': 'application/json' }, body: '{"name":"Blocked"}' })).status, 403);
  for (let attempt = 0; attempt < 9; attempt++) await f.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"username":"missing","password":"incorrect-password"}' });
  const blocked = await f.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(blocked.status, 429);
  assert(blocked.headers.get('retry-after'));
});
test('book SQL injection and storage-field updates are rejected without modifying records', async t => {
  const item = await book();
  const f = await fixture(t);
  const { cookie } = await f.login();
  const attack = { 'title" = (SELECT password_hash FROM admin_users LIMIT 1) --': 'attack' };
  for (const body of [attack, { pdf_key: 'arbitrary-key' }, { created_at: '2020-01-01' }]) {
    const response = await f.request(`/api/books/${item.id}`, { method: 'PUT', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(response.status, 400);
  }
  assert.equal((await db.getBookById(item.id)).title, item.title);
});
test('drafts are absent from lists and public read, capture, and download routes', async t => {
  const item = await blog(false);
  const f = await fixture(t);
  assert.equal(await db.getBlogById(item.id), null);
  assert((await db.getBlogById(item.id, { publicOnly: false })).content);
  assert(!(await db.getAllBlogs()).some(row => row.id === item.id));
  assert.equal((await f.request(`/api/blogs/${item.id}`)).status, 404);
  assert.equal((await f.request(`/api/blogs/${item.slug}`)).status, 404);
  assert.equal((await f.request(`/api/blogs/${item.id}/capture-download`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"name":"Reader","email":"reader@example.com"}' })).status, 404);
  const { cookie } = await f.login();
  assert.equal((await f.request(`/api/blogs/${item.id}/download`, { headers: { Cookie: cookie } })).status, 404);
});
test('article HTML is sanitized on write and when reading legacy rows', async t => {
  const malicious = '<h2>Safe heading</h2><p onclick="alert(1)">Safe text</p><img src="https://example.com/img.png" onerror="alert(1)"><script>alert(1)</script><a href="javascript:alert(1)">link</a><svg onload="alert(1)"></svg>';
  const item = await db.createBlog({ title: 'Sanitizer', category: 'General', content: malicious });
  assert.match(item.content, /<h2>Safe heading<\/h2>/);
  assert.doesNotMatch(item.content, /onerror|onclick|javascript:|<script|<svg/);
  await db.query('UPDATE blogs SET content = $1 WHERE id = $2', [malicious, item.id]);
  const f = await fixture(t);
  const response = await f.request(`/api/blogs/${item.id}`);
  const data = await response.json();
  assert.doesNotMatch(data.blog.content, /onerror|onclick|javascript:|<script|<svg/);
});
test('public events exclude personal data and draft content; private streams require authentication', async t => {
  const rt = createRealtime();
  const output = () => { const res = new EventEmitter(); res.chunks = []; res.write = data => { res.chunks.push(data); return true; }; res.end = () => res.emit('finish'); return res; };
  const publicClient = output(), adminClient = output();
  rt.addClient(publicClient);
  rt.addClient(adminClient, { admin: true, expiresAt: Date.now() + 60000 });
  t.after(() => rt.close());
  rt.broadcastEvent('NEW_DOWNLOAD_LEAD', { visitor_name: 'Private Reader', visitor_email: 'private@example.com' });
  rt.broadcastEvent('BLOG_CREATED', { id: 12, published: false, content: 'Private draft' });
  rt.broadcastEvent('BLOG_UPDATED', { id: 12, published: false, content: 'Private draft' });
  assert.doesNotMatch(publicClient.chunks.join(''), /Private Reader|private@example.com|Private draft/);
  assert.match(adminClient.chunks.join(''), /private@example.com/);
  const f = await fixture(t);
  assert.equal((await f.request('/api/admin/realtime/stream')).status, 401);
});
test('SSE backpressure closes slow clients and logout closes matching streams', t => {
  const rt = createRealtime();
  const res = new EventEmitter(); let ended = false;
  res.write = () => false; res.end = () => { ended = true; res.emit('finish'); };
  rt.addClient(res);
  rt.broadcastEvent('BOOK_CREATED', { id: 1 });
  assert(ended);
  assert.equal(rt.getRealtimeConfig().clientCount, 0);
  const admin = new EventEmitter(); admin.write = () => true; admin.end = () => admin.emit('finish');
  rt.addClient(admin, { admin: true, sessionId: 'revoked', expiresAt: Date.now() + 60000 });
  rt.closeSession('revoked');
  assert.equal(rt.getRealtimeConfig().clientCount, 0);
});
test('registration issues scoped downloads while public APIs hide storage paths', async t => {
  const item = await book();
  const another = await book();
  const f = await fixture(t);
  const listing = await (await f.request('/api/books')).json();
  assert(listing.books.length);
  assert(listing.books.every(row => row.pdf_url === undefined && row.pdf_key === undefined));
  assert.equal((await f.request(`/api/documents/${item.id}/download`)).status, 403);
  const capture = await f.request(`/api/books/${item.id}/capture-download`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"name":"Reader","email":"reader@example.com"}' });
  const data = await capture.json();
  assert.equal(capture.status, 200);
  assert.equal(data.record, undefined);
  assert.match(data.download_url, /ticket=/);
  const download = await f.request(data.download_url);
  assert.equal(download.status, 200);
  assert.equal(download.headers.get('content-type'), 'application/pdf');
  assert.match(download.headers.get('content-disposition'), /^attachment;/);
  assert(Buffer.from(await download.arrayBuffer()).subarray(0, 5).equals(Buffer.from('%PDF-')));
  assert.equal((await f.request(data.download_url.replace(`/${item.id}/`, `/${another.id}/`))).status, 403);
  const ticket = new URL(data.download_url, 'https://test.invalid').searchParams.get('ticket');
  assert.equal((await f.request(`/api/blogs/${item.id}/download?ticket=${ticket}`)).status, 403);
  const view = await f.request(`/api/documents/${item.id}/view`);
  assert.equal(view.status, 200);
  assert.equal(view.headers.get('x-content-type-options'), 'nosniff');
});
test('article registration returns a scoped link to a complete generated PDF', async t => {
  const { PDFDocument } = require('pdf-lib');
  const f = await fixture(t);
  const item = await blog();
  assert.equal((await f.request(`/api/blogs/${item.id}/download`)).status, 403);
  const capture = await f.request(`/api/blogs/${item.id}/capture-download`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Article reader', email: 'article-reader@example.com' }),
  });
  assert.equal(capture.status, 200);
  const data = await capture.json();
  assert.match(data.download_url, /ticket=/);
  const response = await f.request(data.download_url);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/pdf');
  assert.match(response.headers.get('content-disposition'), /^attachment;/);
  const document = await PDFDocument.load(await response.arrayBuffer());
  assert(document.getPageCount() > 0);
  assert(response.headers.get('content-disposition').includes(`${item.slug}.pdf`));
  const record = (await db.query('SELECT * FROM book_downloads WHERE blog_id = $1', [item.id])).rows[0];
  assert.equal(record.visitor_email, 'article-reader@example.com');
  const another = await blog();
  assert.equal((await f.request(data.download_url.replace(`/${item.id}/`, `/${another.id}/`))).status, 403);
});

test('HTML pretending to be a PDF is rejected on upload and legacy streaming', async t => {
  const f = await fixture(t);
  const { cookie } = await f.login();
  const form = new FormData(); form.append('title', 'Invalid PDF');
  form.append('pdf_file', new Blob(['<script>alert(1)</script>'], { type: 'application/pdf' }), 'payload.pdf');
  const response = await f.request('/api/books', { method: 'POST', headers: { Cookie: cookie }, body: form });
  assert.equal(response.status, 400);
  assert.equal(f.objects.size, 1);
  const item = await book();
  f.objects.set('books/uploads/fixture.pdf', Buffer.from('<script>alert(1)</script>'));
  const view = await f.request(`/api/documents/${item.id}/view`);
  assert.equal(view.status, 500);
  assert.doesNotMatch(await view.text(), /<script>/);
});
test('valid PDF uploads use fixed MIME types and failed database writes clean up files', async t => {
  const f = await fixture(t, { db: { createBook: async () => { throw new Error('Database unavailable'); } } });
  const { cookie } = await f.login();
  const form = new FormData(); form.append('title', 'Valid PDF'); form.append('pdf_file', new Blob([pdf], { type: 'application/pdf' }), 'fixture.pdf');
  assert.equal((await f.request('/api/books', { method: 'POST', headers: { Cookie: cookie }, body: form })).status, 500);
  assert.equal(f.objects.size, 1);
});
test('deleting a document preserves an object that another publication still references', async t => {
  const first = await book();
  const second = await book();
  const f = await fixture(t);
  const { cookie } = await f.login();
  assert.equal((await f.request(`/api/books/${first.id}`, { method: 'DELETE', headers: { Cookie: cookie } })).status, 200);
  assert(f.objects.has('books/uploads/fixture.pdf'));
  assert.equal((await f.request(`/api/documents/${second.id}/view`)).status, 200);
});
test('readiness fails when a required service is unavailable and books aliases select books', async t => {
  const f = await fixture(t, { storage: { checkConnection: async () => { throw new Error('Private endpoint detail'); } } });
  const health = await f.request('/api/health');
  assert.equal(health.status, 503);
  assert.doesNotMatch(await health.text(), /Private endpoint detail|jwksUrl|endpoint/);
  assert.equal((await f.request('/api/live')).status, 200);
  const books = await f.request('/books', { redirect: 'manual' });
  assert.equal(books.headers.get('location'), '/blog?tab=books');
});
test('category reassignment is atomic and foreign keys prevent orphaned categories', async () => {
  const category = await db.createCategory('Atomic test category');
  const publication = await db.createBook({ title: 'Atomic Book', category: category.name, pdf_url: 'https://storage.test/assets/books/uploads/fixture.pdf' });
  const article = await db.createBlog({ title: 'Atomic Blog', category: category.name, content: '<p>Body</p>' });
  await assert.rejects(db.transaction([
    { text: "UPDATE books SET category = 'General' WHERE id = $1", params: [publication.id] },
    { text: 'DELETE FROM categories WHERE id = $1', params: [category.id] },
  ]));
  assert.equal((await db.getBookById(publication.id)).category, category.name);
  await db.deleteCategory(category.id);
  assert.equal((await db.getBookById(publication.id)).category, 'General');
  assert.equal((await db.getBlogById(article.id)).category, 'General');
  const general = (await db.getAllCategories()).find(row => row.name === 'General');
  await assert.rejects(db.deleteCategory(general.id));
});
test('PDF cache shares concurrent work, expires entries, and bounds retained bytes', async () => {
  let now = 0, generated = 0;
  const cache = createPdfCache({ maxBytes: 8, ttlMs: 10, now: () => now });
  const generate = async () => { generated++; return Buffer.from('12345'); };
  await Promise.all([cache.get({ id: 1 }, generate), cache.get({ id: 1 }, generate)]);
  assert.equal(generated, 1);
  await cache.get({ id: 2 }, generate);
  await cache.get({ id: 1 }, generate);
  assert.equal(generated, 3);
  now = 11; await cache.get({ id: 1 }, generate);
  assert.equal(generated, 4);
});
test('rate-limit storage rejects over-capacity keys and recovers after expiry', () => {
  let now = 0, status, allowed = 0;
  const limit = rateLimit({ limit: 1, maxKeys: 1, windowMs: 10, now: () => now });
  const res = { setHeader() {}, status(value) { status = value; return this; }, json() {} };
  limit({ ip: 'one' }, res, () => allowed++);
  limit({ ip: 'two' }, res, () => allowed++);
  assert.equal(status, 429); assert.equal(allowed, 1);
  now = 11; limit({ ip: 'two' }, res, () => allowed++);
  assert.equal(allowed, 2);
});
