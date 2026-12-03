const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const nodemailer = require('nodemailer');

const PORT = process.env.PORT || 3000;
// 只有这个邮箱能发布！
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@qq.com'; 
const QQ_EMAIL = process.env.QQ_EMAIL;
const QQ_SMTP_PASSWORD = process.env.QQ_SMTP_PASSWORD;

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'resources.json');

fs.mkdirSync(DATA_DIR, { recursive: true });
let resources = [];
try { resources = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch { resources = []; }
const save = () => fs.writeFileSync(DATA_FILE, JSON.stringify(resources, null, 2));

// 邮件发送器
const transporter = nodemailer.createTransport({
  service: 'qq',
  auth: { user: QQ_EMAIL, pass: QQ_SMTP_PASSWORD }
});

// 存储验证码和 Token
const codes = new Map();
const tokens = new Map();

function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : '';
  const user = tokens.get(t);
  if (!user) return res.status(401).json({ error: '请先登录' });
  if (!user.isAdmin) return res.status(403).json({ error: '只有管理员才能操作' });
  req.user = user;
  next();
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

// 发送验证码
app.post('/api/send-code', async (req, res) => {
  const { email } = req.body || {};
  if (!email || !email.includes('@')) return res.status(400).json({ error: '请输入正确的邮箱' });

  const existing = codes.get(email);
  if (existing && Date.now() - existing.sentAt < 60 * 1000) {
    return res.status(429).json({ error: '发送太频繁，请 60 秒后再试' });
  }

  const code = Math.floor(100000 + Math.random() * 900000).toString();
  codes.set(email, { code, sentAt: Date.now(), expiresAt: Date.now() + 5 * 60 * 1000 });

  try {
    await transporter.sendMail({
      from: `"资源社区" <${QQ_EMAIL}>`,
      to: email,
      subject: '【资源社区】登录验证码',
      html: `<p>您的验证码是：<b style="font-size:20px;color:#4f8cff;">${code}</b></p><p>5分钟内有效，请勿泄露。</p>`
    });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: '邮件发送失败，请检查邮箱配置' });
  }
});

// 验证码登录/注册
app.post('/api/login', (req, res) => {
  const { email, code } = req.body || {};
  const record = codes.get(email);

  if (!record) return res.status(400).json({ error: '请先获取验证码' });
  if (Date.now() > record.expiresAt) return res.status(400).json({ error: '验证码已过期' });
  if (record.code !== code) return res.status(400).json({ error: '验证码错误' });

  codes.delete(email);
  const token = crypto.randomBytes(32).toString('hex');
  const isAdmin = (email === ADMIN_EMAIL);
  tokens.set(token, { email, isAdmin });
  
  res.json({ token, isAdmin, email });
});

app.post('/api/logout', (req, res) => {
  const h = req.headers.authorization || '';
  tokens.delete(h.startsWith('Bearer ') ? h.slice(7) : '');
  res.json({ ok: true });
});

app.get('/api/me', requireAuth, (req, res) => res.json({ isAdmin: true, email: req.user.email }));

const publicItem = it => ({
  id: it.id, title: it.title, url: it.url, domain: it.domain,
  desc: it.desc, category: it.category, createdAt: it.createdAt, clicks: it.clicks || 0
});

app.get('/api/resources', (req, res) => {
  res.json(resources.slice().sort((a, b) => b.createdAt - a.createdAt).map(publicItem));
});

app.post('/api/resources', requireAuth, (req, res) => {
  const title = String(req.body.title || '').trim().slice(0, 120);
  if (!title) return res.status(400).json({ error: '标题不能为空' });

  const u = normalizeUrl(req.body.url);
  if (!u) return res.status(400).json({ error: '链接格式不正确' });

  const item = {
    id: crypto.randomUUID(), title, url: u.toString(),
    domain: u.hostname.replace(/^www\./, ''),
    desc: String(req.body.desc || '').trim().slice(0, 300),
    category: String(req.body.category || '其他').slice(0, 20),
    createdAt: Date.now(), clicks: 0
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
app.listen(PORT, () => console.log(`✅ 运行在端口: ${PORT}`));
