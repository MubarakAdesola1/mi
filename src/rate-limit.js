function rateLimit({ limit, windowMs = 60000, maxKeys = 10000, now = Date.now }) {
  const attempts = new Map();
  return (req, res, next) => {
    const time = now();
    if (attempts.size >= maxKeys) for (const [key, entry] of attempts) if (entry.resetAt <= time) attempts.delete(key);
    const key = req.ip;
    let entry = attempts.get(key);
    if (!entry || entry.resetAt <= time) {
      if (!entry && attempts.size >= maxKeys) return res.status(429).json({ success: false, error: "Too many requests. Please try again shortly." });
      entry = { count: 0, resetAt: time + windowMs };
      attempts.set(key, entry);
    }
    if (++entry.count > limit) {
      res.setHeader("Retry-After", Math.ceil((entry.resetAt - time) / 1000));
      return res.status(429).json({ success: false, error: "Too many requests. Please try again shortly." });
    }
    next();
  };
}

module.exports = { rateLimit };
