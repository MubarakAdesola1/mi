const fs = require("fs");
const path = require("path");
const { build } = require("./build");

const root = path.join(__dirname, "..");

/** Verify application sources and stage static assets in public/ for Vercel CDN delivery. */
function vercelBuild() {
  build();
  const publicDir = path.join(root, "public");
  const targetAssets = path.join(publicDir, "assets");
  fs.rmSync(publicDir, { recursive: true, force: true });
  fs.mkdirSync(publicDir, { recursive: true });
  fs.cpSync(path.join(root, "assets"), targetAssets, { recursive: true });
  console.log("Prepared public/assets for Vercel deployment.");
}

if (require.main === module) {
  try {
    vercelBuild();
  } catch (err) {
    console.error("Vercel build failed:", err.message);
    process.exitCode = 1;
  }
}

module.exports = { vercelBuild };
