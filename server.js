// CERBERUS BACKEND — OPTIMISED + CLEAN
const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });
app.use(express.json({ limit: '10kb' }));

const API_KEY = "CerberusX9mK2pL8nR4wQ7dY3jT6bF1";
const LRM_KEY = "c100e5bbf16aec1f78e77c29bb7b9c7a92a0665e8e2689dde7cf";
const LRM_PID = "e8eb0746ccdf220f26138572cfa51c69";

app.get('/', (_req, res) => res.send('online'));

function broadcast(obj) {
  const buf = Buffer.from(JSON.stringify(obj));
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(buf);
    }
  }
}

async function isKeyValid(key) {
  try {
    const r = await fetch(`https://api.luarmor.net/v3/projects/${LRM_PID}/users?user_key=${key}`, {
      headers: { Authorization: LRM_KEY }
    });
    const d = await r.json();
    if (!d.success || !d.users?.length) return false;
    const u = d.users[0];
    if (u.banned) return false;
    if (u.auth_expire !== -1 && u.auth_expire < Math.floor(Date.now() / 1000)) return false;
    return true;
  } catch { return false; }
}

const jobPresence = {};
const clientKeys = new Map();

// ✅ Check every 5s instead of 60s
// ✅ Send {"type":"expired"} before closing so the Lua client stops reconnecting
setInterval(async () => {
  for (const [ws, key] of clientKeys.entries()) {
    if (ws.readyState !== WebSocket.OPEN) {
      clientKeys.delete(ws);
      continue;
    }
    if (!await isKeyValid(key)) {
      try {
        ws.send(JSON.stringify({ type: 'expired' })); // ✅ tell client before closing
      } catch (_) {}
      ws.close(4001, 'Key expired');
      clientKeys.delete(ws);
    }
  }
}, 5000); // ✅ was 60000

wss.on('connection', async (ws, req) => {
  const rawUrl = req.url || '/';
  const qIndex = rawUrl.indexOf('?');
  const params = qIndex >= 0 ? new URLSearchParams(rawUrl.slice(qIndex + 1)) : new URLSearchParams();

  if (params.get('key') !== API_KEY) {
    ws.close(4001, 'Unauthorized');
    return;
  }

  const userKey = params.get('user_key');
  if (userKey) {
    if (!await isKeyValid(userKey)) {
      try {
        ws.send(JSON.stringify({ type: 'expired' })); // ✅ also on initial connect with dead key
      } catch (_) {}
      ws.close(4001, 'Key expired');
      return;
    }
    clientKeys.set(ws, userKey);
  }

  let _username = null;
  let _jobId    = null;

  ws.on('message', data => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'presence_join' && msg.username && msg.job_id) {
      _username = msg.username;
      _jobId    = msg.job_id;

      if (jobPresence[_jobId]) {
        for (const existingUser of jobPresence[_jobId]) {
          if (existingUser !== _username) {
            ws.send(JSON.stringify({ type: 'presence_join', username: existingUser, job_id: _jobId }));
          }
        }
      }

      if (!jobPresence[_jobId]) jobPresence[_jobId] = new Set();
      jobPresence[_jobId].add(_username);
      broadcast({ type: 'presence_join', username: _username, job_id: _jobId });
      return;
    }

    broadcast(msg);
  });

  ws.on('close', () => {
    clientKeys.delete(ws);
    if (_username && _jobId) {
      if (jobPresence[_jobId]) {
        jobPresence[_jobId].delete(_username);
        if (jobPresence[_jobId].size === 0) delete jobPresence[_jobId];
      }
      broadcast({ type: 'presence_leave', username: _username, job_id: _jobId });
    }
  });
});

app.post('/submit', (req, res) => {
  if (req.headers['x-api-key'] !== API_KEY) return res.status(401).json({ error: 'Unauthorized' });
  const b = req.body;
  if (!b?.name) return res.status(400).json({ error: 'Missing name' });
  broadcast({
    type:     "brainrot",
    name:     b.name,
    gen:      b.gen      || "?",
    mutation: b.mutation || "None",
    value:    b.value    || 0,
    job_id:   b.job_id   || "",
    place_id: b.place_id || ""
  });
  res.json({ ok: true });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log("Cerberus backend running on port", PORT));

setInterval(() => {
  const buf = Buffer.from(JSON.stringify({ type: "ping" }));
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) client.send(buf);
  }
}, 20000);
