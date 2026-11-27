const PUBLIC_EVENTS = new Set(["BOOK_CREATED", "BOOK_UPDATED", "BOOK_DELETED", "BLOG_CREATED", "BLOG_UPDATED", "BLOG_DELETED", "CATEGORY_CREATED", "CATEGORY_DELETED", "BOOKS_REFRESH", "BLOGS_REFRESH"]);

function createRealtime() {
  const clients = new Set();

  function addClient(res, { admin = false, sessionId, expiresAt, reauthorize } = {}) {
    const client = { res, admin, sessionId, expiresAt, reauthorize };
    clients.add(client);
    let checking = false;
    let lastCheck = Date.now();
    const heartbeat = setInterval(async () => {
      if (checking) return;
      checking = true;
      try {
        if (admin && (Date.now() >= expiresAt || (Date.now() - lastCheck >= 60000 && !(await reauthorize())))) return res.end();
        if (admin && Date.now() - lastCheck >= 60000) lastCheck = Date.now();
        if (!res.write(": heartbeat\n\n")) res.end();
      } catch { res.end(); }
      finally { checking = false; }
    }, 15000);
    heartbeat.unref();
    const remove = () => { clearInterval(heartbeat); clients.delete(client); };
    res.on("close", remove);
    res.on("error", remove);
    res.on("finish", remove);
  }

  function broadcastEvent(type, payload = {}) {
    for (const client of clients) {
      if (!client.admin && (!PUBLIC_EVENTS.has(type) || (type === "BLOG_CREATED" && payload.published === false))) continue;
      if (client.admin && Date.now() >= client.expiresAt) { client.res.end(); continue; }
      // Public streams are invalidation notices, never complete database records.
      const event = { type, payload: client.admin ? payload : { id: payload.id }, timestamp: new Date().toISOString() };
      try { if (!client.res.write(`data: ${JSON.stringify(event)}\n\n`)) client.res.end(); }
      catch { client.res.end(); }
    }
  }

  function closeSession(id) { for (const client of clients) if (client.sessionId === id) client.res.end(); }
  function close() { for (const client of clients) client.res.end(); }
  function getRealtimeConfig() { return { active: true, clientCount: clients.size }; }
  return { addClient, broadcastEvent, closeSession, close, getRealtimeConfig };
}

module.exports = { ...createRealtime(), createRealtime };
