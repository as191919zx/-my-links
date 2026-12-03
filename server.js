const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123'; // 在 Railway 变量里改密码

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'resources.json');

fs.mkdirSync(DATA_DIR, { recursive: true });
let resources = [];
try { resources = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch { resources = []; }
const saveRes = () => fs.writeFileSync(DATA_FILE, JSON.stringify(resources, null, 2));

// 图片上传配置
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(DATA_DIR, 'uploads');
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '.jpg';
    cb(null, crypto.randomUUID() + ext);
  }
});
const upload = multer({ storage, limits: { fileSize: 10 * 1024 * 1024 } });

// 简单的内存 Token 用于后台鉴权
const tokens = new Set();

function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!tokens.has(t)) return res.status(401).json({ error: '请先登录后台' });
  next();
}

const app = express();
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// 后台页面路由
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// 后台登录
app.post('/api/admin/login', (req, res) => {
  const { password } = req.body || {};
  if (password === ADMIN_PASSWORD) {
    const token = crypto.randomBytes(32).toString('hex');
    tokens.add(token);
    res.json({ token });
  } else {
    res.status(401).json({ error: '密码错误' });
  }
});

// 获取所有资源（公开）
app.get('/api/resources', (req, res) => {
  const list = resources.slice().sort((a, b) => b.createdAt - a.createdAt);
  res.json(list);
});

// 上传资源（需后台登录）
app.post('/api/resources', requireAuth, upload.single('image'), (req, res) => {
  const title = String(req.body.title || '').trim().slice(0, 120);
  const rawUrl = String(req.body.url || '').trim();
  if (!title || !rawUrl) return res.status(400).json({ error: '标题和链接不能为空' });

  let url = rawUrl;
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  let domain = '';
  try { domain = new URL(url).hostname.replace(/^www\./, ''); } catch { return res.status(400).json({ error: '链接格式错误' }); }

  const item = {
    id: crypto.randomUUID(),
    title,
    url,
    domain,
    desc: String(req.body.desc || '').trim().slice(0, 300),
    category: String(req.body.category || '其他').slice(0, 20),
    image: req.file ? `/api/images/${req.file.filename}` : null,
    createdAt: Date.now(),
    clicks: 0
  };
  resources.push(item);
  saveRes();
  res.json(item);
});

// 读取图片
app.get('/api/images/:filename', (req, res) => {
  const filePath = path.join(DATA_DIR, 'uploads', req.params.filename);
  if (!fs.existsSync(filePath)) return res.status(404).end();
  res.sendFile(filePath);
});

// 记录点击（公开）
app.post('/api/resources/:id/click', (req, res) => {
  const it = resources.find(r => r.id === req.params.id);
  if (it) { it.clicks = (it.clicks || 0) + 1; saveRes(); }
  res.json({ ok: true });
});

// 删除资源（需后台登录）
app.delete('/api/resources/:id', requireAuth, (req, res) => {
  const idx = resources.findIndex(r => r.id === req.params.id);
  if (idx > -1) {
    resources.splice(idx, 1);
    saveRes();
  }
  res.json({ ok: true });
});

app.listen(PORT, () => console.log(`✅ 运行在端口: ${PORT}`));
