const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'resources.json');

fs.mkdirSync(DATA_DIR, { recursive: true });

let resources = [];
try { resources = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch { resources = []; }
const save = () => fs.writeFileSync(DATA_FILE, JSON.stringify(resources, null, 2));

const tokens = new Set();
const issueToken = () => {
  const t = crypto.randomBytes(32).toString('hex');
  tokens.add(t);
  return t;
};
function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!tokens.has(t)) return res.status(401).json({ error: '未授权，请重新登录' });
  next();
}

const attempts = new Map();
const MAX_ATTEMPTS = 5;
const LOCK_MS = 5 * 60 * 1000;
function isLocked(ip) {
  const a = attempts.get(ip);
  if (!a) return false;
  if (Date.now() > a.until) { attempts.delete(ip); return false; }
  return a.count >= MAX_ATTEMPTS;
}
function recordFail(ip) {
  const a = attempts.get(ip) || { count: 0, until: 0 };
  a.count += 1; a.until = Date.now() + LOCK_MS;
  attempts.set(ip, a);
}
function safeEqual(a, b) {
  const ba = Buffer.from(String(a)), bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function normalizeUrl(raw) {
  if (typeof raw !== 'string') return null;
  let s = raw.trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!u.hostname || !u.hostname.includes('.')) return null;
    return u;
  } catch { return null; }
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.post('/api/login', (req, res) => {
  const ip = req.ip;
  if (isLocked(ip)) return res.status(429).json({ error: '尝试次数过多，请 5 分钟后再试' });
  const { password } = req.body || {};
  if (typeof password !== 'string' || !safeEqual(password, ADMIN_PASSWORD)) {
    recordFail(ip);
    return res.status(401).json({ error: '密码错误' });
  }
  attempts.delete(ip);
  res.json({ token: issueToken() });
});

app.post('/api/logout', (req, res) => {
  const h = req.headers.authorization || '';
  tokens.delete(h.startsWith('Bearer ') ? h.slice(7) : '');
  res.json({ ok: true });
});

app.get('/api/me', requireAuth, (req, res) => res.json({ admin: true }));

const publicItem = it => ({
  id: it.id,
  title: it.title,
  url: it.url,
  domain: it.domain,
  desc: it.desc,
  category: it.category,
  createdAt: it.createdAt,
  clicks: it.clicks || 0
});

app.get('/api/resources', (req, res) => {
  res.json(resources.slice().sort((a, b) => b.createdAt - a.createdAt).map(publicItem));
});

app.post('/api/resources', requireAuth, (req, res) => {
  const title = String(req.body.title || '').trim().slice(0, 120);
  if (!title) return res.status(400).json({ error: '标题不能为空' });

  const u = normalizeUrl(req.body.url);
  if (!u) return res.status(400).json({ error: '链接格式不正确，请填写 http/https 地址' });

  const item = {
    id: crypto.randomUUID(),
    title,
    url: u.toString(),
    domain: u.hostname.replace(/^www\./, ''),
    desc: String(req.body.desc || '').trim().slice(0, 300),
    category: String(req.body.category || '其他').slice(0, 20),
    createdAt: Date.now(),
    clicks: 0
  };
  resources.push(item);
  save();
  res.json(publicItem(item));
});

app.post('/api/resources/:id/click', (req, res) => {
  const it = resources.find(r => r.id === req.params.id);
  if (!it) return res.status(404).json({ error: '资源不存在' });
  it.clicks = (it.clicks || 0) + 1;
  save();
  res.json({ clicks: it.clicks });
});

app.delete('/api/resources/:id', requireAuth, (req, res) => {
  const idx = resources.findIndex(r => r.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: '资源不存在' });
  resources.splice(idx, 1);
  save();
  res.json({ ok: true });
});

app.use((req, res) => res.status(404).json({ error: 'Not Found' }));

app.listen(PORT, () => {
  console.log(`✅ 服务已启动: http://localhost:${PORT}`);
});
