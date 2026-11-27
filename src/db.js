const https = require("https");
const { types } = require("pg");
const validation = require("./validation");
require("dotenv").config({ path: ".env.local", quiet: true });

/**
 * Execute SQL against Neon Lakebase Postgres over official HTTPS SQL endpoint (Port 443)
 * with family: 4 to ensure reliable IPv4 routing.
 */
function requestSql(bodyData, extraHeaders = {}, { connectionString = process.env.DATABASE_URL, httpsClient = https } = {}) {
  return new Promise((resolve, reject) => {
    if (!connectionString) {
      return reject(new Error("DATABASE_URL is not set"));
    }

    const url = new URL(connectionString);
    const host = url.hostname.replace("-pooler", "");
    const body = JSON.stringify(bodyData);

    const req = httpsClient.request(
      {
        hostname: host,
        path: "/sql",
        method: "POST",
        headers: {
          "Neon-Connection-String": connectionString,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
          "Neon-Raw-Text-Output": "true",
          "Neon-Array-Mode": "true",
          ...extraHeaders,
        },
        family: 4,
        timeout: 15000,
      },
      (res) => {
        let data = "";
        res.on("error", reject);
        res.on("aborted", () => reject(new Error("Database response was interrupted.")));
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          if (res.statusCode >= 400) {
            let code;
            try { code = JSON.parse(data).code; } catch {}
            return reject(Object.assign(new Error(`Neon Postgres request failed (${res.statusCode})`), { code }));
          }
          try {
            const json = JSON.parse(data);
            resolve(json);
          } catch (e) {
            reject(new Error("Invalid database response."));
          }
        });
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error("Neon SQL query timed out after 15s"));
    });
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

function normalizeResult(result) {
  const fields = result.fields || [];
  const rows = (result.rows || []).map(row => Array.isArray(row) ? Object.fromEntries(fields.map((field, index) => [field.name, row[index] === null ? null : types.getTypeParser(field.dataTypeID)(row[index])])) : row);
  return { rows, rowCount: result.rowCount ?? rows.length };
}

async function query(text, params = [], transport) {
  return normalizeResult(await requestSql({ query: text, params }, {}, transport));
}

async function transaction(statements, transport) {
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await requestSql({ queries: statements.map(statement => typeof statement === "string" ? { query: statement, params: [] } : { query: statement.text, params: statement.params || [] }) }, { "Neon-Batch-Isolation-Level": "Serializable" }, transport);
      if (!Array.isArray(result.results)) throw new Error("Invalid database transaction response.");
      return result.results.map(normalizeResult);
    } catch (err) {
      if (err.code !== "40001" || attempt >= 2) throw err;
    }
  }
}

function createDatabase({ query: executeQuery = query, transaction: executeTransaction = transaction } = {}) {
  const query = executeQuery;
  const transaction = executeTransaction;

  async function getAllBooks(category, search) {
    category = validation.text(category, "Category", 100);
    search = validation.text(search, "Search", 200);
    let sql = "SELECT * FROM public.books WHERE 1=1";
    const params = [];

    if (category && category !== "All") {
      params.push(category);
      sql += ` AND category = $${params.length}`;
    }

    if (search && search.trim()) {
      params.push(`%${search.trim()}%`);
      sql += ` AND (title ILIKE $${params.length} OR description ILIKE $${params.length} OR author ILIKE $${params.length})`;
    }

    sql += " ORDER BY created_at DESC";
    const res = await query(sql, params);
    return res.rows;
  }

  async function getBookById(id) {
    id = validation.positiveId(id);
    const res = await query("SELECT * FROM public.books WHERE id = $1", [id]);
    return res.rows[0] || null;
  }

  async function createBook({ title, author, category, description, cover_url, pdf_url, pdf_key, page_count }) {
    title = validation.text(title, "Title", 255, { required: true });
    author = validation.text(author, "Author", 255);
    category = validation.text(category, "Category", 100);
    description = validation.text(description, "Description", 200000);
    cover_url = validation.safeUrl(cover_url);
    const res = await query(
      `INSERT INTO public.books
        (title, author, category, description, cover_url, pdf_url, pdf_key, page_count, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW())
       RETURNING *`,
      [
        title,
        author || "Maryam Irekeola, PhD",
        category || "Publication",
        description || "",
        cover_url || "",
        pdf_url,
        pdf_key || "",
        page_count || 1,
      ]
    );
    return res.rows[0];
  }

  async function updateBook(id, fields) {
    id = validation.positiveId(id);
    const keys = validation.editableFields(fields, ["title", "author", "category", "description"]);
    fields = { ...fields };
    for (const key of keys) fields[key] = validation.text(fields[key], key, key === "description" ? 200000 : key === "category" ? 100 : 255, { required: key === "title" || key === "category" });
    if (keys.length === 0) return getBookById(id);

    const setClause = keys.map((k, idx) => `"${k}" = $${idx + 1}`).join(", ");
    const values = keys.map((k) => fields[k]);
    values.push(id);

    const res = await query(
      `UPDATE public.books SET ${setClause}, updated_at = NOW() WHERE id = $${values.length} RETURNING *`,
      values
    );
    return res.rows[0];
  }

  async function deleteBook(id) {
    id = validation.positiveId(id);
    const res = await query("DELETE FROM public.books WHERE id = $1 RETURNING *", [id]);
    return res.rows[0];
  }

  async function getAdminByUsername(username) {
    const res = await query("SELECT * FROM public.admin_users WHERE username = $1", [username]);
    return res.rows[0] || null;
  }

  async function getAllCategories() {
    const res = await query("SELECT * FROM public.categories ORDER BY name ASC");
    return res.rows;
  }

  async function createCategory(name) {
    const cleanName = validation.text(name, "Category", 100, { required: true });
    const res = await query(
      "INSERT INTO public.categories (name) VALUES ($1) ON CONFLICT (name) DO NOTHING RETURNING *",
      [cleanName]
    );
    return res.rows[0] || null;
  }

  async function deleteCategory(id) {
    id = validation.positiveId(id);
    const catRes = await query("SELECT name FROM public.categories WHERE id = $1", [id]);
    if (!catRes.rows.length) return null;
    const catName = catRes.rows[0].name;

    if (catName.toLowerCase() === "general") {
      throw new Error("The default 'General' category cannot be deleted.");
    }

    const statements = [
      { text: "SELECT id FROM public.categories WHERE id = $1 FOR UPDATE", params: [id] },
      "INSERT INTO public.categories (name) VALUES ('General') ON CONFLICT (name) DO NOTHING",
      { text: "UPDATE public.books SET category = 'General', updated_at = NOW() WHERE category = (SELECT name FROM public.categories WHERE id = $1)", params: [id] },
      { text: "UPDATE public.blogs SET category = 'General', updated_at = NOW() WHERE category = (SELECT name FROM public.categories WHERE id = $1)", params: [id] },
      { text: "DELETE FROM public.categories WHERE id = $1 AND LOWER(name) <> 'general' RETURNING *", params: [id] },
    ];
    const results = await transaction(statements);
    const res = results.at(-1);
    return res.rows[0] || null;
  }

  // ----------------------------------------------------
  // Blog Posts
  // ----------------------------------------------------
  function calculateReadTime(text) {
    const plainText = (text || "").replace(/<[^>]+>/g, " ").trim();
    const words = plainText ? plainText.split(/\s+/).length : 0;
    const mins = Math.max(1, Math.ceil(words / 200));
    return `${mins} min read`;
  }

  function generateSlug(title) {
    const base = (title || "post")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "")
      .slice(0, 50);
    return `${base}-${Date.now().toString(36)}`;
  }

  async function getAllBlogs(category, search) {
    category = validation.text(category, "Category", 100);
    search = validation.text(search, "Search", 200);
    let sql = "SELECT * FROM public.blogs WHERE published = true";
    const params = [];

    if (category && category !== "All") {
      params.push(category);
      sql += ` AND category = $${params.length}`;
    }

    if (search && search.trim()) {
      params.push(`%${search.trim()}%`);
      sql += ` AND (title ILIKE $${params.length} OR excerpt ILIKE $${params.length} OR content ILIKE $${params.length} OR author ILIKE $${params.length})`;
    }

    sql += " ORDER BY created_at DESC";
    const res = await query(sql, params);
    return res.rows;
  }

  async function getAdminAllBlogs() {
    const res = await query("SELECT * FROM public.blogs ORDER BY created_at DESC");
    return res.rows;
  }

  async function getBlogById(idOrSlug, { publicOnly = true } = {}) {
    const filter = publicOnly ? " AND published = true" : "";
    const isNumeric = !isNaN(parseInt(idOrSlug, 10)) && /^\d+$/.test(String(idOrSlug).trim());
    if (isNumeric) {
      const res = await query(`SELECT * FROM public.blogs WHERE id = $1${filter}`, [validation.positiveId(idOrSlug)]);
      if (res.rows.length) return res.rows[0];
    }
    const slugRes = await query(`SELECT * FROM public.blogs WHERE slug = $1${filter}`, [validation.text(String(idOrSlug), "Slug", 255, { required: true })]);
    return slugRes.rows[0] || null;
  }

  async function createBlog({ title, slug, author, category, excerpt, content, cover_url, read_time, published }) {
    title = validation.text(title, "Title", 255, { required: true });
    author = validation.text(author, "Author", 255);
    category = validation.text(category, "Category", 100);
    excerpt = validation.text(excerpt, "Excerpt", 200000);
    content = validation.richText(content);
    if (!content.trim()) throw validation.badRequest("Content is required.");
    cover_url = validation.safeUrl(cover_url);
    published = validation.boolean(published);
    const cleanTitle = (title || "").trim();
    const cleanSlug = (slug || "").trim() || generateSlug(cleanTitle);
    const cleanAuthor = (author || "Maryam Irekeola, PhD").trim();
    const cleanCat = (category || "General").trim();
    const readTimeStr = read_time || calculateReadTime(content);
    const autoExcerpt = excerpt && excerpt.trim() ? excerpt.trim() : (content || "").replace(/<[^>]+>/g, " ").trim().slice(0, 180) + "...";

    const res = await query(
      `INSERT INTO public.blogs
        (title, slug, author, category, excerpt, content, cover_url, read_time, published, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW(), NOW())
       RETURNING *`,
      [
        cleanTitle,
        cleanSlug,
        cleanAuthor,
        cleanCat,
        autoExcerpt,
        content || "",
        cover_url && cover_url.trim() && !cover_url.includes("maryam-avatar.jpg") ? cover_url.trim() : null,
        readTimeStr,
        published !== undefined ? published : true,
      ]
    );
    return res.rows[0];
  }

  async function updateBlog(id, fields) {
    id = validation.positiveId(id);
    const allowed = ["title", "slug", "author", "category", "excerpt", "content", "cover_url", "read_time", "published"];
    const keys = validation.editableFields(fields, allowed);
    fields = { ...fields };
    for (const key of keys) {
      if (key === "content") fields[key] = validation.richText(fields[key]);
      else if (key === "cover_url") fields[key] = validation.safeUrl(fields[key]);
      else if (key === "published") fields[key] = validation.boolean(fields[key]);
      else fields[key] = validation.text(fields[key], key, key === "category" ? 100 : key === "read_time" ? 50 : key === "excerpt" ? 200000 : 255, { required: ["title", "slug", "category"].includes(key) });
    }
    if (keys.includes("content") && !fields.content.trim()) throw validation.badRequest("Content is required.");
    if (keys.length === 0) return getBlogById(id, { publicOnly: false });

    if (fields.content && !fields.read_time) {
      fields.read_time = calculateReadTime(fields.content);
      if (!keys.includes("read_time")) keys.push("read_time");
    }

    const setClause = keys.map((k, idx) => `"${k}" = $${idx + 1}`).join(", ");
    const values = keys.map((k) => fields[k]);
    values.push(id);

    const res = await query(
      `UPDATE public.blogs SET ${setClause}, updated_at = NOW() WHERE id = $${values.length} RETURNING *`,
      values
    );
    return res.rows[0];
  }

  async function deleteBlog(id) {
    id = validation.positiveId(id);
    const res = await query("DELETE FROM public.blogs WHERE id = $1 RETURNING *", [id]);
    return res.rows[0] || null;
  }

  async function recordDownload({ book_id, blog_id, item_type, title, book_title, visitor_name, visitor_email }) {
    const cleanType = item_type === "blog" ? "blog" : "book";
    const finalTitle = (title || book_title || "Untitled Document").trim();
    const res = await query(
      `INSERT INTO public.book_downloads (book_id, blog_id, item_type, book_title, visitor_name, visitor_email, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW())
       RETURNING *`,
      [
        cleanType === "book" ? (book_id ? parseInt(book_id, 10) : null) : null,
        cleanType === "blog" ? (blog_id ? parseInt(blog_id, 10) : null) : null,
        cleanType,
        finalTitle,
        visitor_name.trim(),
        visitor_email.trim().toLowerCase(),
      ]
    );
    return res.rows[0];
  }

  async function getAllDownloads() {
    const res = await query(`
      SELECT d.*,
             b.category as book_category,
             bl.category as blog_category,
             COALESCE(d.item_type, 'book') as item_type
      FROM public.book_downloads d
      LEFT JOIN public.books b ON d.book_id = b.id
      LEFT JOIN public.blogs bl ON d.blog_id = bl.id
      ORDER BY d.created_at DESC
    `);
    return res.rows;
  }

  async function createAuthSession(id, adminId, expiresAt) {
    await transaction([
      "DELETE FROM public.admin_sessions WHERE expires_at <= NOW()",
      { text: "INSERT INTO public.admin_sessions (id, admin_id, expires_at) VALUES ($1, $2, $3)", params: [id, adminId, expiresAt] },
    ]);
  }

  async function getAuthSession(id) {
    const res = await query("SELECT u.* FROM public.admin_sessions s JOIN public.admin_users u ON u.id = s.admin_id WHERE s.id = $1 AND s.expires_at > NOW()", [id]);
    return res.rows[0] || null;
  }

  async function revokeAuthSession(id) {
    await query("DELETE FROM public.admin_sessions WHERE id = $1", [id]);
  }

  async function getDownloadGrant(recordId, type, itemId) {
    const column = type === "book" ? "book_id" : "blog_id";
    const res = await query(`SELECT id FROM public.book_downloads WHERE id = $1 AND item_type = $2 AND ${column} = $3`, [recordId, type, itemId]);
    return res.rows[0] || null;
  }

  async function isObjectReferenced(key) {
    const res = await query(`SELECT EXISTS (
      SELECT 1 FROM public.books WHERE pdf_key = $1 OR RIGHT(pdf_url, LENGTH($1) + 1) = '/' || $1 OR RIGHT(cover_url, LENGTH($1) + 1) = '/' || $1
      UNION ALL SELECT 1 FROM public.blogs WHERE RIGHT(cover_url, LENGTH($1) + 1) = '/' || $1
    ) AS referenced`, [key]);
    return res.rows[0]?.referenced === true;
  }

  return {
    query,
    transaction,
    getAllBooks,
    getBookById,
    createBook,
    updateBook,
    deleteBook,
    getAdminByUsername,
    createAuthSession,
    getAuthSession,
    revokeAuthSession,
    getDownloadGrant,
    isObjectReferenced,
    getAllCategories,
    createCategory,
    deleteCategory,
    recordDownload,
    getAllDownloads,
    getAllBlogs,
    getAdminAllBlogs,
    getBlogById,
    createBlog,
    updateBlog,
    deleteBlog,
  };
}

function createSqlTransport(options) {
  return { query: (text, params) => query(text, params, options), transaction: statements => transaction(statements, options) };
}

module.exports = { ...createDatabase(), createDatabase, createSqlTransport };

