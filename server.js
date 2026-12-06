const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123'; 

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'resources.json');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const TAGS_FILE = path.join(DATA_DIR, 'tags.json');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

let resources = [], config = { announcement: { enabled: false, text: '', bgImage: null, contentImages: [] } }, tags = [];
try { resources = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch { resources = []; }
try { config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { }
try { tags = JSON.parse(fs.readFileSync(TAGS_FILE, 'utf8')); } catch { tags = ['文档', '工具', '教程', '视频', '代码', '资讯', '其他']; }

if (!config.announcement) config.announcement = { enabled: false, text: '', bgImage: null, contentImages: [] };
if (config.announcement.images && !config.announcement.contentImages) {
  config.announcement.contentImages = config.announcement.images;
  delete config.announcement.images;
}

const saveRes = () => fs.writeFileSync(DATA_FILE, JSON.stringify(resources, null, 2));
const saveConfig = () => fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
const saveTags = () => fs.writeFileSync(TAGS_FILE, JSON.stringify(tags, null, 2));

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOADS_DIR),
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
app.use(express.json({ limit: '50mb' })); // 调大限制以容纳图片Base64
app.use(express.static(path.join(__dirname, 'public')));

app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));

app.post('/api/admin/login', (req, res) => {
  if (req.body.password === ADMIN_PASSWORD) {
    const token = crypto.randomBytes(32).toString('hex');
    tokens.add(token);
    res.json({ token });
  } else res.status(401).json({ error: '密码错误' });
});

app.get('/api/config', (req, res) => {
  res.json({ announcement: config.announcement, categories: ['全部', ...tags] });
});

app.post('/api/admin/announcement', requireAuth, upload.fields([
  { name: 'bgImage', maxCount: 1 },
  { name: 'contentImages', maxCount: 10 }
]), (req, res) => {
  config.announcement.enabled = req.body.enabled === 'true';
  config.announcement.text = req.body.text || '';

  if (req.files['bgImage']) {
    config.announcement.bgImage = `/api/images/${req.files['bgImage'][0].filename}`;
  } else if (req.body.clearBg === 'true') {
    config.announcement.bgImage = null;
  }

  if (req.files['contentImages']) {
    const newImgs = req.files['contentImages'].map(f => `/api/images/${f.filename}`);
    if (req.body.appendContent === 'true' && config.announcement.contentImages) {
      config.announcement.contentImages.push(...newImgs);
    } else {
      config.announcement.contentImages = newImgs;
    }
  } else if (req.body.clearContent === 'true') {
    config.announcement.contentImages = [];
  }

  saveConfig(); res.json({ ok: true });
});

app.post('/api/admin/tags', requireAuth, (req, res) => {
  tags = req.body.tags || [];
  saveTags(); res.json({ ok: true });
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

app.delete('/api/resources/:id', requireAuth, (req, res) => {
  resources = resources.filter(r => r.id !== req.params.id);
  saveRes(); res.json({ ok: true });
});

app.post('/api/resources/:id/click', (req, res) => {
  const it = resources.find(r => r.id === req.params.id);
  if (it) { it.clicks++; saveRes(); }
  res.json({ ok: true });
});

// 【新增】完整的导出接口（带图片）
app.get('/api/admin/export', requireAuth, (req, res) => {
  try {
    const backupData = {
      version: 2,
      resources: resources,
      images: {} // 用来存图片的 Base64
    };

    // 遍历资源，把所有关联的图片读成 Base64
    resources.forEach(r => {
      if (r.image) {
        const filename = r.image.split('/').pop();
        const filePath = path.join(UPLOADS_DIR, filename);
        if (fs.existsSync(filePath)) {
          const ext = path.extname(filename).slice(1) || 'jpeg';
          const base64 = fs.readFileSync(filePath).toString('base64');
          backupData.images[filename] = `data:image/${ext};base64,${base64}`;
        }
      }
    });

    res.json(backupData);
  } catch (err) {
    res.status(500).json({ error: '导出数据失败' });
  }
});

// 【修改】导入接口（兼容旧版，自动还原图片）
app.post('/api/admin/import', requireAuth, (req, res) => {
  const { data } = req.body;
  
  // 兼容旧版本（纯数组）
  if (Array.isArray(data)) {
    resources = data; saveRes(); 
    return res.json({ ok: true, count: resources.length });
  }

  // 新版本（包含文字 + 图片Base64）
  if (data && data.version === 2 && Array.isArray(data.resources)) {
    // 还原图片
    if (data.images) {
      for (const [filename, base64Str] of Object.entries(data.images)) {
        const filePath = path.join(UPLOADS_DIR, filename);
        const base64Data = base64Str.replace(/^data:image\/\w+;base64,/, "");
        fs.writeFileSync(filePath, Buffer.from(base64Data, 'base64'));
      }
    }
    // 还原数据
    resources = data.resources;
    saveRes();
    return res.json({ ok: true, count: resources.length });
  }

  res.status(400).json({ error: '备份文件格式不正确' });
});

app.get('/api/images/:filename', (req, res) => {
  const filePath = path.join(UPLOADS_DIR, req.params.filename);
  if (fs.existsSync(filePath)) res.sendFile(filePath); else res.status(404).end();
});

app.listen(PORT, () => console.log(`✅ Server running on port: ${PORT}`));
