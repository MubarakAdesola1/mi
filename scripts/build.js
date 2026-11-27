const fs = require("fs");
const path = require("path");
const vm = require("vm");
const root = path.join(__dirname, "..");

function build() {
  const files = ["index.html", "blog.html", "post.html", "books.html", "admin/index.html", "partials/site-header.html", "assets/css/custom.css", "assets/js/main.js", "assets/js/helpers.js", "assets/js/accessibility.js", "assets/js/site-header.js", "assets/js/downloads.js", "assets/admin/admin.css", "assets/admin/admin.js", "server.js"];
  for (const file of files) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    if (file.endsWith(".js")) new vm.Script(source, { filename: file });
    if (file.endsWith(".html")) for (const match of source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if (!/\bsrc\s*=/.test(match[1])) new vm.Script(match[2], { filename: file });
    }
  }
  for (const directory of ["src", "scripts", "test"]) for (const file of fs.readdirSync(path.join(root, directory))) {
    if (file.endsWith(".js")) new vm.Script(fs.readFileSync(path.join(root, directory, file), "utf8"), { filename: `${directory}/${file}` });
  }
  console.log("Application files and JavaScript verified. Build does not access or modify external services.");
}
if (require.main === module) { try { build(); } catch (err) { console.error("Build failed:", err.message); process.exitCode = 1; } }
module.exports = { build };
