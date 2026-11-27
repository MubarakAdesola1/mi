const sanitizeHtml = require("sanitize-html");

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function text(value, name, maxLength, { required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) throw badRequest(`${name} is required.`);
    return "";
  }
  if (typeof value !== "string") throw badRequest(`${name} must be text.`);
  const clean = value.trim();
  if (clean.length > maxLength) throw badRequest(`${name} is too long.`);
  if (required && !clean) throw badRequest(`${name} is required.`);
  return clean;
}

function positiveId(value) {
  if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(Number(value)) || Number(value) < 1) throw badRequest("Invalid document ID.");
  return Number(value);
}

function safeUrl(value, { optional = true } = {}) {
  const url = text(value, "URL", 2048, { required: !optional });
  if (!url) return "";
  if (/^(?:\/?assets\/)[\w./-]+$/.test(url) && !url.includes("..")) return url.startsWith("/") ? url : `/${url}`;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" && !parsed.username && !parsed.password) return parsed.href;
  } catch {}
  throw badRequest("Please provide a valid HTTPS image URL.");
}

function richText(value) {
  return sanitizeHtml(text(value, "Content", 200000), {
    allowedTags: ["p", "br", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "b", "em", "i", "u", "s", "blockquote", "ul", "ol", "li", "a", "img", "hr", "pre", "code", "table", "thead", "tbody", "tr", "th", "td"],
    allowedAttributes: { a: ["href", "title"], img: ["src", "alt", "title", "width", "height"], th: ["colspan", "rowspan"], td: ["colspan", "rowspan"] },
    allowedSchemes: ["https", "http", "mailto"], allowedSchemesByTag: { img: ["https"] }, allowProtocolRelative: false,
    disallowedTagsMode: "discard", enforceHtmlBoundary: true,
  });
}

function boolean(value, fallback = true) {
  if (value === undefined) return fallback;
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  throw badRequest("Published must be true or false.");
}

function editableFields(fields, allowed) {
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) throw badRequest("Invalid update data.");
  const keys = Object.keys(fields);
  if (keys.some(key => !allowed.includes(key))) throw badRequest("Unsupported update field.");
  return keys;
}

function lead(body = {}) {
  const name = text(body.name, "Name", 150, { required: true });
  const email = text(body.email, "Email", 255, { required: true }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badRequest("Please provide a valid email address.");
  return { name, email };
}

module.exports = { badRequest, text, positiveId, safeUrl, richText, boolean, editableFields, lead };
