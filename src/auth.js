const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const { createHash, randomUUID } = require("crypto");
require("dotenv").config({ path: ".env.local", quiet: true });

const COOKIE_NAME = "admin_session";
const SESSION_SECONDS = 8 * 60 * 60;
const ISSUER = "maryam-irekeola";

function assertConfiguration(secret = process.env.JWT_SECRET) {
  if (typeof secret !== "string" || secret.trim().length < 32) {
    throw new Error("JWT_SECRET must be a dedicated secret of at least 32 characters.");
  }
  return secret;
}

function createAuth({ db = require("./db"), secret = process.env.JWT_SECRET } = {}) {
  const signingSecret = () => assertConfiguration(secret);
  const fingerprint = hash => createHash("sha256").update(hash).digest("hex");
  const publicUser = user => ({ id: Number(user.id), username: user.username, role: user.role });
  const cookieOptions = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/" };

  function verify(token, audience) {
    try {
      return jwt.verify(token, signingSecret(), { algorithms: ["HS256"], issuer: ISSUER, audience });
    } catch { return null; }
  }

  function getToken(req) {
    const header = req.headers.authorization;
    if (header) return /^Bearer [^\s]+$/.test(header) ? header.slice(7) : null;
    const match = (req.headers.cookie || "").split(";").map(part => part.trim()).find(part => part.startsWith(`${COOKIE_NAME}=`));
    if (!match) return null;
    try { return decodeURIComponent(match.slice(COOKIE_NAME.length + 1)); } catch { return null; }
  }

  async function loginAdmin(username, password) {
    signingSecret();
    if (typeof username !== "string" || !username.trim() || username.length > 100 || typeof password !== "string" || password.length < 12 || Buffer.byteLength(password) > 72) {
      throw new Error("Invalid username or password.");
    }
    const user = await db.getAdminByUsername(username.trim());
    if (!user || user.role !== "admin" || !(await bcrypt.compare(password, user.password_hash))) {
      throw new Error("Invalid username or password.");
    }
    const jti = randomUUID();
    const token = jwt.sign({ ...publicUser(user), passwordVersion: fingerprint(user.password_hash) }, signingSecret(), {
      algorithm: "HS256", issuer: ISSUER, audience: "admin", expiresIn: SESSION_SECONDS, jwtid: jti,
    });
    const claims = verify(token, "admin");
    await db.createAuthSession(jti, user.id, new Date(claims.exp * 1000).toISOString());
    return { token, user: publicUser(user) };
  }

  async function authenticate(req) {
    const token = getToken(req);
    const claims = token && verify(token, "admin");
    if (!claims || !claims.jti || !Number.isSafeInteger(claims.id) || claims.role !== "admin") return null;
    const user = await db.getAuthSession(claims.jti);
    if (!user || Number(user.id) !== claims.id || user.username !== claims.username || user.role !== "admin" || fingerprint(user.password_hash) !== claims.passwordVersion) return null;
    req.user = publicUser(user);
    req.session = { id: claims.jti, expiresAt: claims.exp * 1000 };
    return req.user;
  }

  async function requireAuth(req, res, next) {
    try {
      if (!(await authenticate(req))) return res.status(401).json({ success: false, error: "Authentication required." });
      next();
    } catch (err) { next(err); }
  }

  function setSessionCookie(res, token) {
    res.cookie(COOKIE_NAME, token, { ...cookieOptions, maxAge: SESSION_SECONDS * 1000 });
  }

  async function logout(req, res) {
    await db.revokeAuthSession(req.session.id);
    res.clearCookie(COOKIE_NAME, cookieOptions);
  }

  function downloadTicket(type, id, recordId) {
    return jwt.sign({ type, id: Number(id), recordId: Number(recordId) }, signingSecret(), {
      algorithm: "HS256", issuer: ISSUER, audience: "download", expiresIn: "10m",
    });
  }

  function requireDownload(type) {
    return async (req, res, next) => {
      try {
        if (await authenticate(req)) return next();
        const grant = typeof req.query.ticket === "string" && verify(req.query.ticket, "download");
        if (!grant || grant.type !== type || grant.id !== Number(req.params.id) || !Number.isSafeInteger(grant.recordId) || !(await db.getDownloadGrant(grant.recordId, type, grant.id))) {
          return res.status(403).json({ success: false, error: "Please register your name and email before downloading." });
        }
        next();
      } catch (err) { next(err); }
    };
  }

  return { assertConfiguration: signingSecret, loginAdmin, verifyToken: token => verify(token, "admin"), authenticate, requireAuth, setSessionCookie, logout, downloadTicket, requireDownload };
}

module.exports = { ...createAuth(), createAuth, assertConfiguration };
