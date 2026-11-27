// Explicit, read-only checks for a configured deployment. Default tests are isolated.
require("dotenv").config({ path: ".env.local", quiet: true });
if (process.env.RUN_SERVICE_CHECKS !== "1") {
  console.error("Set RUN_SERVICE_CHECKS=1 to run read-only checks against configured external services.");
  process.exitCode = 1;
} else {
  const db = require("../src/db");
  const storage = require("../src/storage");
  const auth = require("../src/auth");
  const realtime = require("../src/realtime");
  async function runTests() {
    auth.assertConfiguration();
    const result = await db.query("SELECT 1 AS alive");
    if (result.rows.length !== 1) throw new Error("Database check failed.");
    if (!(await storage.checkConnection())) throw new Error("Storage check failed.");
    if (!realtime.getRealtimeConfig().active) throw new Error("Realtime check failed.");
    console.log("Read-only service checks passed. No records or files were created.");
  }
  if (require.main === module) runTests().catch(err => { console.error("Service checks failed:", err.message); process.exitCode = 1; });
  module.exports = { runTests };
}
