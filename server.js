const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123'; 

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'resources.json');

fs.mkdirSync(DATA_DIR, { recursive: true });
let resources = [];
try { resources = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch { resources = []; }
const saveRes = () => fs.writeFileSync(DATA_FILE, JSON.stringify(resources, null, 2));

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

const tokens = new Set();
function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!tokens.has(t)) return res.status(401).json({ error: '请先登录后台' });
  next();
}

const app = express();
app.use(express.json({ limit: '10mb' })); // 调大限制以容纳导入的 JSON
app.use(express.static(path.join(__dirname, 'public')));

app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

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

app.get('/api/resources', (req, res) => {
  const list = resources.slice().sort((a, b) => {
    if (a.isPinned && !b.isPinned) return -1;
    if (!a.isPinned && b.isPinned) return 1;
    return b.createdAt - a.createdAt;
  });
  res.json(list);
});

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
    clicks: 0,
    isPinned: req.body.isPinned === 'true'
  };
  resources.push(item);
  saveRes();
  res.json(item);
});

app.put('/api/resources/:id', requireAuth, upload.single('image'), (req, res) => {
  const it = resources.find(r => r.id === req.params.id);
  if (!it) return res.status(404).json({ error: '资源不存在' });

  if (req.body.title) it.title = String(req.body.title).trim().slice(0, 120);
  if (req.body.desc !== undefined) it.desc = String(req.body.desc).trim().slice(0, 300);
  if (req.body.category) it.category = String(req.body.category).slice(0, 20);
  
  if (req.body.url) {
    let url = String(req.body.url).trim();
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    try { 
      it.url = url;
      it.domain = new URL(url).hostname.replace(/^www\./, '');
    } catch { return res.status(400).json({ error: '链接格式错误' }); }
  }

  if (req.body.isPinned !== undefined) it.isPinned = req.body.isPinned === 'true';
  if (req.file) it.image = `/api/images/${req.file.filename}`;

  saveRes();
  res.json(it);
});

// 新增：导入数据接口
app.post('/api/admin/import', requireAuth, (req, res) => {
  const importData = req.body.data;
  if (!Array.isArray(importData)) return res.status(400).json({ error: '数据格式错误' });

  // 可以做一些基础校验，过滤掉格式不对的数据
  const cleanData = importData.filter(it => it && it.id && it.title && it.url).map(it => ({
    id: it.id || crypto.randomUUID(),
    title: String(it.title).slice(0, 120),
    url: it.url,
    domain: it.domain || '',
    desc: it.desc || '',
    category: it.category || '其他',
    image: it.image || null,
    createdAt: it.createdAt || Date.now(),
    clicks: it.clicks || 0,
    isPinned: !!it.isPinned
  }));

  resources = cleanData;
  saveRes();
  res.json({ ok: true, count: resources.length });
});

app.get('/api/images/:filename', (req, res) => {
  const filePath = path.join(DATA_DIR, 'uploads', req.params.filename);
  if (!fs.existsSync(filePath)) return res.status(404).end();
  res.sendFile(filePath);
});

app.post('/api/resources/:id/click', (req, res) => {
  const it = resources.find(r => r.id === req.params.id);
  if (it) { it.clicks = (it.clicks || 0) + 1; saveRes(); }
  res.json({ ok: true });
});

app.delete('/api/resources/:id', requireAuth, (req, res) => {
  const idx = resources.findIndex(r => r.id === req.params.id);
  if (idx > -1) {
    resources.splice(idx, 1);
    saveRes();
  }
  res.json({ ok: true });
});

app.listen(PORT, () => console.log(`✅ 运行在端口: ${PORT}`));
