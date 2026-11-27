const { createHash } = require("crypto");

function createPdfCache({ maxBytes = 25 * 1024 * 1024, ttlMs = 300000, now = Date.now } = {}) {
  const entries = new Map();
  const pending = new Map();
  let size = 0;
  function remove(key) { const entry = entries.get(key); if (entry) { size -= entry.buffer.length; entries.delete(key); } }
  async function get(blog, generate) {
    const key = createHash("sha256").update(JSON.stringify([blog.id, blog.title, blog.author, blog.category, blog.excerpt, blog.content, blog.updated_at])).digest("hex");
    for (const [id, entry] of entries) if (entry.expiresAt <= now()) remove(id);
    if (entries.has(key)) return entries.get(key).buffer;
    if (pending.has(key)) return pending.get(key);
    if (pending.size >= 4) throw Object.assign(new Error("Document generation is busy. Please try again shortly."), { status: 503 });
    const work = Promise.resolve().then(generate).then(buffer => {
      if (buffer.length <= maxBytes) {
        while (size + buffer.length > maxBytes) remove(entries.keys().next().value);
        entries.set(key, { buffer, expiresAt: now() + ttlMs });
        size += buffer.length;
      }
      return buffer;
    }).finally(() => pending.delete(key));
    pending.set(key, work);
    return work;
  }
  return { get };
}

module.exports = { createPdfCache };
