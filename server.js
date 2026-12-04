const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123'; 

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'resources.json');
const COMMENTS_FILE = path.join(DATA_DIR, 'comments.json');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');

fs.mkdirSync(DATA_DIR, { recursive: true });
let resources = [], comments = [], users = [], config = { announcement: '' };
try { resources = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch { resources = []; }
try { comments = JSON.parse(fs.readFileSync(COMMENTS_FILE, 'utf8')); } catch { comments = []; }
try { users = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8')); } catch { users = []; }
try { config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { config = { announcement: '' }; }

const saveRes = () => fs.writeFileSync(DATA_FILE, JSON.stringify(resources, null, 2));
const saveComments = () => fs.writeFileSync(COMMENTS_FILE, JSON.stringify(comments, null, 2));
const saveUsers = () => fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
const saveConfig = () => fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));

const ipCooldowns = new Map();
const COOLDOWN_MS = 60 * 60 * 1000; 

const BAD_WORDS = ['加微', '刷单', '兼职', '赚钱', '代发', '赌', '博', '色', '黄', '片', '裸', '炮', '嫖', '六合', '彩', 'VX', 'QQ', '加V', '微信', '引流', '吃瓜', '色情', '广告'];
function isValidNickname(name) {
  if (!name || name.trim().length !== 5) return false;
  const lowerName = name.toLowerCase();
  for (let word of BAD_WORDS) {
    if (lowerName.includes(word.toLowerCase())) return false;
  }
  return true;
}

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
app.set('trust proxy', 1);
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ====== 用户接口 ======
app.post('/api/user/register', (req, res) => {
  const { nickname } = req.body;
  if (!isValidNickname(nickname)) return res.status(400).json({ error: '昵称必须5个字且无敏感词' });
  const user = { id: crypto.randomUUID(), nickname: nickname.trim(), createdAt: Date.now() };
  users.push(user);
  saveUsers();
  res.json({ id: user.id, nickname: user.nickname });
});

app.get('/api/user/me', (req, res) => {
  const user = users.find(u => u.id === req.query.id);
  if (!user) return res.status(404).json({ error: '用户不存在' });
  res.json({ id: user.id, nickname: user.nickname, pendingName: user.pendingName });
});

app.post('/api/user/request-name', (req, res) => {
  const { id, newName } = req.body;
  if (!isValidNickname(newName)) return res.status(400).json({ error: '新昵称必须5个字且无敏感词' });
  const user = users.find(u => u.id === id);
  if (!user) return res.status(404).json({ error: '用户不存在' });
  user.pendingName = newName.trim();
  saveUsers();
  res.json({ ok: true });
});

app.get('/api/announcement', (req, res) => res.json(config));

// ====== 资源与评论接口 ======
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));

app.post('/api/admin/login', (req, res) => {
  if (req.body.password === ADMIN_PASSWORD) {
    const token = crypto.randomBytes(32).toString('hex');
    tokens.add(token);
    res.json({ token });
  } else res.status(401).json({ error: '密码错误' });
});

app.get('/api/resources', (req, res) => {
  res.json(resources.slice().sort((a, b) => {
    if (a.isPinned && !b.isPinned) return -1;
    if (!a.isPinned && b.isPinned) return 1;
    return b.createdAt - a.createdAt;
  }));
});

app.post('/api/resources', requireAuth, upload.single('image'), (req, res) => {
  const item = {
    id: crypto.randomUUID(),
    title: String(req.body.title).slice(0, 120),
    url: req.body.url.startsWith('http') ? req.body.url : 'https://' + req.body.url,
    domain: '', desc: String(req.body.desc).slice(0, 300),
    category: String(req.body.category || '其他'),
    image: req.file ? `/api/images/${req.file.filename}` : null,
    createdAt: Date.now(), clicks: 0, isPinned: req.body.isPinned === 'true'
  };
  try { item.domain = new URL(item.url).hostname.replace(/^www\./, ''); } catch { return res.status(400).json({error:'链接错误'}); }
  resources.push(item); saveRes(); res.json(item);
});

app.put('/api/resources/:id', requireAuth, upload.single('image'), (req, res) => {
  const it = resources.find(r => r.id === req.params.id);
  if (!it) return res.status(404).json({ error: '不存在' });
  it.title = String(req.body.title);
  it.url = req.body.url.startsWith('http') ? req.body.url : 'https://' + req.body.url;
  try { it.domain = new URL(it.url).hostname.replace(/^www\./, ''); } catch {}
  it.desc = String(req.body.desc); it.category = String(req.body.category);
  it.isPinned = req.body.isPinned === 'true';
  if (req.file) it.image = `/api/images/${req.file.filename}`;
  saveRes(); res.json(it);
});

app.get('/api/resources/:id/comments', (req, res) => {
  res.json(comments.filter(c => c.resourceId === req.params.id && c.status === 'approved').sort((a,b)=>b.createdAt-a.createdAt));
});

app.post('/api/resources/:id/comments', (req, res) => {
  const { nickname, content } = req.body;
  if (!content || !nickname) return res.status(400).json({ error: '必填' });
  const ip = req.ip, now = Date.now(), lastTime = ipCooldowns.get(ip);
  if (lastTime && now - lastTime < COOLDOWN_MS) return res.status(429).json({ error: '1小时内只能发一次评论' });
  comments.push({ id: crypto.randomUUID(), resourceId: req.params.id, nickname: nickname.trim(), content: content.trim(), status: 'pending', createdAt: now });
  saveComments(); ipCooldowns.set(ip, now); res.json({ ok: true });
});

app.post('/api/resources/:id/click', (req, res) => {
  const it = resources.find(r => r.id === req.params.id);
  if (it) { it.clicks++; saveRes(); }
  res.json({ ok: true });
});

app.delete('/api/resources/:id', requireAuth, (req, res) => {
  resources = resources.filter(r => r.id !== req.params.id);
  comments = comments.filter(c => c.resourceId !== req.params.id);
  saveRes(); saveComments(); res.json({ ok: true });
});

// ====== 后台管理接口 ======
app.get('/api/admin/comments/pending', requireAuth, (req, res) => {
  res.json(comments.filter(c => c.status === 'pending').sort((a,b)=>b.createdAt-a.createdAt).map(c => {
    const r = resources.find(x => x.id === c.resourceId);
    return { ...c, resourceTitle: r ? r.title : '已删除' };
  }));
});

app.put('/api/admin/comments/:id/approve', requireAuth, (req, res) => {
  const c = comments.find(x => x.id === req.params.id);
  if (c) { c.status = 'approved'; saveComments(); }
  res.json({ ok: true });
});

app.delete('/api/admin/comments/:id', requireAuth, (req, res) => {
  comments = comments.filter(x => x.id !== req.params.id);
  saveComments(); res.json({ ok: true });
});

app.post('/api/admin/import', requireAuth, (req, res) => {
  if (!Array.isArray(req.body.data)) return res.status(400).json({ error: '格式错误' });
  resources = req.body.data; saveRes(); res.json({ ok: true, count: resources.length });
});

// 用户管理
app.get('/api/admin/users', requireAuth, (req, res) => res.json(users));
app.put('/api/admin/users/:id/approve-name', requireAuth, (req, res) => {
  const u = users.find(x => x.id === req.params.id);
  if (u && u.pendingName) { u.nickname = u.pendingName; delete u.pendingName; saveUsers(); }
  res.json({ ok: true });
});
app.put('/api/admin/users/:id/reject-name', requireAuth, (req, res) => {
  const u = users.find(x => x.id === req.params.id);
  if (u) { delete u.pendingName; saveUsers(); }
  res.json({ ok: true });
});
app.put('/api/admin/users/:id', requireAuth, (req, res) => {
  const u = users.find(x => x.id === req.params.id);
  if (u) { u.nickname = req.body.nickname; delete u.pendingName; saveUsers(); }
  res.json({ ok: true });
});
app.delete('/api/admin/users/:id', requireAuth, (req, res) => {
  users = users.filter(x => x.id !== req.params.id); saveUsers(); res.json({ ok: true });
});

app.post('/api/admin/announcement', requireAuth, (req, res) => {
  config.announcement = req.body.text || '';
  saveConfig(); res.json({ ok: true });
});

app.get('/api/images/:filename', (req, res) => {
  const filePath = path.join(DATA_DIR, 'uploads', req.params.filename);
  if (fs.existsSync(filePath)) res.sendFile(filePath); else res.status(404).end();
});

app.listen(PORT, () => console.log(`✅ Port: ${PORT}`));
