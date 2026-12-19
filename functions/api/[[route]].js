// ============================================================
// Bookmark Hub · Cloudflare Pages Functions (single catch-all)
// 运行环境：Web Standards API，零外部依赖
// 绑定：DB (D1)、KV (可选)；环境变量：ADMIN_PASSWORD、JWT_SECRET
// ============================================================

const TE = new TextEncoder();
const TD = new TextDecoder();

// ---------- 通用工具 ----------
function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers }
  });
}
function fail(message, status = 400, code = 'ERROR') {
  return json({ ok: false, error: message, code }, status);
}
function b64url(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64url(str) {
  let s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function b64std(str) {
  let s = '';
  for (const b of TE.encode(String(str))) s += String.fromCharCode(b);
  return btoa(s);
}
function constantEqual(a, b) {
  a = String(a == null ? '' : a);
  b = String(b == null ? '' : b);
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function parseCookies(request) {
  const out = {};
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore */ }
  }
  return out;
}
async function body(request) {
  try {
    const raw = await request.json();
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}
function domainOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}
function clampInt(v, min, max, fallback) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

// ---------- 密码学：JWT / PBKDF2 / AES-GCM ----------
async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', TE.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
async function signJWT(payload, secret, maxAge) {
  const head = b64url(TE.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const now = Math.floor(Date.now() / 1000);
  const bodyPart = b64url(TE.encode(JSON.stringify({ ...payload, iat: now, exp: now + maxAge })));
  const data = head + '.' + bodyPart;
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), TE.encode(data));
  return data + '.' + b64url(sig);
}
async function verifyJWT(token, secret) {
  if (!token) return null;
  const parts = String(token).split('.');
  if (parts.length !== 3) return null;
  try {
    const ok = await crypto.subtle.verify(
      'HMAC', await hmacKey(secret), unb64url(parts[2]), TE.encode(parts[0] + '.' + parts[1])
    );
    if (!ok) return null;
    const payload = JSON.parse(TD.decode(unb64url(parts[1])));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch { return null; }
}
// Cloudflare Workers 的 Web Crypto 对 PBKDF2 迭代次数上限为 100000（超过会抛错）。
const PBKDF2_ITERATIONS = 100000;
async function hashPassword(password) {
  const iterations = PBKDF2_ITERATIONS;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', TE.encode(String(password)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, 256
  );
  return 'pbkdf2$' + iterations + '$' + b64url(salt) + '$' + b64url(bits);
}
async function verifyPassword(password, stored) {
  if (!stored) return false;
  if (!stored.startsWith('pbkdf2$')) return constantEqual(password, stored);
  const parts = stored.split('$');
  // 兼容两种格式：pbkdf2$<iterations>$<salt>$<hash>（新）与 pbkdf2$<salt>$<hash>（旧）
  let iterations, s, h;
  if (parts.length === 4) {
    iterations = parseInt(parts[1], 10) || PBKDF2_ITERATIONS;
    s = parts[2]; h = parts[3];
  } else {
    iterations = PBKDF2_ITERATIONS;
    s = parts[1]; h = parts[2];
  }
  if (!s || !h) return false;
  try {
    // 兜底钳制到 100000，防止旧数据里的高迭代次数在 Workers 运行时抛错。
    const safeIterations = Math.min(iterations, 100000);
    const key = await crypto.subtle.importKey('raw', TE.encode(String(password)), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: unb64url(s), iterations: safeIterations, hash: 'SHA-256' }, key, 256
    );
    return constantEqual(b64url(bits), h);
  } catch { return false; }
}
async function aesKey(secret) {
  const digest = await crypto.subtle.digest('SHA-256', TE.encode(secret));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
async function encryptText(text, secret) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(secret), TE.encode(String(text)));
  return 'gcm$' + b64url(iv) + '$' + b64url(ct);
}
async function decryptText(stored, secret) {
  if (!stored) return '';
  if (!stored.startsWith('gcm$')) return stored;
  const [, iv, ct] = stored.split('$');
  try {
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: unb64url(iv) }, await aesKey(secret), unb64url(ct)
    );
    return TD.decode(pt);
  } catch { return ''; }
}
function cookie(name, value, maxAge, secure) {
  const s = `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}` + (secure ? '; Secure' : '');
  return s;
}

// ---------- D1 辅助 ----------
async function all(db, sql, params = []) {
  const r = await db.prepare(sql).bind(...params).all();
  return r.results || [];
}
async function one(db, sql, params = []) {
  return (await db.prepare(sql).bind(...params).first()) || null;
}
async function run(db, sql, params = []) {
  return db.prepare(sql).bind(...params).run();
}

// ---------- 建表语句（与 schema.sql 一致） ----------
const DDL = [
  `CREATE TABLE IF NOT EXISTS folders (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, parent_id INTEGER REFERENCES folders(id) ON DELETE CASCADE, icon TEXT DEFAULT 'folder', sort_order INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS tags (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, color TEXT DEFAULT '#3B49DF', created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS bookmarks (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, url TEXT NOT NULL, description TEXT DEFAULT '', favicon TEXT DEFAULT '', folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL, starred INTEGER DEFAULT 0, pinned INTEGER DEFAULT 0, archived INTEGER DEFAULT 0, trashed INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS bookmark_tags (bookmark_id INTEGER NOT NULL REFERENCES bookmarks(id) ON DELETE CASCADE, tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE, PRIMARY KEY (bookmark_id, tag_id))`,
  `CREATE TABLE IF NOT EXISTS permissions (id INTEGER PRIMARY KEY AUTOINCREMENT, target_type TEXT NOT NULL, target_id INTEGER NOT NULL, visibility TEXT NOT NULL DEFAULT 'public', password_hash TEXT DEFAULT '', UNIQUE (target_type, target_id))`,
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS webdav_config (id INTEGER PRIMARY KEY CHECK (id = 1), url TEXT DEFAULT '', username TEXT DEFAULT '', password_encrypted TEXT DEFAULT '', backup_path TEXT DEFAULT '', updated_at TEXT DEFAULT (datetime('now')))`,
  `CREATE INDEX IF NOT EXISTS idx_bookmarks_folder ON bookmarks(folder_id)`,
  `CREATE INDEX IF NOT EXISTS idx_bookmarks_created ON bookmarks(created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_bookmarks_flags ON bookmarks(pinned, starred, trashed, archived)`,
  `CREATE INDEX IF NOT EXISTS idx_permissions_target ON permissions(target_type, target_id)`,
  `CREATE INDEX IF NOT EXISTS idx_bt_tag ON bookmark_tags(tag_id)`
];

const SEED_FOLDERS = [
  [1, '设计灵感', null, 'palette', 1],
  [2, '开发资源', null, 'code', 2],
  [3, '阅读清单', null, 'book-open', 3],
  [4, '技术书籍', 3, 'library', 1],
  [5, '私人收藏', null, 'lock', 5]
];
const SEED_TAGS = [
  [1, '设计', '#8B5CF6'], [2, '开发', '#3B49DF'], [3, '效率', '#059669'],
  [4, '阅读', '#D97706'], [5, '灵感', '#EC4899']
];
const SEED_BOOKMARKS = [
  [1, 'Figma — 协作式界面设计工具', 'https://www.figma.com/', '团队实时协作的设计与原型平台', 'https://www.figma.com/favicon.ico', 1, 1, 1, '-1 hours', [1, 3]],
  [2, 'Dribbble — 设计师作品社区', 'https://dribbble.com/', '全球设计师的灵感集散地', 'https://dribbble.com/favicon.ico', 1, 1, 0, '-5 hours', [1, 5]],
  [3, 'Tailwind CSS 官方文档', 'https://tailwindcss.com/docs', '实用类优先的 CSS 框架', 'https://tailwindcss.com/favicon.ico', 2, 0, 1, '-2 days', [2]],
  [4, 'MDN Web Docs', 'https://developer.mozilla.org/', 'Web 技术权威参考文档', 'https://developer.mozilla.org/favicon.ico', 2, 0, 0, '-3 days', [2]],
  [5, 'Cloudflare Developers', 'https://developers.cloudflare.com/', 'Pages / Workers / D1 官方文档', 'https://developers.cloudflare.com/favicon.ico', 2, 1, 0, '-4 days', [2, 3]],
  [6, 'GitHub', 'https://github.com/', '代码托管与协作平台', 'https://github.com/favicon.ico', 2, 0, 0, '-6 days', [2]],
  [7, 'Notion 模板库', 'https://www.notion.so/templates', '个人与团队效率模板', 'https://www.notion.so/favicon.ico', 5, 0, 0, '-8 days', [3]],
  [8, '《深度工作》读书笔记', 'https://www.calnewport.com/books/deep-work/', '关于专注力与知识工作的经典', 'https://www.calnewport.com/favicon.ico', 4, 1, 0, '-9 days', [4, 3]],
  [9, 'Awesome Design Resources', 'https://github.com/bradtraversy/design-resources-for-developers', '开发者可用的设计资源合集', 'https://github.com/favicon.ico', 1, 0, 0, '-14 days', [1, 5]],
  [10, 'Linear — 高效项目管理', 'https://linear.app/', '现代软件团队的协作工具', 'https://linear.app/favicon.ico', 2, 1, 0, '-28 days', [3]]
];

async function seed(db) {
  const stmts = [];
  for (const f of SEED_FOLDERS) {
    stmts.push(db.prepare('INSERT OR IGNORE INTO folders (id,name,parent_id,icon,sort_order) VALUES (?,?,?,?,?)').bind(...f));
  }
  for (const t of SEED_TAGS) {
    stmts.push(db.prepare('INSERT OR IGNORE INTO tags (id,name,color) VALUES (?,?,?)').bind(...t));
  }
  for (const b of SEED_BOOKMARKS) {
    stmts.push(db.prepare(
      `INSERT OR IGNORE INTO bookmarks (id,title,url,description,favicon,folder_id,starred,pinned,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,datetime('now', ?),datetime('now', ?))`
    ).bind(b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], b[8], b[8]));
    for (const tid of b[9]) {
      stmts.push(db.prepare('INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) VALUES (?,?)').bind(b[0], tid));
    }
  }
  stmts.push(db.prepare(`INSERT OR IGNORE INTO permissions (target_type,target_id,visibility,password_hash) VALUES ('folder',4,'public','')`));
  stmts.push(db.prepare(`INSERT OR IGNORE INTO permissions (target_type,target_id,visibility,password_hash) VALUES ('folder',5,'public','')`));
  const initialSettings = [
    ['site_name', '我的书签库'], ['owner_name', '站长'], ['owner_avatar', ''],
    ['access_mode', 'hybrid'], ['global_guest_password', ''], ['seeded_permissions', '0']
  ];
  for (const [k, v] of initialSettings) {
    stmts.push(db.prepare('INSERT OR IGNORE INTO settings (key,value) VALUES (?,?)').bind(k, v));
  }
  stmts.push(db.prepare(`INSERT OR IGNORE INTO webdav_config (id,url,username,password_encrypted,backup_path,updated_at) VALUES (1,'','','','',datetime('now'))`));
  await db.batch(stmts);
}

async function ensureSeedPermissions(db) {
  const row = await one(db, `SELECT value FROM settings WHERE key='seeded_permissions'`);
  if (row && row.value === '1') return;
  // 示例：技术书籍文件夹 → 独立密码；私人收藏 → 仅管理员
  const hash = await hashPassword('demo1234');
  await run(db, `UPDATE permissions SET visibility='independent', password_hash=? WHERE target_type='folder' AND target_id=4`, [hash]);
  await run(db, `UPDATE permissions SET visibility='admin_only', password_hash='' WHERE target_type='folder' AND target_id=5`, []);
  await run(db, `INSERT INTO settings (key,value) VALUES ('seeded_permissions','1') ON CONFLICT(key) DO UPDATE SET value='1'`);
}

async function ensureInit(ctx) {
  const { db, kv } = ctx;
  let ready = false;
  if (kv) {
    try { ready = (await kv.get('bm:init:v1')) === '1'; } catch { /* KV 降级 */ }
  }
  if (!ready) {
    try {
      const t = await one(db, `SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name IN ('folders','bookmarks','permissions','settings','webdav_config')`);
      ready = !!t && Number(t.n) === 5;
    } catch { ready = false; }
  }
  if (!ready) {
    for (const sql of DDL) await db.prepare(sql).run();
    await seed(db);
  }
  await ensureSeedPermissions(db);
  if (kv) {
    try { await kv.put('bm:init:v1', '1'); } catch { /* ignore */ }
  }
}

// ---------- 上下文与权限 ----------
async function buildContext(env, request) {
  const cookies = parseCookies(request);
  const secret = env.JWT_SECRET || 'change-this-secret-in-production';
  const adminPayload = await verifyJWT(cookies.bm_admin, secret);
  const unlockPayload = await verifyJWT(cookies.bm_unlock, secret);
  const ctx = {
    env, request, db: env.DB, kv: env.KV, secret, cookies,
    admin: !!adminPayload,
    unlocks: new Set(Array.isArray(unlockPayload?.u) ? unlockPayload.u : []),
    secure: String(new URL(request.url).protocol).startsWith('https')
  };
  await ensureInit(ctx);
  ctx.settings = Object.fromEntries(
    (await all(ctx.db, 'SELECT key, value FROM settings')).map(r => [r.key, r.value])
  );
  ctx.mode = ['public', 'hybrid', 'private'].includes(ctx.settings.access_mode) ? ctx.settings.access_mode : 'hybrid';
  return ctx;
}

function permMap(perms) {
  const m = {};
  for (const p of perms) m[p.target_type + ':' + p.target_id] = p;
  return m;
}
function canSee(perm, ctx) {
  if (ctx.admin) return true;
  if (ctx.mode === 'public') return true;
  if (ctx.mode === 'private') return false;
  const v = perm?.visibility || 'public';
  if (v === 'public') return true;
  if (v === 'global_password') return ctx.unlocks.has('global');
  if (v === 'independent') return ctx.unlocks.has((perm.target_type || '') + ':' + perm.target_id);
  return false;
}
function isLocked(perm, ctx) {
  if (ctx.admin) return false;
  if (ctx.mode === 'public') return false;
  if (ctx.mode === 'private') return true;
  const v = perm?.visibility || 'public';
  if (v === 'public') return false;
  if (v === 'global_password') return !ctx.unlocks.has('global');
  if (v === 'independent') return !ctx.unlocks.has((perm.target_type || '') + ':' + perm.target_id);
  return v === 'admin_only';
}

async function loadAll(ctx) {
  const [folders, tags, bookmarks, bt, perms] = await Promise.all([
    all(ctx.db, 'SELECT * FROM folders ORDER BY sort_order, id'),
    all(ctx.db, 'SELECT * FROM tags ORDER BY id'),
    all(ctx.db, 'SELECT * FROM bookmarks ORDER BY id'),
    all(ctx.db, 'SELECT bookmark_id, tag_id FROM bookmark_tags'),
    all(ctx.db, 'SELECT target_type, target_id, visibility, (password_hash <> \'\') AS has_password FROM permissions')
  ]);
  const tagIds = {};
  for (const r of bt) (tagIds[r.bookmark_id] ||= []).push(r.tag_id);
  return { folders, tags, bookmarks, perms, tagIds };
}

// ---------- 路由处理 ----------
async function handleLogin(ctx, b) {
  if (!constantEqual(b.password, ctx.env.ADMIN_PASSWORD || '')) {
    return fail('密码错误', 401, 'BAD_PASSWORD');
  }
  const token = await signJWT({ role: 'admin' }, ctx.secret, 7 * 24 * 3600);
  return json({ ok: true, expiresIn: 7 * 24 * 3600 }, 200, {
    'Set-Cookie': cookie('bm_admin', token, 7 * 24 * 3600, ctx.secure)
  });
}

async function handleLogout(ctx) {
  return json({ ok: true }, 200, {
    'Set-Cookie': [
      cookie('bm_admin', '', 0, ctx.secure),
      cookie('bm_unlock', '', 0, ctx.secure)
    ].join(', ')
  });
}

async function handleMe(ctx) {
  return json({
    ok: true,
    me: {
      admin: ctx.admin,
      unlocks: [...ctx.unlocks],
      mode: ctx.mode,
      site: {
        name: ctx.settings.site_name || '我的书签库',
        owner: ctx.settings.owner_name || '站长',
        avatar: ctx.settings.owner_avatar || ''
      }
    }
  });
}

async function handleUnlock(ctx, b) {
  const type = String(b.type || '');
  const id = Number(b.id || 0);
  let valid = false;
  let key = '';
  if (type === 'global') {
    const stored = ctx.settings.global_guest_password || '';
    valid = !!stored && await verifyPassword(b.password, stored);
    key = 'global';
  } else if (['folder', 'tag', 'bookmark'].includes(type) && id > 0) {
    const p = await one(ctx.db, 'SELECT * FROM permissions WHERE target_type=? AND target_id=?', [type, id]);
    if (p && (p.visibility === 'independent' || p.visibility === 'global_password')) {
      if (p.visibility === 'global_password') {
        valid = await verifyPassword(b.password, ctx.settings.global_guest_password || '');
        key = 'global';
      } else {
        valid = await verifyPassword(b.password, p.password_hash);
        key = type + ':' + id;
      }
    }
  }
  if (!valid) return fail('解锁密码错误', 401, 'BAD_PASSWORD');
  const unlocks = new Set(ctx.unlocks);
  unlocks.add(key);
  const token = await signJWT({ u: [...unlocks] }, ctx.secret, 30 * 24 * 3600);
  return json({ ok: true, unlocks: [...unlocks] }, 200, {
    'Set-Cookie': cookie('bm_unlock', token, 30 * 24 * 3600, ctx.secure)
  });
}

async function handleBootstrap(ctx) {
  const { folders, tags, bookmarks, perms, tagIds } = await loadAll(ctx);
  const pm = permMap(perms);
  // 目录/标签本身始终下发（以便访客看到锁标识并触发解锁），但内容严格按权限过滤。
  const flags = {};
  for (const p of perms) {
    if (isLocked(p, ctx)) flags[p.target_type + ':' + p.target_id] = true;
  }
  const foldersOut = folders.map(f => ({ ...f, locked: !!flags['folder:' + f.id] }));
  const tagsOut = tags.map(t => ({ ...t, locked: !!flags['tag:' + t.id] }));
  const visibleBookmarks = bookmarks.filter(b => {
    if (b.archived || b.trashed) return false;
    if (b.folder_id && flags['folder:' + b.folder_id]) return false;
    if (flags['bookmark:' + b.id]) return false;
    return true;
  }).map(b => ({
    ...b,
    domain: domainOf(b.url),
    tag_ids: (tagIds[b.id] || []).filter(t => !flags['tag:' + t])
  }));
  return json({
    ok: true,
    data: {
      folders: foldersOut, tags: tagsOut, bookmarks: visibleBookmarks,
      locked: flags,
      permissions: perms.map(p => ({ target_type: p.target_type, target_id: p.target_id, visibility: p.visibility })),
      settings: {
        name: ctx.settings.site_name || '我的书签库',
        owner: ctx.settings.owner_name || '站长',
        avatar: ctx.settings.owner_avatar || '',
        access_mode: ctx.mode
      },
      me: { admin: ctx.admin, unlocks: [...ctx.unlocks] }
    }
  });
}

function requireAdmin(ctx) {
  return ctx.admin ? null : fail('需要管理员权限', 401, 'AUTH_REQUIRED');
}

async function handleAdminAll(ctx) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const { folders, tags, bookmarks, perms, tagIds } = await loadAll(ctx);
  return json({
    ok: true,
    data: {
      folders, tags, bookmarks: bookmarks.map(b => ({ ...b, domain: domainOf(b.url), tag_ids: tagIds[b.id] || [] })),
      permissions: perms,
      settings: ctx.settings,
      me: { admin: true }
    }
  });
}

async function handleMutate(ctx, b) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const { op, kind, data = {} } = b;
  const db = ctx.db;
  if (!['create', 'update', 'delete'].includes(op) || !['bookmark', 'folder', 'tag'].includes(kind)) {
    return fail('无效的操作参数');
  }
  if (op === 'delete') {
    const id = Number(data.id || 0);
    if (!id) return fail('缺少 id');
    const table = kind === 'bookmark' ? 'bookmarks' : kind === 'folder' ? 'folders' : 'tags';
    await run(db, `DELETE FROM ${table} WHERE id=?`, [id]);
    if (kind === 'folder') await run(db, `DELETE FROM permissions WHERE target_type='folder' AND target_id=?`, [id]);
    if (kind === 'tag') await run(db, `DELETE FROM permissions WHERE target_type='tag' AND target_id=?`, [id]);
    if (kind === 'bookmark') await run(db, `DELETE FROM permissions WHERE target_type='bookmark' AND target_id=?`, [id]);
    return json({ ok: true });
  }
  let id = Number(data.id || 0);
  if (kind === 'bookmark') {
    const fields = {
      title: String(data.title || '').slice(0, 300),
      url: String(data.url || '').slice(0, 2000),
      description: String(data.description || '').slice(0, 1000),
      favicon: String(data.favicon || '').slice(0, 500),
      folder_id: data.folder_id ? Number(data.folder_id) : null,
      starred: data.starred ? 1 : 0,
      pinned: data.pinned ? 1 : 0,
      archived: data.archived ? 1 : 0,
      trashed: data.trashed ? 1 : 0
    };
    if (!fields.title || !fields.url) return fail('标题与链接不能为空');
    const keys = Object.keys(fields);
    if (id) {
      await run(db, `UPDATE bookmarks SET ${keys.map(k => k + '=?').join(',')}, updated_at=datetime('now') WHERE id=?`, [...keys.map(k => fields[k]), id]);
    } else {
      const r = await run(db, `INSERT INTO bookmarks (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`, keys.map(k => fields[k]));
      id = Number(r.lastRowId);
    }
    const wanted = Array.isArray(data.tag_ids) ? data.tag_ids.map(Number).filter(Boolean) : [];
    await run(db, 'DELETE FROM bookmark_tags WHERE bookmark_id=?', [id]);
    const stmts = wanted.map(t => db.prepare('INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) VALUES (?,?)').bind(id, t));
    if (stmts.length) await db.batch(stmts);
  } else if (kind === 'folder') {
    const name = String(data.name || '').slice(0, 120);
    if (!name) return fail('文件夹名不能为空');
    const parent = data.parent_id ? Number(data.parent_id) : null;
    const icon = String(data.icon || 'folder').slice(0, 60);
    const sort = clampInt(data.sort_order, 0, 9999, 0);
    if (id) await run(db, 'UPDATE folders SET name=?,parent_id=?,icon=?,sort_order=? WHERE id=?', [name, parent === id ? null : parent, icon, sort, id]);
    else {
      const r = await run(db, 'INSERT INTO folders (name,parent_id,icon,sort_order) VALUES (?,?,?,?)', [name, parent, icon, sort]);
      id = Number(r.lastRowId);
    }
  } else {
    const name = String(data.name || '').replace(/^#/, '').slice(0, 60);
    if (!name) return fail('标签名不能为空');
    const color = String(data.color || '#3B49DF').slice(0, 30);
    if (id) await run(db, 'UPDATE tags SET name=?,color=? WHERE id=?', [name, color, id]);
    else {
      const r = await run(db, 'INSERT OR IGNORE INTO tags (name,color) VALUES (?,?)', [name, color]);
      id = Number(r.lastRowId) || 0;
    }
  }
  return json({ ok: true, id });
}

async function handleSettings(ctx, b) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const allowed = ['site_name', 'owner_name', 'owner_avatar', 'access_mode'];
  const stmts = [];
  for (const k of allowed) {
    if (Object.prototype.hasOwnProperty.call(b, k)) {
      let v = String(b[k] || '');
      if (k === 'access_mode' && !['public', 'hybrid', 'private'].includes(v)) v = 'hybrid';
      stmts.push(ctx.db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(k, v.slice(0, 500)));
    }
  }
  if (Object.prototype.hasOwnProperty.call(b, 'global_guest_password')) {
    const p = String(b.global_guest_password || '');
    if (p) stmts.push(ctx.db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind('global_guest_password', await hashPassword(p)));
  }
  if (stmts.length) await ctx.db.batch(stmts);
  return json({ ok: true });
}

async function handlePermission(ctx, b) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const type = String(b.target_type || '');
  const id = Number(b.target_id || 0);
  const visibility = String(b.visibility || 'public');
  if (!['folder', 'tag', 'bookmark'].includes(type) || !id) return fail('参数错误');
  if (!['public', 'global_password', 'independent', 'admin_only'].includes(visibility)) return fail('无效权限');
  let hash = '';
  if (visibility === 'independent') {
    const p = String(b.password || '');
    if (!p) {
      const old = await one(ctx.db, 'SELECT password_hash FROM permissions WHERE target_type=? AND target_id=?', [type, id]);
      hash = old?.password_hash || '';
    } else hash = await hashPassword(p);
    if (!hash) return fail('请设置独立解锁密码');
  }
  await run(ctx.db,
    `INSERT INTO permissions (target_type,target_id,visibility,password_hash) VALUES (?,?,?,?)
     ON CONFLICT(target_type,target_id) DO UPDATE SET visibility=excluded.visibility, password_hash=excluded.password_hash`,
    [type, id, visibility, hash]
  );
  if (visibility === 'global_password' && b.password) {
    await run(ctx.db, `INSERT INTO settings (key,value) VALUES ('global_guest_password',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, [await hashPassword(b.password)]);
  }
  return json({ ok: true });
}

async function getWebdavConfig(ctx) {
  const row = await one(ctx.db, 'SELECT * FROM webdav_config WHERE id=1') || {};
  return {
    url: row.url || '', username: row.username || '', backup_path: row.backup_path || '',
    has_password: !!row.password_encrypted, updated_at: row.updated_at || ''
  };
}

async function handleWebdavGet(ctx) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  return json({ ok: true, config: await getWebdavConfig(ctx) });
}

async function handleWebdavSave(ctx, b) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const url = String(b.url || '').trim().slice(0, 1000);
  const username = String(b.username || '').slice(0, 300);
  const backupPath = String(b.backup_path || 'bookmarks').trim().replace(/^\/+|\/+$/g, '').slice(0, 300);
  let enc = null;
  if (b.password) enc = await encryptText(String(b.password), ctx.secret);
  if (enc !== null) {
    await run(ctx.db, 'UPDATE webdav_config SET url=?,username=?,password_encrypted=?,backup_path=?,updated_at=datetime(\'now\') WHERE id=1', [url, username, enc, backupPath]);
  } else {
    await run(ctx.db, 'UPDATE webdav_config SET url=?,username=?,backup_path=?,updated_at=datetime(\'now\') WHERE id=1', [url, username, backupPath]);
  }
  return json({ ok: true, config: await getWebdavConfig(ctx) });
}

async function davCredentials(ctx) {
  const row = await one(ctx.db, 'SELECT * FROM webdav_config WHERE id=1') || {};
  const password = await decryptText(row.password_encrypted || '', ctx.secret);
  return { url: (row.url || '').replace(/\/+$/, ''), username: row.username || '', password, path: (row.backup_path || 'bookmarks').replace(/^\/+|\/+$/g, '') };
}
function davHeaders(cfg, extra = {}) {
  const h = { 'Content-Type': 'application/json', ...extra };
  if (cfg.username) h['Authorization'] = 'Basic ' + b64std(cfg.username + ':' + cfg.password);
  return h;
}

async function handleWebdavTest(ctx) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const cfg = await davCredentials(ctx);
  if (!cfg.url) return fail('请先填写 WebDAV URL');
  const t0 = Date.now();
  try {
    const res = await fetch(cfg.url + '/', { method: 'PROPFIND', headers: davHeaders(cfg, { Depth: '0' }) });
    const ms = Date.now() - t0;
    if (!res.ok && res.status !== 207) return fail('连接失败：HTTP ' + res.status, 502, 'DAV_ERROR');
    return json({ ok: true, latency: ms, status: res.status });
  } catch (e) {
    return fail('连接失败：' + (e?.message || '网络错误'), 502, 'DAV_ERROR');
  }
}

async function buildSnapshot(ctx) {
  const d = await loadAll(ctx);
  return {
    format: 'bookmark-hub', version: 1, exported_at: new Date().toISOString(),
    folders: d.folders, tags: d.tags,
    bookmarks: d.bookmarks.map(b => ({ ...b, tag_ids: d.tagIds[b.id] || [] })),
    permissions: d.perms, settings: ctx.settings
  };
}

async function handleWebdavBackup(ctx) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const cfg = await davCredentials(ctx);
  if (!cfg.url) return fail('请先填写 WebDAV URL');
  const name = 'bookmarks-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
  const target = cfg.url + '/' + cfg.path + '/' + name;
  const snapshot = await buildSnapshot(ctx);
  try {
    const res = await fetch(target, { method: 'PUT', headers: davHeaders(cfg), body: JSON.stringify(snapshot) });
    if (!res.ok && res.status !== 201 && res.status !== 204) return fail('备份失败：HTTP ' + res.status, 502, 'DAV_ERROR');
    return json({ ok: true, filename: name, size: JSON.stringify(snapshot).length, target });
  } catch (e) {
    return fail('备份失败：' + (e?.message || '网络错误'), 502, 'DAV_ERROR');
  }
}

function parseDavList(xml, baseUrl) {
  const out = [];
  const re = /<(?:[a-zA-Z0-9]+:)?href>([^<]+)<\/(?:[a-zA-Z0-9]+:)?href>/g;
  let m;
  while ((m = re.exec(xml || ''))) {
    let href = m[1].replace(/&amp;/g, '&');
    try { href = decodeURIComponent(href); } catch { /* ignore */ }
    const name = href.split('/').filter(Boolean).pop() || '';
    if (name.toLowerCase().endsWith('.json')) out.push({ name, href, size: null });
  }
  return out;
}

async function handleWebdavList(ctx) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const cfg = await davCredentials(ctx);
  if (!cfg.url) return fail('请先填写 WebDAV URL');
  const dir = cfg.url + '/' + cfg.path + '/';
  try {
    const res = await fetch(dir, { method: 'PROPFIND', headers: davHeaders(cfg, { Depth: '1' }) });
    if (!res.ok && res.status !== 207) return fail('读取失败：HTTP ' + res.status, 502, 'DAV_ERROR');
    const files = parseDavList(await res.text(), dir).filter(f => f.name.startsWith('bookmarks-'));
    return json({ ok: true, files: files.sort((a, b) => b.name.localeCompare(a.name)).slice(0, 50) });
  } catch (e) {
    return fail('读取失败：' + (e?.message || '网络错误'), 502, 'DAV_ERROR');
  }
}

async function handleWebdavRestore(ctx, b) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const cfg = await davCredentials(ctx);
  if (!cfg.url) return fail('请先填写 WebDAV URL');
  const name = String(b.filename || '');
  if (!name || /[\\/]/.test(name)) return fail('文件名无效');
  const target = cfg.url + '/' + cfg.path + '/' + encodeURIComponent(name);
  try {
    const res = await fetch(target, { method: 'GET', headers: davHeaders(cfg) });
    if (!res.ok) return fail('下载失败：HTTP ' + res.status, 502, 'DAV_ERROR');
    const snap = await res.json();
    if (snap.format !== 'bookmark-hub' || !Array.isArray(snap.bookmarks)) return fail('快照格式不兼容');
    await applySnapshot(ctx.db, snap);
    return json({ ok: true, restored: snap.bookmarks.length });
  } catch (e) {
    return fail('恢复失败：' + (e?.message || '解析错误'), 502, 'DAV_ERROR');
  }
}

async function applySnapshot(db, snap) {
  const stmts = [
    db.prepare('DELETE FROM bookmark_tags'),
    db.prepare('DELETE FROM bookmarks'),
    db.prepare('DELETE FROM tags'),
    db.prepare('DELETE FROM folders'),
    db.prepare('DELETE FROM permissions')
  ];
  for (const f of snap.folders || []) {
    stmts.push(db.prepare('INSERT INTO folders (id,name,parent_id,icon,sort_order,created_at) VALUES (?,?,?,?,?,?)')
      .bind(Number(f.id), String(f.name || '未命名'), f.parent_id ? Number(f.parent_id) : null, String(f.icon || 'folder'), Number(f.sort_order || 0), f.created_at || new Date().toISOString()));
  }
  for (const t of snap.tags || []) {
    stmts.push(db.prepare('INSERT OR IGNORE INTO tags (id,name,color,created_at) VALUES (?,?,?,?)')
      .bind(Number(t.id), String(t.name || '标签'), String(t.color || '#3B49DF'), t.created_at || new Date().toISOString()));
  }
  for (const b of snap.bookmarks || []) {
    stmts.push(db.prepare(`INSERT INTO bookmarks (id,title,url,description,favicon,folder_id,starred,pinned,archived,trashed,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).bind(
      Number(b.id), String(b.title || ''), String(b.url || ''), String(b.description || ''), String(b.favicon || ''),
      b.folder_id ? Number(b.folder_id) : null, b.starred ? 1 : 0, b.pinned ? 1 : 0, b.archived ? 1 : 0, b.trashed ? 1 : 0,
      b.created_at || new Date().toISOString(), b.updated_at || new Date().toISOString()
    ));
    for (const tid of (b.tag_ids || [])) {
      stmts.push(db.prepare('INSERT OR IGNORE INTO bookmark_tags (bookmark_id,tag_id) VALUES (?,?)').bind(Number(b.id), Number(tid)));
    }
  }
  for (const p of snap.permissions || []) {
    stmts.push(db.prepare('INSERT OR IGNORE INTO permissions (target_type,target_id,visibility,password_hash) VALUES (?,?,?,?)')
      .bind(String(p.target_type), Number(p.target_id), String(p.visibility || 'public'), String(p.password_hash || '')));
  }
  await db.batch(stmts);
}

async function handleBulk(ctx, b) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const ids = Array.isArray(b.ids) ? b.ids.map(Number).filter(Boolean) : [];
  if (!ids.length) return fail('未选择书签');
  const action = String(b.action || '');
  const marks = ids.map(() => '?').join(',');
  if (action === 'delete') await run(ctx.db, `UPDATE bookmarks SET trashed=1, updated_at=datetime('now') WHERE id IN (${marks})`, ids);
  else if (action === 'archive') await run(ctx.db, `UPDATE bookmarks SET archived=1, updated_at=datetime('now') WHERE id IN (${marks})`, ids);
  else if (action === 'move') await run(ctx.db, `UPDATE bookmarks SET folder_id=?, updated_at=datetime('now') WHERE id IN (${marks})`, [b.folder_id ? Number(b.folder_id) : null, ...ids]);
  else if (action === 'permission') {
    const v = String(b.visibility || 'public');
    const stmts = ids.map(id => ctx.db.prepare(
      `INSERT INTO permissions (target_type,target_id,visibility,password_hash) VALUES ('bookmark',?,?,?)
       ON CONFLICT(target_type,target_id) DO UPDATE SET visibility=excluded.visibility`
    ).bind(id, v, ''));
    await ctx.db.batch(stmts);
  } else return fail('无效的批量操作');
  return json({ ok: true, affected: ids.length });
}

function parseNetscapeHtml(html, targetFolder) {
  const out = [];
  const re = /<A\s[^>]*HREF="([^"]+)"[^>]*>([\s\S]*?)<\/A>/gi;
  let m;
  while ((m = re.exec(html || ''))) {
    let title = m[2].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
    if (!title) title = m[1];
    out.push({ title: title.slice(0, 300), url: m[1], folder_id: targetFolder || null });
  }
  return out;
}

async function handleImport(ctx, b) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const content = String(b.content || '');
  const format = String(b.format || 'html');
  const targetFolder = b.folder_id ? Number(b.folder_id) : null;
  let items = [];
  if (format === 'html') items = parseNetscapeHtml(content, targetFolder);
  else {
    let parsed;
    try { parsed = JSON.parse(content); } catch { return fail('JSON 解析失败'); }
    if (Array.isArray(parsed)) items = parsed;
    else if (Array.isArray(parsed.bookmarks)) items = parsed.bookmarks;
    else if (Array.isArray(parsed.roots)) {
      const walk = nodes => {
        for (const n of nodes || []) {
          if (n.type === 'url') items.push({ title: n.name, url: n.url, folder_id: targetFolder });
          if (n.children) walk(n.children);
        }
      };
      walk(parsed.roots);
    } else return fail('无法识别的 JSON 结构');
  }
  items = items.filter(i => i && i.url && /^https?:\/\//i.test(String(i.url))).slice(0, 2000);
  if (!items.length) return fail('未解析到有效书签');
  const stmts = items.map(i => ctx.db.prepare(
    `INSERT INTO bookmarks (title,url,description,favicon,folder_id,created_at,updated_at) VALUES (?,?,?,?,?,datetime('now'),datetime('now'))`
  ).bind(String(i.title || i.url).slice(0, 300), String(i.url).slice(0, 2000), String(i.description || '').slice(0, 1000), String(i.favicon || '').slice(0, 500), targetFolder));
  await ctx.db.batch(stmts);
  return json({ ok: true, imported: items.length });
}

async function handleExport(ctx) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const snap = await buildSnapshot(ctx);
  return new Response(JSON.stringify(snap, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="bookmarks-export.json"'
    }
  });
}

// ---------- 路由分发 ----------
const routes = [
  ['POST', '/auth/login', handleLogin, false],
  ['POST', '/auth/logout', handleLogout, false],
  ['GET', '/auth/me', handleMe, false],
  ['POST', '/auth/unlock', handleUnlock, false],
  ['GET', '/bootstrap', handleBootstrap, false],
  ['GET', '/admin/all', handleAdminAll, false],
  ['POST', '/admin/mutate', handleMutate, false],
  ['POST', '/admin/settings', handleSettings, false],
  ['POST', '/admin/permission', handlePermission, false],
  ['GET', '/admin/webdav', handleWebdavGet, false],
  ['POST', '/admin/webdav', handleWebdavSave, false],
  ['POST', '/admin/webdav/test', handleWebdavTest, false],
  ['POST', '/admin/webdav/backup', handleWebdavBackup, false],
  ['GET', '/admin/webdav/list', handleWebdavList, false],
  ['POST', '/admin/webdav/restore', handleWebdavRestore, false],
  ['POST', '/admin/bulk', handleBulk, false],
  ['POST', '/admin/import', handleImport, false],
  ['GET', '/admin/export', handleExport, false]
];

export async function onRequest(context) {
  try {
    const { request, env } = context;
    if (!env.DB) return fail('D1 数据库未绑定（变量名 DB）', 500, 'NO_DB');
    const url = new URL(request.url);
    let path = url.pathname.replace(/^\/api/, '');
    if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
    const method = request.method.toUpperCase();
    const route = routes.find(r => r[0] === method && r[1] === path);
    if (!route) return fail('接口不存在：' + method + ' ' + path, 404, 'NOT_FOUND');
    const ctx = await buildContext(env, request);
    const payload = method === 'POST' ? await body(request) : {};
    const res = await route[2](ctx, payload);
    return res;
  } catch (e) {
    return fail('服务端错误：' + (e?.message || '未知错误'), 500, 'INTERNAL');
  }
}
