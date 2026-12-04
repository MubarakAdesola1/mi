const dns = require("dns");
try { dns.setDefaultResultOrder("ipv4first"); } catch {}
require("dotenv").config({ path: ".env.local", quiet: true });
const express = require("express");
const path = require("path");
const multer = require("multer");
const { randomUUID } = require("crypto");
const { pipeline } = require("stream/promises");
const validation = require("./src/validation");
const { rateLimit } = require("./src/rate-limit");
const { createPdfCache } = require("./src/pdf-cache");
const { renderPublicPage } = require("./src/public-pages");

function createApp({ db = require("./src/db"), storage = require("./src/storage"), auth = require("./src/auth"), realtime = require("./src/realtime") } = {}) {
  const app = express();
  const pdfCache = createPdfCache();
  app.disable("x-powered-by");
  if (process.env.TRUST_PROXY === "1" || (process.env.TRUST_PROXY !== "0" && process.env.VERCEL === "1")) app.set("trust proxy", 1);
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", "frame-ancestors 'self'; base-uri 'self'; object-src 'none'");
    if (req.path.startsWith("/api/")) res.setHeader("Cache-Control", "no-store");
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      const expected = process.env.PUBLIC_ORIGIN || `${req.protocol}://${req.get("host")}`;
      if (req.get("sec-fetch-site") === "cross-site" || (req.get("origin") && req.get("origin") !== expected)) {
        return res.status(403).json({ success: false, error: "Cross-origin requests are not allowed." });
      }
    }
    next();
  });
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: false, limit: "1mb" }));
  app.use("/api", rateLimit({ limit: 180 }));
  const loginLimit = rateLimit({ limit: 10, windowMs: 15 * 60000 });
  const uploadLimit = rateLimit({ limit: 10 });
  const downloadLimit = rateLimit({ limit: 20 });
  const streamLimit = rateLimit({ limit: 10 });
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 25 * 1024 * 1024, files: 2, fields: 12, fieldSize: 200000, parts: 14 },
    fileFilter(req, file, callback) {
      const allowed = file.fieldname === "pdf_file" ? ["application/pdf"] : ["image/jpeg", "image/png", "image/webp"];
      callback(allowed.includes(file.mimetype) ? null : validation.badRequest("Please upload a PDF or a PNG, JPEG, or WebP cover."), allowed.includes(file.mimetype));
    },
  });

  app.use("/assets", express.static(path.join(__dirname, "assets")));
  app.get(["/", "/index.html"], (req, res) => res.type('html').send(renderPublicPage('index.html')));
  app.get(["/blog", "/blogs", "/blog.html"], (req, res) => res.type('html').send(renderPublicPage('blog.html')));
  app.get(["/blog/:id", "/blogs/:id", "/post/:id", "/post.html"], (req, res) => res.type('html').send(renderPublicPage('post.html')));
  app.get(["/books", "/books.html"], (req, res) => res.redirect(302, "/blog?tab=books"));
  app.get(["/admin", "/admin/index.html"], (req, res) => res.sendFile(path.join(__dirname, "admin", "index.html")));
  app.get(["/fish", "/fish/index.html"], (req, res) => res.redirect(301, "/admin"));

  app.get("/api/live", (req, res) => res.json({ status: "ok" }));
  app.get("/api/health", async (req, res) => {
    const [postgres, objectStorage] = await Promise.allSettled([db.query("SELECT 1 AS alive WHERE to_regclass('public.books') IS NOT NULL AND to_regclass('public.blogs') IS NOT NULL AND to_regclass('public.admin_users') IS NOT NULL AND to_regclass('public.admin_sessions') IS NOT NULL AND to_regclass('public.book_downloads') IS NOT NULL AND to_regclass('public.categories') IS NOT NULL"), storage.checkConnection()]);
    let active = false;
    try { auth.assertConfiguration(); active = true; } catch {}
    const services = {
      postgres: { connected: postgres.status === "fulfilled" && postgres.value.rows.length > 0 },
      objectStorage: { connected: objectStorage.status === "fulfilled" && objectStorage.value === true },
      auth: { active },
      realtime: { active: realtime.getRealtimeConfig().active },
    };
    const ready = services.postgres.connected && services.objectStorage.connected && active;
    res.status(ready ? 200 : 503).json({ status: ready ? "ok" : "unavailable", timestamp: new Date().toISOString(), services });
  });

  app.post("/api/auth/login", loginLimit, async (req, res) => {
    try {
      const result = await auth.loginAdmin(req.body?.username, req.body?.password);
      auth.setSessionCookie(res, result.token);
      // Browser sessions use an HttpOnly cookie; tokens never enter localStorage.
      res.json({ success: true, user: result.user });
    } catch (err) {
      if (err.message === "Invalid username or password.") return res.status(401).json({ success: false, error: err.message });
      throw err;
    }
  });
  app.get("/api/auth/me", auth.requireAuth, (req, res) => res.json({ success: true, user: req.user }));
  app.post("/api/auth/logout", auth.requireAuth, async (req, res) => {
    await auth.logout(req, res);
    realtime.closeSession(req.session.id);
    res.json({ success: true });
  });

  function formattedBook(book) {
    const { pdf_key, pdf_url, ...publicBook } = book;
    let cover = "/assets/img/maryam-avatar.jpg";
    try { cover = storage.objectKeyFromUrl(book.cover_url) ? `/api/documents/${book.id}/cover` : validation.safeUrl(book.cover_url) || cover; } catch {}
    return { ...publicBook, cover_url: cover, view_url: `/api/documents/${book.id}/view`, download_url: `/api/documents/${book.id}/download` };
  }
  function formattedBlog(blog) {
    let cover = null;
    try { cover = storage.objectKeyFromUrl(blog.cover_url) ? `/api/blogs/${blog.id}/cover` : validation.safeUrl(blog.cover_url) || null; } catch {}
    return { ...blog, content: validation.richText(blog.content), cover_url: cover };
  }
  async function publicBlog(id) {
    const blog = await db.getBlogById(id);
    return blog?.published === true ? blog : null;
  }
  async function sendObject(req, res, key, kind, filename, attachment = false) {
    const object = await storage.getObjectStream(key);
    const chunks = object.Body[Symbol.asyncIterator]();
    const first = await chunks.next();
    if (first.done) throw new Error("Document file is empty.");
    let prefix = Buffer.from(first.value);
    while (prefix.length < 12) {
      const more = await chunks.next();
      if (more.done) break;
      prefix = Buffer.concat([prefix, Buffer.from(more.value)]);
    }
    let mime;
    try {
      if (kind === "pdf") {
        if (!prefix.subarray(0, 5).equals(Buffer.from("%PDF-"))) throw new Error("Invalid PDF");
        mime = "application/pdf";
      } else mime = storage.imageType(prefix).mime;
    } catch {
      if (object.Body.destroy) object.Body.destroy();
      throw new Error("Stored file has an invalid format.");
    }
    res.setHeader("Content-Type", mime);
    res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'; frame-ancestors 'self'");
    if (filename) res.setHeader("Content-Disposition", `${attachment ? "attachment" : "inline"}; filename="${filename.replace(/[^a-zA-Z0-9_.-]/g, "_")}"`);
    if (object.ContentLength) res.setHeader("Content-Length", object.ContentLength);
    async function* body() { yield prefix; for (;;) { const part = await chunks.next(); if (part.done) break; yield part.value; } }
    try { await pipeline(body(), res); }
    finally { if (object.Body.destroy) object.Body.destroy(); }
  }
  async function bookDocument(req, res, attachment) {
    const book = await db.getBookById(req.params.id);
    if (!book) return res.status(404).send("Document not found");
    const key = book.pdf_key || storage.objectKeyFromUrl(book.pdf_url);
    if (!key) return res.status(404).send("Document file not available");
    await sendObject(req, res, key, "pdf", `${book.title || "document"}.pdf`, attachment);
  }

  app.get("/api/books", async (req, res) => res.json({ success: true, books: (await db.getAllBooks(req.query.category, req.query.search)).map(formattedBook) }));
  app.get("/api/books/:id", async (req, res) => {
    const book = await db.getBookById(req.params.id);
    if (!book) return res.status(404).json({ success: false, error: "Book not found." });
    res.json({ success: true, book: formattedBook(book) });
  });
  app.get("/api/documents/:id/view", downloadLimit, (req, res) => bookDocument(req, res, false));
  app.get("/api/documents/:id/download", downloadLimit, auth.requireDownload("book"), (req, res) => bookDocument(req, res, true));
  app.get("/api/documents/:id/cover", async (req, res) => {
    const book = await db.getBookById(req.params.id);
    if (!book) return res.status(404).send("Document not found");
    const key = storage.objectKeyFromUrl(book.cover_url);
    if (key) return sendObject(req, res, key, "image");
    let cover;
    try { cover = validation.safeUrl(book.cover_url); } catch {}
    res.redirect(cover || "/assets/img/maryam-avatar.jpg");
  });

  async function uploadCover(file, prefix, createdKeys) {
    const type = storage.imageType(file.buffer);
    const key = `${prefix}/${randomUUID()}.${type.extension}`;
    const result = await storage.uploadToStorage(file.buffer, key, type.mime);
    createdKeys.push(key);
    return result.publicUrl;
  }
  async function cleanup(keys) {
    const results = await Promise.allSettled(keys.map(async key => {
      if (!(await db.isObjectReferenced(key))) await storage.deleteObject(key);
    }));
    if (results.some(result => result.status === "rejected")) console.error("Storage cleanup failed; retry orphan cleanup.");
  }
  app.post("/api/books", auth.requireAuth, uploadLimit, upload.fields([{ name: "pdf_file", maxCount: 1 }, { name: "cover_file", maxCount: 1 }]), async (req, res) => {
    const createdKeys = [];
    try {
      const title = validation.text(req.body.title, "Title", 255, { required: true });
      const author = validation.text(req.body.author, "Author", 255) || "Maryam Irekeola, PhD";
      const category = validation.text(req.body.category, "Category", 100) || "Publication";
      const description = validation.text(req.body.description, "Description", 200000);
      const text = validation.text(req.body.text_content, "Content", 200000);
      const file = req.files?.pdf_file?.[0];
      const cover = req.files?.cover_file?.[0];
      if (cover) storage.imageType(cover.buffer);
      let buffer, pageCount;
      if (text) { const generated = await storage.generateBrandedPdf({ title, author, category, text }); buffer = generated.buffer; pageCount = generated.pageCount; }
      else if (file) { pageCount = await storage.validatePdf(file.buffer); buffer = file.buffer; }
      else throw validation.badRequest("Please either upload a PDF file or enter text in the editor to generate a PDF.");
      const pdfKey = `books/${text ? "generated" : "uploads"}/${randomUUID()}.pdf`;
      const uploaded = await storage.uploadToStorage(buffer, pdfKey, "application/pdf");
      createdKeys.push(pdfKey);
      const coverUrl = cover ? await uploadCover(cover, "covers", createdKeys) : "assets/img/maryam-avatar.jpg";
      const book = await db.createBook({ title, author, category, description, cover_url: coverUrl, pdf_url: uploaded.publicUrl, pdf_key: pdfKey, page_count: pageCount });
      realtime.broadcastEvent("BOOK_CREATED", book);
      res.status(201).json({ success: true, book: formattedBook(book) });
    } catch (err) { await cleanup(createdKeys); throw err; }
  });
  app.put("/api/books/:id", auth.requireAuth, async (req, res) => {
    const book = await db.updateBook(req.params.id, req.body);
    if (!book) return res.status(404).json({ success: false, error: "Book not found." });
    realtime.broadcastEvent("BOOK_UPDATED", book);
    res.json({ success: true, book: formattedBook(book) });
  });
  app.delete("/api/books/:id", auth.requireAuth, async (req, res) => {
    const book = await db.deleteBook(req.params.id);
    if (!book) return res.status(404).json({ success: false, error: "Book not found." });
    await cleanup([book.pdf_key, storage.objectKeyFromUrl(book.cover_url)].filter(Boolean));
    realtime.broadcastEvent("BOOK_DELETED", { id: book.id });
    res.json({ success: true, deleted: true });
  });

  function stream(req, res, admin = false) {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();
    res.write(`data: ${JSON.stringify({ type: "CONNECTED", message: "Realtime stream active" })}\n\n`);
    realtime.addClient(res, { admin, sessionId: req.session?.id, expiresAt: req.session?.expiresAt, reauthorize: () => auth.authenticate(req) });
  }
  app.get("/api/realtime/stream", streamLimit, (req, res) => stream(req, res));
  app.get("/api/admin/realtime/stream", streamLimit, auth.requireAuth, (req, res) => stream(req, res, true));
  app.get("/api/categories", async (req, res) => res.json({ success: true, categories: await db.getAllCategories() }));
  app.post("/api/categories", auth.requireAuth, async (req, res) => {
    const category = await db.createCategory(req.body?.name);
    if (!category) return res.status(409).json({ success: false, error: "Category already exists." });
    realtime.broadcastEvent("CATEGORY_CREATED", category);
    res.status(201).json({ success: true, category });
  });
  app.delete("/api/categories/:id", auth.requireAuth, async (req, res) => {
    const category = await db.deleteCategory(req.params.id);
    if (!category) return res.status(404).json({ success: false, error: "Category not found." });
    realtime.broadcastEvent("CATEGORY_DELETED", category);
    realtime.broadcastEvent("BOOKS_REFRESH", {});
    realtime.broadcastEvent("BLOGS_REFRESH", {});
    res.json({ success: true, deleted: true, category });
  });

  app.get("/api/blogs", async (req, res) => res.json({ success: true, blogs: (await db.getAllBlogs(req.query.category, req.query.search)).map(formattedBlog) }));
  app.get("/api/admin/blogs", auth.requireAuth, async (req, res) => res.json({ success: true, blogs: (await db.getAdminAllBlogs()).map(formattedBlog) }));
  app.get("/api/blogs/:id", async (req, res) => {
    const blog = await publicBlog(req.params.id);
    if (!blog) return res.status(404).json({ success: false, error: "Blog post not found." });
    res.json({ success: true, blog: formattedBlog(blog) });
  });
  app.get("/api/blogs/:id/cover", async (req, res) => {
    let blog = await publicBlog(req.params.id);
    if (!blog && await auth.authenticate(req)) blog = await db.getBlogById(req.params.id, { publicOnly: false });
    if (!blog) return res.status(404).send("Blog post not found.");
    const key = storage.objectKeyFromUrl(blog.cover_url);
    if (key) return sendObject(req, res, key, "image");
    res.redirect(validation.safeUrl(blog.cover_url) || "/assets/img/maryam-avatar.jpg");
  });
  app.post("/api/blogs", auth.requireAuth, uploadLimit, upload.single("cover_file"), async (req, res) => {
    const createdKeys = [];
    try {
      const data = { ...req.body };
      data.title = validation.text(data.title, "Title", 255, { required: true });
      data.content = validation.richText(data.content);
      if (!data.content.trim()) throw validation.badRequest("Blog post content is required.");
      data.cover_url = validation.safeUrl(data.cover_url) || null;
      data.published = validation.boolean(data.published);
      if (req.file) data.cover_url = await uploadCover(req.file, "blogs", createdKeys);
      const blog = await db.createBlog(data);
      realtime.broadcastEvent("BLOG_CREATED", blog);
      res.status(201).json({ success: true, blog: formattedBlog(blog) });
    } catch (err) { await cleanup(createdKeys); throw err; }
  });
  app.put("/api/blogs/:id", auth.requireAuth, uploadLimit, upload.single("cover_file"), async (req, res) => {
    const createdKeys = [];
    const before = await db.getBlogById(req.params.id, { publicOnly: false });
    if (!before) return res.status(404).json({ success: false, error: "Blog post not found." });
    try {
      const data = { ...req.body };
      if (req.file) data.cover_url = await uploadCover(req.file, "blogs", createdKeys);
      const blog = await db.updateBlog(req.params.id, data);
      if (!blog) { await cleanup(createdKeys); return res.status(404).json({ success: false, error: "Blog post not found." }); }
      if (createdKeys.length) await cleanup([storage.objectKeyFromUrl(before.cover_url)].filter(Boolean));
      realtime.broadcastEvent("BLOG_UPDATED", blog);
      res.json({ success: true, blog: formattedBlog(blog) });
    } catch (err) { await cleanup(createdKeys); throw err; }
  });
  app.delete("/api/blogs/:id", auth.requireAuth, async (req, res) => {
    const blog = await db.deleteBlog(req.params.id);
    if (!blog) return res.status(404).json({ success: false, error: "Blog post not found." });
    await cleanup([storage.objectKeyFromUrl(blog.cover_url)].filter(Boolean));
    realtime.broadcastEvent("BLOG_DELETED", { id: blog.id });
    res.json({ success: true, deleted: true });
  });

  function capture(type) {
    return async (req, res) => {
      const { name, email } = validation.lead(req.body);
      const item = type === "book" ? await db.getBookById(req.params.id) : await publicBlog(req.params.id);
      if (!item) return res.status(404).json({ success: false, error: "Document not found." });
      const record = await db.recordDownload({ book_id: type === "book" ? item.id : null, blog_id: type === "blog" ? item.id : null, item_type: type, title: item.title, visitor_name: name, visitor_email: email });
      realtime.broadcastEvent("NEW_DOWNLOAD_LEAD", { ...record, [type === "book" ? "book_category" : "blog_category"]: item.category });
      const ticket = auth.downloadTicket(type, item.id, record.id);
      const endpoint = type === "book" ? `/api/documents/${item.id}/download` : `/api/blogs/${item.id}/download`;
      res.json({ success: true, download_url: `${endpoint}?ticket=${encodeURIComponent(ticket)}` });
    };
  }
  app.post("/api/books/:id/capture-download", downloadLimit, capture("book"));
  app.post("/api/blogs/:id/capture-download", downloadLimit, capture("blog"));
  app.get("/api/blogs/:id/download", downloadLimit, auth.requireDownload("blog"), async (req, res) => {
    const blog = await publicBlog(req.params.id);
    if (!blog) return res.status(404).send("Article not found.");
    const buffer = await pdfCache.get(blog, async () => {
      const cleanContent = validation.richText(blog.content)
        .replace(/<h[23][^>]*>(.*?)<\/h[23]>/gi, "\n\n$1\n\n")
        .replace(/<blockquote[^>]*>(.*?)<\/blockquote>/gi, '\n\n"$1"\n\n')
        .replace(/<li[^>]*>(.*?)<\/li>/gi, "• $1\n").replace(/<\/p>/gi, "\n\n").replace(/<br\s*\/?>/gi, "\n")
        .replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/[ \t]+/g, " ").trim();
      return (await storage.generateBrandedPdf({ title: blog.title, author: blog.author || "Maryam Irekeola, PhD", category: blog.category || "General", text: `${blog.excerpt ? blog.excerpt + "\n\n" : ""}${cleanContent}` })).buffer;
    });
    const filename = `${blog.slug || blog.title}.pdf`.replace(/[^a-zA-Z0-9_.-]/g, "_");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(buffer);
  });
  app.get("/api/admin/downloads", auth.requireAuth, async (req, res) => res.json({ success: true, downloads: await db.getAllDownloads() }));

  app.use((err, req, res, next) => {
    if (res.headersSent) { res.destroy(); return; }
    let status = err.status || 500;
    if (err instanceof multer.MulterError) status = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    if (err.code === "23503" || err.code === "23502") status = 400;
    if (err.code === "23505") status = 409;
    const error = status >= 500 ? "The request could not be completed. Please try again." : err.code === "23503" ? "Please select an existing category." : err.code === "23505" ? "This record already exists." : err instanceof multer.MulterError ? "The upload exceeds the allowed limits." : err.type === "entity.parse.failed" ? "Invalid JSON request." : err.message;
    if (status >= 500) console.error("Request failed:", err.code || err.name);
    res.status(status).json({ success: false, error });
  });
  return app;
}

const app = createApp();
if (require.main === module) {
  try {
    require("./src/auth").assertConfiguration();
    const required = ["DATABASE_URL", "AWS_ENDPOINT_URL_S3", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"];
    const missing = required.filter(name => !process.env[name]);
    if (missing.length) throw new Error(`Missing required configuration: ${missing.join(", ")}`);
    const port = Number(process.env.PORT || 8080);
    const server = app.listen(port, () => console.log(`Portfolio server listening on port ${port}`));
    const shutdown = () => { require("./src/realtime").close(); server.close(() => process.exit(0)); setTimeout(() => process.exit(1), 10000).unref(); };
    process.once("SIGTERM", shutdown);
    process.once("SIGINT", shutdown);
  } catch (err) { console.error(err.message); process.exitCode = 1; }
}
module.exports = app;
module.exports.createApp = createApp;
