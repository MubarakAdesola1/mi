const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const pages = new Set(['index.html', 'blog.html', 'post.html']);

function renderPublicPage(file) {
  if (!pages.has(file)) throw new Error('Unknown public page.');
  const document = fs.readFileSync(path.join(root, file), 'utf8');
  const header = fs.readFileSync(path.join(root, 'partials/site-header.html'), 'utf8');
  if (!document.includes('<!-- SITE_HEADER -->')) throw new Error('Public page is missing its shared header.');
  return document.replace('<!-- SITE_HEADER -->', header);
}

module.exports = { renderPublicPage };
