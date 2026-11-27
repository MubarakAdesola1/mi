require("dotenv").config({ path: ".env.local", quiet: true });
const bcrypt = require("bcryptjs");
const { randomBytes } = require("crypto");
const defaultDb = require("../src/db");

const schema = [
  "SELECT pg_advisory_xact_lock(67418201)",
  `CREATE TABLE IF NOT EXISTS public.schema_migrations (version INT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`,
  `CREATE TABLE IF NOT EXISTS public.books (
    id SERIAL PRIMARY KEY, title VARCHAR(255) NOT NULL, author VARCHAR(255) DEFAULT 'Maryam Irekeola, PhD',
    category VARCHAR(100) DEFAULT 'Publication', description TEXT, cover_url TEXT, pdf_url TEXT NOT NULL, pdf_key TEXT,
    page_count INT DEFAULT 1, created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS public.admin_users (
    id SERIAL PRIMARY KEY, username VARCHAR(100) UNIQUE NOT NULL, password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(50) DEFAULT 'admin', created_at TIMESTAMPTZ DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS public.categories (id SERIAL PRIMARY KEY, name VARCHAR(100) UNIQUE NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW())`,
  `CREATE TABLE IF NOT EXISTS public.blogs (
    id SERIAL PRIMARY KEY, title VARCHAR(255) NOT NULL, slug VARCHAR(255) UNIQUE, author VARCHAR(255) DEFAULT 'Maryam Irekeola, PhD',
    category VARCHAR(100) DEFAULT 'General', excerpt TEXT, content TEXT NOT NULL, cover_url TEXT,
    read_time VARCHAR(50) DEFAULT '4 min read', published BOOLEAN DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS public.book_downloads (
    id SERIAL PRIMARY KEY, book_id INT REFERENCES public.books(id) ON DELETE SET NULL,
    book_title VARCHAR(255) NOT NULL, visitor_name VARCHAR(150) NOT NULL, visitor_email VARCHAR(255) NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
  )`,
  `ALTER TABLE public.book_downloads ADD COLUMN IF NOT EXISTS blog_id INT REFERENCES public.blogs(id) ON DELETE SET NULL`,
  `ALTER TABLE public.book_downloads ADD COLUMN IF NOT EXISTS item_type VARCHAR(50) DEFAULT 'book'`,
  `CREATE TABLE IF NOT EXISTS public.admin_sessions (
    id UUID PRIMARY KEY, admin_id INT NOT NULL REFERENCES public.admin_users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS admin_sessions_expires_at_idx ON public.admin_sessions(expires_at)`,
  `INSERT INTO public.categories (name) VALUES ('General'), ('Publication'), ('Academic Toolkits'), ('Research Guides'), ('Policy Briefs'), ('Publications') ON CONFLICT (name) DO NOTHING`,
  `INSERT INTO public.categories (name) SELECT DISTINCT category FROM public.books WHERE category IS NOT NULL AND category <> '' ON CONFLICT (name) DO NOTHING`,
  `INSERT INTO public.categories (name) SELECT DISTINCT category FROM public.blogs WHERE category IS NOT NULL AND category <> '' ON CONFLICT (name) DO NOTHING`,
  `UPDATE public.books SET category = 'General' WHERE category IS NULL OR category = ''`,
  `UPDATE public.blogs SET category = 'General' WHERE category IS NULL OR category = ''`,
  `ALTER TABLE public.books ALTER COLUMN category SET NOT NULL`,
  `ALTER TABLE public.blogs ALTER COLUMN category SET NOT NULL`,
  `DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'books_category_fkey' AND conrelid = 'public.books'::regclass) THEN
      ALTER TABLE public.books ADD CONSTRAINT books_category_fkey FOREIGN KEY (category) REFERENCES public.categories(name) ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'blogs_category_fkey' AND conrelid = 'public.blogs'::regclass) THEN
      ALTER TABLE public.blogs ADD CONSTRAINT blogs_category_fkey FOREIGN KEY (category) REFERENCES public.categories(name) ON UPDATE CASCADE;
    END IF;
  END $$`,
  `INSERT INTO public.schema_migrations (version) VALUES (1) ON CONFLICT (version) DO NOTHING`,
];

function validateAdminCredentials(username, password) {
  if (typeof username !== "string" || !username.trim() || username.length > 100) throw new Error("ADMIN_USERNAME is required and must contain at most 100 characters.");
  if (typeof password !== "string" || password.length < 12 || Buffer.byteLength(password) > 72) throw new Error("ADMIN_PASSWORD must contain at least 12 characters and at most 72 bytes.");
}

async function provisionAdmin({ db = defaultDb, username, password, replace = false }) {
  validateAdminCredentials(username, password);
  const hash = await bcrypt.hash(password, 12);
  const update = replace ? "DO UPDATE SET password_hash = EXCLUDED.password_hash, role = 'admin'" : "DO NOTHING";
  const result = await db.query(`INSERT INTO public.admin_users (username, password_hash, role) VALUES ($1, $2, 'admin') ON CONFLICT (username) ${update} RETURNING id`, [username.trim(), hash]);
  return result.rows[0] || null;
}

async function runMigration({ db = defaultDb, env = process.env } = {}) {
  if (env.ADMIN_USERNAME || env.ADMIN_PASSWORD) validateAdminCredentials(env.ADMIN_USERNAME, env.ADMIN_PASSWORD);
  await db.transaction(schema);
  // Disable the known legacy credential. Existing sessions also become invalid when its hash changes.
  const users = await db.query("SELECT id, password_hash FROM public.admin_users");
  for (const user of users.rows) {
    if (await bcrypt.compare("admin123", user.password_hash)) {
      const lockedHash = await bcrypt.hash(randomBytes(48).toString("base64url"), 12);
      await db.query("UPDATE public.admin_users SET password_hash = $1 WHERE id = $2 AND password_hash = $3", [lockedHash, user.id, user.password_hash]);
      console.warn("Disabled a legacy default password. Provision a new administrator password with npm run admin:provision.");
    }
  }
  if (env.ADMIN_USERNAME && env.ADMIN_PASSWORD) await provisionAdmin({ db, username: env.ADMIN_USERNAME, password: env.ADMIN_PASSWORD });
  console.log("Database migration completed.");
}

if (require.main === module) runMigration().catch(err => { console.error("Migration failed:", err.message); process.exitCode = 1; });
module.exports = { runMigration, provisionAdmin, validateAdminCredentials, schema };
