require("dotenv").config({ path: ".env.local", quiet: true });
const { provisionAdmin } = require("./migrate");

provisionAdmin({ username: process.env.ADMIN_USERNAME, password: process.env.ADMIN_PASSWORD, replace: true })
  .then(() => console.log("Administrator provisioned. Existing sessions for the old password are invalidated."))
  .catch(err => { console.error(err.message); process.exitCode = 1; });
