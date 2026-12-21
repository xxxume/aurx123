// ============================================================
// Bookmark Hub · Cloudflare Pages Functions (single catch-all)
// 运行环境：Web Standards API，零外部依赖
// 存储：WebDAV 上的单个 JSON 文件（无 D1 / 无 KV 绑定）
// 环境变量：WEBDAV_URL、WEBDAV_USER、WEBDAV_PASS、ADMIN_PASSWORD、JWT_SECRET
// ============================================================

const TE = new TextEncoder();
const TD = new TextDecoder();
const DEFAULT_DATA_FILE = 'bookmark-hub-data.json';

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
// 统一 URL 规范化：拦截 javascript:/data: 等危险协议，为无协议链接补全 https://。
// 与前端 safeUrl 保持一致，避免历史数据点击跳回本站。
function normalizeUrl(raw) {
  let s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  if (/^(javascript|data|vbscript|file|blob):/i.test(s)) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (/^\/\//.test(s)) return 'https:' + s;
  return 'https://' + s.replace(/^\/+/, '');
}
function clampInt(v, min, max, fallback) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}
function agoToISO(s) {
  const m = /^-?(\d+)\s+(hour|day|week|month)s?$/i.exec(String(s || ''));
  if (!m) return new Date().toISOString();
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  const mult = unit === 'hour' ? 3600e3 : unit === 'day' ? 86400e3 : unit === 'week' ? 7 * 86400e3 : 30 * 86400e3;
  return new Date(Date.now() - n * mult).toISOString();
}

// ---------- 密码学：JWT / PBKDF2 ----------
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
async function verifyJWT(token, secret, expectedScope) {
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
    if (payload.iat && payload.iat > Math.floor(Date.now() / 1000) + 60) return null;
    // 防跨角色提权：token 必须带正确的 scope。旧 token 无 scope 一律拒绝，
    // 避免解锁 token 被当作管理员 token 使用（两者曾共用同一 secret）。
    if (expectedScope && payload.scope !== expectedScope) return null;
    return payload;
  } catch { return null; }
}
// Cloudflare Workers 的 Web Crypto 对 PBKDF2 迭代次数上限为 100000。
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
    const safeIterations = Math.min(iterations, 100000);
    const key = await crypto.subtle.importKey('raw', TE.encode(String(password)), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: unb64url(s), iterations: safeIterations, hash: 'SHA-256' }, key, 256
    );
    return constantEqual(b64url(bits), h);
  } catch { return false; }
}
function cookie(name, value, maxAge, secure, session) {
  // session=true 时不写 Max-Age，浏览器会话结束（关闭浏览器）即失效；
  // 删除 Cookie 时仍传 session=false + maxAge=0，以便写入 Max-Age=0 清除。
  const age = session ? '' : `; Max-Age=${maxAge}`;
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax${age}` + (secure ? '; Secure' : '');
}

// ---------- WebDAV 存储层 ----------
function davConfig(env) {
  let url = String(env.WEBDAV_URL || '').trim().replace(/\/+$/, '');
  const isFile = /\.json($|\?)/i.test(url);
  const file = isFile
    ? decodeURIComponent(url.split('/').pop().split('?')[0])
    : String(env.WEBDAV_DATA_FILE || DEFAULT_DATA_FILE).replace(/^\/+/, '');
  const target = isFile ? url : (url + '/' + file);
  const base = isFile ? url.substring(0, url.lastIndexOf('/')) : url;
  return {
    url, base, target, file,
    username: String(env.WEBDAV_USER || ''),
    password: String(env.WEBDAV_PASS || '')
  };
}
function davHeaders(cfg, extra = {}) {
  const h = { 'Cache-Control': 'no-cache', ...extra };
  if (cfg.username) h['Authorization'] = 'Basic ' + b64std(cfg.username + ':' + cfg.password);
  return h;
}

// 数据源不可用时给前端一条「可操作、不含地址/凭据」的提示，而不是笼统的「服务端错误」。
class DavError extends Error {
  constructor(publicMessage, code) {
    super(publicMessage);
    this.publicMessage = publicMessage;
    this.code = code || 'DAV_UNAVAILABLE';
    this.isDavError = true;
  }
}
function davTimeoutMs(env) {
  const n = Number(env && env.WEBDAV_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? Math.min(30000, Math.max(2000, Math.floor(n))) : 8000;
}
// 统一带超时的 WebDAV 请求。Workers 的出站 fetch 若源站挂起，默认会拖很久；
// 显式 AbortController 让「连接性差」变成一次快速、可提示、可重试的失败。
async function davFetch(cfg, target, options, env) {
  const ms = davTimeoutMs(env);
  const ac = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; try { ac.abort(); } catch { /* noop */ } }, ms);
  try {
    return await fetch(target, { ...options, headers: davHeaders(cfg, options.headers || {}), signal: ac.signal });
  } catch (e) {
    if (timedOut || e?.name === 'AbortError') {
      throw new DavError('数据源连接超时（' + (ms / 1000) + 's），请检查 WebDAV 服务或网络后重试', 'DAV_TIMEOUT');
    }
    throw new DavError('数据源连接失败，请检查 WebDAV 服务或网络后重试', 'DAV_UNREACHABLE');
  } finally {
    clearTimeout(timer);
  }
}
async function davGet(cfg, env) {
  const res = await davFetch(cfg, cfg.target, { method: 'GET', cache: 'no-store' }, env);
  if (res.status === 404) return null;
  if (!res.ok) throw new DavError('数据源读取失败（HTTP ' + res.status + '），请检查 WebDAV 服务状态后重试', 'DAV_HTTP_ERROR');
  const txt = await res.text();
  if (!txt.trim()) return null;
  try { return JSON.parse(txt); } catch { return null; }
}
async function davPut(cfg, data, env) {
  const body = JSON.stringify(data);
  const options = { method: 'PUT', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body };
  let res;
  try {
    res = await davFetch(cfg, cfg.target, options, env);
  } catch (e) {
    // PUT 是幂等的全量覆盖：网络层失败（超时/断连）重试一次，弱网下能救回大部分保存。
    // HTTP 层错误（4xx/5xx）不重试，避免掩盖权限或配额问题。
    if (e?.isDavError) res = await davFetch(cfg, cfg.target, options, env);
    else throw e;
  }
  if (!res.ok && res.status !== 200 && res.status !== 201 && res.status !== 204) {
    throw new DavError('数据源写入失败（HTTP ' + res.status + '），保存未生效，请检查 WebDAV 服务状态后重试', 'DAV_HTTP_ERROR');
  }
  return true;
}

// ---------- 默认数据（首次初始化） ----------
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
  [5, 'Cloudflare Developers', 'https://developers.cloudflare.com/', 'Pages / Workers 官方文档', 'https://developers.cloudflare.com/favicon.ico', 2, 1, 0, '-4 days', [2, 3]],
  [6, 'GitHub', 'https://github.com/', '代码托管与协作平台', 'https://github.com/favicon.ico', 2, 0, 0, '-6 days', [2]],
  [7, 'Notion 模板库', 'https://www.notion.so/templates', '个人与团队效率模板', 'https://www.notion.so/favicon.ico', 5, 0, 0, '-8 days', [3]],
  [8, '《深度工作》读书笔记', 'https://www.calnewport.com/books/deep-work/', '关于专注力与知识工作的经典', 'https://www.calnewport.com/favicon.ico', 4, 1, 0, '-9 days', [4, 3]],
  [9, 'Awesome Design Resources', 'https://github.com/bradtraversy/design-resources-for-developers', '开发者可用的设计资源合集', 'https://github.com/favicon.ico', 1, 0, 0, '-14 days', [1, 5]],
  [10, 'Linear — 高效项目管理', 'https://linear.app/', '现代软件团队的协作工具', 'https://linear.app/favicon.ico', 2, 1, 0, '-28 days', [3]]
];

async function defaultData() {
  const now = new Date().toISOString();
  const folders = SEED_FOLDERS.map(f => ({
    id: f[0], name: f[1], parent_id: f[2], icon: f[3], sort_order: f[4], created_at: now
  }));
  const tags = SEED_TAGS.map(t => ({ id: t[0], name: t[1], color: t[2], created_at: now }));
  const bookmarks = SEED_BOOKMARKS.map(b => {
    const t = agoToISO(b[8]);
    return {
      id: b[0], title: b[1], url: b[2], description: b[3], favicon: b[4],
      folder_id: b[5], starred: b[6], pinned: b[7], archived: 0, trashed: 0,
      created_at: t, updated_at: t, tag_ids: b[9]
    };
  });
  const permissions = [
    { target_type: 'folder', target_id: 4, visibility: 'independent', password_hash: await hashPassword('demo1234') },
    { target_type: 'folder', target_id: 5, visibility: 'admin_only', password_hash: '' }
  ];
  return {
    format: 'bookmark-hub', version: 2, updated_at: now,
    seq: { folder: 6, tag: 6, bookmark: 11 },
    folders, tags, bookmarks, permissions,
    settings: {
      site_name: '我的书签库', owner_name: '站长', owner_avatar: '',
      access_mode: 'hybrid', global_guest_password: '',
      favicon_mode: 'large'
    }
  };
}

function normalizeData(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.bookmarks)) return null;
  data.folders = Array.isArray(data.folders) ? data.folders : [];
  data.tags = Array.isArray(data.tags) ? data.tags : [];
  data.permissions = Array.isArray(data.permissions) ? data.permissions : [];
  data.settings = data.settings && typeof data.settings === 'object' ? data.settings : {};
  if (!['large', 'small', 'none'].includes(data.settings.favicon_mode)) data.settings.favicon_mode = 'large';
  // 文件夹 / 标签的手动排序序号（旧数据缺失时按 0 处理，稳定排序保持原有顺序）
  for (const f of data.folders) f.sort_order = Number.isFinite(Number(f.sort_order)) ? Number(f.sort_order) : 0;
  for (const t of data.tags) t.sort_order = Number.isFinite(Number(t.sort_order)) ? Number(t.sort_order) : 0;
  for (const b of data.bookmarks) {
    b.tag_ids = Array.isArray(b.tag_ids) ? b.tag_ids.map(Number) : [];
    b.starred = b.starred ? 1 : 0;
    b.pinned = b.pinned ? 1 : 0;
    b.archived = b.archived ? 1 : 0;
    b.trashed = b.trashed ? 1 : 0;
    // 脚本收藏字段：kind=link|script；script 用 code 存脚本文本，不执行只复制（向后兼容旧数据）
    b.kind = b.kind === 'script' ? 'script' : 'link';
    b.code = typeof b.code === 'string' ? b.code : '';
    b.lang = typeof b.lang === 'string' && b.lang ? b.lang.slice(0, 30) : 'bash';
    // 稍后读 / 自定义排序字段（向后兼容旧数据，缺失即补默认值）
    b.read_later = b.read_later ? 1 : 0;
    b.sort_order = Number.isFinite(Number(b.sort_order)) ? Number(b.sort_order) : 0;
  }
  if (!data.seq || typeof data.seq !== 'object') {
    const max = (arr) => arr.reduce((m, x) => Math.max(m, Number(x.id) || 0), 0);
    data.seq = {
      folder: max(data.folders) + 1,
      tag: max(data.tags) + 1,
      bookmark: max(data.bookmarks) + 1
    };
  }
  return data;
}

// isolate 内内存缓存：避免每次请求都往返 WebDAV（写操作 write-through 更新）。
// Cloudflare Workers 同一 isolate 会复用模块作用域，缓存可显著提速；isolate 回收后自动失效并重新读取。
const _cache = new Map(); // key: WEBDAV_URL|target -> { data, at }
const CACHE_TTL = 60 * 1000;
const REFRESH_MIN_GAP = 10 * 1000; // 后台刷新最小间隔，避免数据源故障时反复打请求
const _refreshing = new Set();
let _refreshFailed = false;
let _lastRefreshAt = 0;
function cacheKey(env) {
  const cfg = davConfig(env);
  return cfg.url + '|' + cfg.target;
}
async function readFresh(cfg, env) {
  let data = normalizeData(await davGet(cfg, env));
  if (!data) {
    // 首次初始化同样要经过 normalizeData，补齐 tags/folders 的 sort_order 等新字段，
    // 否则新装的库与已有库的字段结构不一致。
    data = normalizeData(await defaultData());
    await davPut(cfg, data, env);
  }
  return data;
}
// stale-while-revalidate：缓存过期后不再让用户干等 WebDAV 往返，
// 先返回旧快照渲染，再由后台刷新；写操作始终强制 fresh，不经过此路径。
function triggerRefresh(env, key, cfg, waitUntil) {
  if (_refreshing.has(key)) return;
  if (Date.now() - _lastRefreshAt < REFRESH_MIN_GAP) return;
  _lastRefreshAt = Date.now();
  _refreshing.add(key);
  const p = (async () => {
    const data = normalizeData(await davGet(cfg, env));
    if (data) {
      _cache.set(key, { data, at: Date.now() });
      _refreshFailed = false;
    } else {
      // 数据文件被删时不要自动重建，避免覆盖他人的删除操作
      _refreshFailed = true;
    }
  })().catch((e) => {
    _refreshFailed = true;
    try { console.error('[bookmark-hub] 后台刷新失败:', e?.publicMessage || e?.message || e); } catch { /* noop */ }
  }).finally(() => _refreshing.delete(key));
  if (typeof waitUntil === 'function') { try { waitUntil(p); } catch { /* noop */ } }
}
// 返回 { data, stale }：stale 表示正在展示旧快照且数据源刷新失败，供前端提示。
async function loadData(env, fresh, waitUntil) {
  const cfg = davConfig(env);
  const key = cacheKey(env);
  const hit = _cache.get(key);
  if (!fresh) {
    if (hit && (Date.now() - hit.at) < CACHE_TTL) return { data: hit.data, stale: false };
    if (hit) {
      triggerRefresh(env, key, cfg, waitUntil);
      return { data: hit.data, stale: _refreshFailed };
    }
  }
  const data = await readFresh(cfg, env);
  _cache.set(key, { data, at: Date.now() });
  return { data, stale: false };
}
async function saveData(ctx) {
  ctx.data.updated_at = new Date().toISOString();
  await davPut(ctx.cfg, ctx.data, ctx.env);
  _cache.set(cacheKey(ctx.env), { data: ctx.data, at: Date.now() });
}
function nextId(ctx, kind) {
  const seq = ctx.data.seq || (ctx.data.seq = { folder: 1, tag: 1, bookmark: 1 });
  seq[kind] = (Number(seq[kind]) || 1) + 1;
  return seq[kind] - 1;
}

// ---------- 上下文与权限 ----------
async function buildContext(env, request, fresh, waitUntil) {
  const cookies = parseCookies(request);
  const secret = env.JWT_SECRET || '';
  // 未配置 JWT_SECRET 时不使用任何可猜测的默认值：直接视为鉴权不可用，
  // 任何 token 都无法签发/校验，避免出现公开的"万能密钥"被伪造管理员。
  const adminPayload = secret ? await verifyJWT(cookies.bm_admin, secret, 'admin') : null;
  const unlockPayload = secret ? await verifyJWT(cookies.bm_unlock, secret, 'unlock') : null;
  const { data, stale } = await loadData(env, fresh, waitUntil);
  const ctx = {
    env, request, secret, cookies, cfg: davConfig(env), data, stale,
    admin: !!adminPayload,
    unlocks: new Set(Array.isArray(unlockPayload?.u) ? unlockPayload.u : []),
    secure: String(new URL(request.url).protocol).startsWith('https')
  };
  ctx.settings = data.settings;
  ctx.mode = ['public', 'hybrid', 'private'].includes(data.settings.access_mode) ? data.settings.access_mode : 'hybrid';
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
  // 解锁票据按「目标自身」签发，'global' 仅是显式全站解锁的通用票据。
  // 这样解锁一个文件夹不会连带解锁其他使用同一全局密码的文件夹。
  const targetKey = (perm.target_type || '') + ':' + perm.target_id;
  if (v === 'global_password') return ctx.unlocks.has('global') || ctx.unlocks.has(targetKey);
  if (v === 'independent') return ctx.unlocks.has(targetKey);
  return false;
}
function isLocked(perm, ctx) {
  if (ctx.admin) return false;
  if (ctx.mode === 'public') return false;
  if (ctx.mode === 'private') return true;
  const v = perm?.visibility || 'public';
  if (v === 'public') return false;
  const targetKey = (perm.target_type || '') + ':' + perm.target_id;
  if (v === 'global_password') return !(ctx.unlocks.has('global') || ctx.unlocks.has(targetKey));
  if (v === 'independent') return !ctx.unlocks.has(targetKey);
  return v === 'admin_only';
}
function findPerm(ctx, type, id) {
  return ctx.data.permissions.find(p => p.target_type === type && Number(p.target_id) === Number(id)) || null;
}
function setPerm(ctx, type, id, visibility, passwordHash) {
  const p = findPerm(ctx, type, id);
  if (p) {
    p.visibility = visibility;
    p.password_hash = passwordHash || '';
  } else {
    ctx.data.permissions.push({ target_type: type, target_id: Number(id), visibility, password_hash: passwordHash || '' });
  }
}

function loadAll(ctx) {
  const d = ctx.data;
  const tagIds = {};
  for (const b of d.bookmarks) tagIds[b.id] = (b.tag_ids || []).slice();
  return {
    folders: d.folders.slice(),
    tags: d.tags.slice(),
    bookmarks: d.bookmarks.slice(),
    perms: d.permissions.slice(),
    tagIds
  };
}

// ---------- 路由处理 ----------
async function handleLogin(ctx, b) {
  // 未配置密钥或密码时拒绝登录：空密码不再等价于"任意密码都可登录"。
  if (!ctx.env.JWT_SECRET || !ctx.env.ADMIN_PASSWORD) {
    return fail('管理员凭据未配置：请在 Cloudflare 后台设置 ADMIN_PASSWORD 与 JWT_SECRET', 500, 'NOT_CONFIGURED');
  }
  if (!constantEqual(b.password, ctx.env.ADMIN_PASSWORD)) {
    return fail('密码错误', 401, 'BAD_PASSWORD');
  }
  const token = await signJWT({ role: 'admin', scope: 'admin' }, ctx.secret, 7 * 24 * 3600);
  return json({ ok: true, expiresIn: 7 * 24 * 3600 }, 200, {
    'Set-Cookie': cookie('bm_admin', token, 7 * 24 * 3600, ctx.secure)
  });
}

async function handleLogout(ctx) {
  const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8' });
  // Set-Cookie 不允许合并成单个逗号分隔的 header，必须逐条 append，
  // 否则 bm_unlock 可能不被清除：退出登录后仍残留访客解锁态，等于没重新验证。
  headers.append('Set-Cookie', cookie('bm_admin', '', 0, ctx.secure));
  headers.append('Set-Cookie', cookie('bm_unlock', '', 0, ctx.secure));
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
}

// 仅清除访客解锁态，保留管理员登录。用于前端检测到「新标签页继承了会话 Cookie」时主动失效。
async function handleRevokeUnlock(ctx) {
  return json({ ok: true }, 200, {
    'Set-Cookie': cookie('bm_unlock', '', 0, ctx.secure)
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
        avatar: ctx.settings.owner_avatar || '',
        favicon_mode: ctx.settings.favicon_mode || 'large'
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
    // 沿文件夹 parent 链向上查找最近一条「可解锁」权限，仅用于校验密码。
    // 解锁票据始终按「目标自身」签发，避免解锁一个文件夹连带解锁整条父链或其他文件夹。
    let p = findPerm(ctx, type, id);
    let cursor = id;
    let guard = 0;
    // 仅当目标自身「没有」权限记录时才向上继承祖先密码；若自身已明确设置
    // （如 admin_only），则不可被祖先密码绕过。
    while (!p && type === 'folder' && guard++ < 100) {
      const folder = ctx.data.folders.find(f => f.id === Number(cursor));
      if (!folder || !folder.parent_id) break;
      cursor = Number(folder.parent_id);
      p = findPerm(ctx, 'folder', cursor);
    }
    if (p && (p.visibility === 'independent' || p.visibility === 'global_password')) {
      if (p.visibility === 'global_password') {
        valid = await verifyPassword(b.password, ctx.settings.global_guest_password || '');
      } else {
        valid = await verifyPassword(b.password, p.password_hash);
      }
    }
    key = type + ':' + id;
  }
  if (!valid) return fail('解锁密码错误', 401, 'BAD_PASSWORD');
  const unlocks = new Set(ctx.unlocks);
  unlocks.add(key);
  // 解锁态按"会话级"策略：签发会话 Cookie（无 Max-Age），关闭浏览器即失效需重新验证。
  // JWT 本身仍保留 7 天有效期作为安全上限（防止签名被长期重放），但浏览器关闭后 Cookie 已丢失。
  const token = await signJWT({ u: [...unlocks], scope: 'unlock' }, ctx.secret, 7 * 24 * 3600);
  return json({ ok: true, unlocks: [...unlocks] }, 200, {
    'Set-Cookie': cookie('bm_unlock', token, 0, ctx.secure, true)
  });
}

async function handleBootstrap(ctx) {
  const { folders, tags, bookmarks, perms, tagIds } = loadAll(ctx);
  const flags = {};
  for (const p of perms) {
    if (isLocked(p, ctx)) flags[p.target_type + ':' + p.target_id] = true;
  }
  // 纯私人模式：未登录访客看不到任何内容，全部标记锁定
  const privateGuest = ctx.mode === 'private' && !ctx.admin;
  if (privateGuest) {
    for (const f of folders) flags['folder:' + f.id] = true;
    for (const t of tags) flags['tag:' + t.id] = true;
  }
  // 关键：文件夹权限向下继承。父文件夹被锁定（独立密码/全局密码/仅管理员/私人模式）时，
  // 其所有子孙文件夹必须同样视为锁定，否则子文件夹里的书签会绕过隔离泄露给访客。
  // 采用多轮传播直至稳定，兼容任意深度的层级；同时避免 folder.parent_id 形成的环导致死循环。
  const folderById = new Map(folders.map(f => [f.id, f]));
  let changed = true;
  let guard = 0;
  while (changed && guard++ < folders.length + 1) {
    changed = false;
    for (const f of folders) {
      if (flags['folder:' + f.id]) continue;
      // 该文件夹被显式解锁时，不再从父文件夹继承锁定标记；
      // 解锁范围严格限定为该文件夹及其子树，不影响父链上的兄弟文件夹。
      if (ctx.unlocks.has('folder:' + f.id)) continue;
      const parent = f.parent_id ? folderById.get(Number(f.parent_id)) : null;
      if (parent && flags['folder:' + parent.id]) {
        flags['folder:' + f.id] = true;
        changed = true;
      }
    }
  }
  const foldersOut = folders.map(f => ({ ...f, locked: !!flags['folder:' + f.id] }));
  const tagsOut = tags.map(t => ({ ...t, locked: !!flags['tag:' + t.id] }));
  const visibleBookmarks = privateGuest ? [] : bookmarks.filter(b => {
    if (b.archived || b.trashed) return false;
    if (b.folder_id && flags['folder:' + b.folder_id]) return false;
    if (flags['bookmark:' + b.id]) return false;
    // 标签权限同样构成内容隔离边界：被锁定标签（独立密码 / 全局密码 / 仅管理员）
    // 下的书签不得下发，否则访客仅看不到标签名，却仍能在「全部书签」里读到内容。
    if ((tagIds[b.id] || []).some(t => flags['tag:' + t])) return false;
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
        access_mode: ctx.mode,
        favicon_mode: ctx.settings.favicon_mode || 'large'
      },
      me: { admin: ctx.admin, unlocks: [...ctx.unlocks] },
      storage: 'webdav',
      // 数据源刷新失败、正在展示缓存快照时告知前端，避免用户以为数据是最新且可安全保存
      stale: !!ctx.stale
    }
  });
}

function requireAdmin(ctx) {
  return ctx.admin ? null : fail('需要管理员权限', 401, 'AUTH_REQUIRED');
}

async function handleAdminAll(ctx) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const d = loadAll(ctx);
  return json({
    ok: true,
    data: {
      folders: d.folders, tags: d.tags,
      bookmarks: d.bookmarks.map(b => ({ ...b, domain: domainOf(b.url), tag_ids: d.tagIds[b.id] || [] })),
      // 脱敏：前端权限矩阵只需 visibility，绝不把 password_hash 下发到浏览器
      permissions: d.perms.map(p => ({ target_type: p.target_type, target_id: p.target_id, visibility: p.visibility })),
      settings: { ...ctx.settings, access_mode: ctx.mode },
      me: { admin: true },
      stale: !!ctx.stale
    }
  });
}

async function handleMutate(ctx, b) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const { op, kind, data = {} } = b;
  const d = ctx.data;
  if (!['create', 'update', 'delete'].includes(op) || !['bookmark', 'folder', 'tag'].includes(kind)) {
    return fail('无效的操作参数');
  }
  const id = Number(data.id || 0);

  if (op === 'delete') {
    if (!id) return fail('缺少 id');
    if (kind === 'bookmark') {
      d.bookmarks = d.bookmarks.filter(x => x.id !== id);
      d.permissions = d.permissions.filter(p => !(p.target_type === 'bookmark' && p.target_id === id));
    } else if (kind === 'tag') {
      d.tags = d.tags.filter(x => x.id !== id);
      for (const bk of d.bookmarks) bk.tag_ids = (bk.tag_ids || []).filter(t => t !== id);
      d.permissions = d.permissions.filter(p => !(p.target_type === 'tag' && p.target_id === id));
    } else {
      // 递归找出所有后代文件夹
      const removeIds = new Set([id]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const f of d.folders) {
          if (f.parent_id && removeIds.has(Number(f.parent_id)) && !removeIds.has(Number(f.id))) {
            removeIds.add(Number(f.id)); changed = true;
          }
        }
      }
      d.folders = d.folders.filter(f => !removeIds.has(Number(f.id)));
      // 删除文件夹时，把其中的书签转移到 move_to 指定文件夹；未指定或目标在被删集合内则落到未分类。
      const moveTo = data.move_to ? Number(data.move_to) : null;
      const safeMoveTo = moveTo && !removeIds.has(moveTo) && d.folders.some(f => f.id === moveTo) ? moveTo : null;
      for (const bk of d.bookmarks) {
        if (bk.folder_id && removeIds.has(Number(bk.folder_id))) bk.folder_id = safeMoveTo;
      }
      d.permissions = d.permissions.filter(p => !(p.target_type === 'folder' && removeIds.has(Number(p.target_id))));
    }
    await saveData(ctx);
    return json({ ok: true });
  }

  let targetId = id;
  if (kind === 'bookmark') {
    // 仅更新请求中实际出现的字段（支持 toggle 类局部更新，无需回传全量对象）。
    const has = k => Object.prototype.hasOwnProperty.call(data, k);
    const fields = {};
    if (has('title')) fields.title = String(data.title || '').slice(0, 300);
    // 脚本收藏：kind=script 时 url 可留空，用 code 存脚本文本；link 类型才强制规范化 URL。
    if (has('kind')) fields.kind = data.kind === 'script' ? 'script' : 'link';
    if (has('url')) {
      // 统一规范化：无协议自动补 https://，危险协议拒绝；与前端 safeUrl 保持一致。
      const normalizedUrl = normalizeUrl(data.url).slice(0, 2000);
      if (!normalizedUrl) return fail('链接无效或协议不被允许');
      fields.url = normalizedUrl;
    }
    if (has('code')) fields.code = String(data.code || '').slice(0, 20000);
    if (has('lang')) fields.lang = String(data.lang || 'bash').slice(0, 30) || 'bash';
    if (has('description')) fields.description = String(data.description || '').slice(0, 1000);
    if (has('favicon')) fields.favicon = String(data.favicon || '').slice(0, 500);
    if (has('folder_id')) fields.folder_id = data.folder_id ? Number(data.folder_id) : null;
    for (const flag of ['starred', 'pinned', 'archived', 'trashed', 'read_later']) {
      if (has(flag)) fields[flag] = data[flag] ? 1 : 0;
    }
    if (has('sort_order')) fields.sort_order = clampInt(data.sort_order, 0, 999999, 0);
    const wanted = has('tag_ids') && Array.isArray(data.tag_ids) ? data.tag_ids.map(Number).filter(Boolean) : null;
    if (targetId) {
      const bk = d.bookmarks.find(x => x.id === targetId);
      if (!bk) return fail('书签不存在');
      Object.assign(bk, fields);
      if (wanted) bk.tag_ids = wanted;
      bk.updated_at = new Date().toISOString();
    } else {
      // 脚本必须有 code；普通书签必须有合法 url。
      const isScript = fields.kind === 'script';
      if (!fields.title) return fail('标题不能为空');
      if (isScript && !fields.code) return fail('脚本内容不能为空');
      if (!isScript && !fields.url) return fail('链接不能为空');
      targetId = nextId(ctx, 'bookmark');
      const now = new Date().toISOString();
      d.bookmarks.push({
        id: targetId, title: fields.title, url: fields.url || '',
        kind: fields.kind || 'link', code: fields.code || '', lang: fields.lang || 'bash',
        description: '', favicon: '', folder_id: null,
        starred: 0, pinned: 0, archived: 0, trashed: 0, read_later: 0, sort_order: 0,
        ...fields, tag_ids: wanted || [], created_at: now, updated_at: now
      });
    }
  } else if (kind === 'folder') {
    const name = String(data.name || '').slice(0, 120);
    if (!name) return fail('文件夹名不能为空');
    let parent = data.parent_id ? Number(data.parent_id) : null;
    if (parent === targetId) parent = null;
    const icon = String(data.icon || 'folder').slice(0, 60);
    const hasSort = Object.prototype.hasOwnProperty.call(data, 'sort_order');
    const nextSort = () => d.folders.reduce((m, f) => Math.max(m, Number(f.sort_order) || 0), 0) + 1;
    if (targetId) {
      const f = d.folders.find(x => x.id === targetId);
      if (!f) return fail('文件夹不存在');
      Object.assign(f, { name, parent_id: parent, icon });
      if (hasSort) f.sort_order = clampInt(data.sort_order, 0, 9999, 0);
    } else {
      targetId = nextId(ctx, 'folder');
      d.folders.push({ id: targetId, name, parent_id: parent, icon, sort_order: hasSort ? clampInt(data.sort_order, 0, 9999, 0) : nextSort(), created_at: new Date().toISOString() });
    }
  } else {
    const name = String(data.name || '').replace(/^#/, '').slice(0, 60);
    if (!name) return fail('标签名不能为空');
    // 颜色只允许 #RRGGBB(或缩写/带 alpha) 形式，避免被塞进 :style 的任意内容
    const rawColor = String(data.color || '#3B49DF');
    const color = /^#[0-9a-fA-F]{3,8}$/.test(rawColor) ? rawColor : '#3B49DF';
    const hasSort = Object.prototype.hasOwnProperty.call(data, 'sort_order');
    const nextSort = () => d.tags.reduce((m, t) => Math.max(m, Number(t.sort_order) || 0), 0) + 1;
    if (targetId) {
      const t = d.tags.find(x => x.id === targetId);
      if (!t) return fail('标签不存在');
      if (d.tags.some(x => x.id !== targetId && x.name === name)) return fail('标签名已存在');
      Object.assign(t, { name, color });
      if (hasSort) t.sort_order = clampInt(data.sort_order, 0, 9999, 0);
    } else {
      const existing = d.tags.find(t => t.name === name);
      if (existing) {
        targetId = existing.id;
      } else {
        targetId = nextId(ctx, 'tag');
        d.tags.push({ id: targetId, name, color, sort_order: hasSort ? clampInt(data.sort_order, 0, 9999, 0) : nextSort(), created_at: new Date().toISOString() });
      }
    }
  }
  // 回传变更后的条目视图，前端可增量更新，避免保存后再全量拉取 / 重建整个列表。
  let item = null;
  if (kind === 'bookmark') {
    const bk = d.bookmarks.find(x => x.id === targetId);
    if (bk) item = { ...bk, domain: domainOf(bk.url), tag_ids: bk.tag_ids || [] };
  }
  await saveData(ctx);
  return json({ ok: true, id: targetId, item });
}

// 应用站点设置到内存（不落盘），供单条保存与整页统一保存复用
async function applySettings(ctx, b) {
  const allowed = ['site_name', 'owner_name', 'owner_avatar', 'access_mode', 'favicon_mode'];
  for (const k of allowed) {
    if (Object.prototype.hasOwnProperty.call(b, k)) {
      let v = String(b[k] || '');
      if (k === 'access_mode' && !['public', 'hybrid', 'private'].includes(v)) v = 'hybrid';
      if (k === 'favicon_mode' && !['large', 'small', 'none'].includes(v)) v = 'large';
      ctx.settings[k] = v.slice(0, 500);
    }
  }
  if (Object.prototype.hasOwnProperty.call(b, 'global_guest_password')) {
    const p = String(b.global_guest_password || '');
    if (p) ctx.settings.global_guest_password = await hashPassword(p);
  }
  ctx.mode = ['public', 'hybrid', 'private'].includes(ctx.settings.access_mode) ? ctx.settings.access_mode : 'hybrid';
}

// 只校验并准备一条权限变更，不修改数据；便于整页保存时先全量校验再一次性落盘
async function preparePermission(ctx, b) {
  const type = String(b.target_type || '');
  const id = Number(b.target_id || 0);
  const visibility = String(b.visibility || 'public');
  if (!['folder', 'tag', 'bookmark'].includes(type) || !id) return { error: '参数错误' };
  if (!['public', 'global_password', 'independent', 'admin_only'].includes(visibility)) return { error: '无效权限' };
  let hash = '';
  if (visibility === 'independent') {
    const p = String(b.password || '');
    if (!p) {
      const old = findPerm(ctx, type, id);
      hash = old?.password_hash || '';
    } else hash = await hashPassword(p);
    if (!hash) return { error: '请为「' + type + ':' + id + '」设置独立解锁密码' };
  }
  return { item: { type, id, visibility, hash, guestPassword: visibility === 'global_password' ? String(b.password || '') : '' } };
}

async function commitPermission(ctx, it) {
  setPerm(ctx, it.type, it.id, it.visibility, it.hash);
  if (it.guestPassword) ctx.settings.global_guest_password = await hashPassword(it.guestPassword);
}

async function handleSettings(ctx, b) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  await applySettings(ctx, b);
  await saveData(ctx);
  return json({ ok: true });
}

async function handlePermission(ctx, b) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const p = await preparePermission(ctx, b);
  if (p.error) return fail(p.error);
  await commitPermission(ctx, p.item);
  await saveData(ctx);
  return json({ ok: true });
}

// 访客与分级权限整页统一保存：设置 + 多条权限变更，一次 WebDAV 写入。
// 先全部校验通过再改内存，避免中途失败留下半截数据被缓存写回。
const MAX_PERMISSION_ITEMS = 200;
const MAX_PASSWORD_HASHES = 10;
async function handleAccessSave(ctx, b) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const raw = Array.isArray(b.permissions) ? b.permissions.slice(0, MAX_PERMISSION_ITEMS) : [];
  // 先统计需要做的 PBKDF2 次数，超限时直接拒绝，避免任何昂贵计算
  let hashCount = 0;
  for (const it of raw) {
    if (String(it.password || '') && ['independent', 'global_password'].includes(String(it.visibility || ''))) hashCount++;
  }
  if (b.settings && String(b.settings.global_guest_password || '')) hashCount++;
  if (hashCount > MAX_PASSWORD_HASHES) return fail('一次最多设置 ' + MAX_PASSWORD_HASHES + ' 个新密码，请分批保存');
  const prepared = [];
  for (const it of raw) {
    const p = await preparePermission(ctx, it);
    if (p.error) return fail(p.error);
    prepared.push(p.item);
  }
  if (b.settings && typeof b.settings === 'object') await applySettings(ctx, b.settings);
  for (const it of prepared) await commitPermission(ctx, it);
  await saveData(ctx);
  return json({ ok: true, saved: prepared.length });
}

async function handleDavStatus(ctx) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const cfg = ctx.cfg;
  const t0 = Date.now();
  let connected = false;
  let status = 0;
  let error = '';
  try {
    const res = await davFetch(cfg, cfg.base + '/', {
      method: 'PROPFIND',
      headers: { Depth: '0' },
      cache: 'no-store'
    }, ctx.env);
    status = res.status;
    connected = res.ok || res.status === 207;
    if (!connected) error = 'HTTP ' + res.status;
    // 消费响应体，避免连接挂起
    try { await res.text(); } catch { /* ignore */ }
  } catch (e) {
    error = e?.publicMessage || e?.message || '网络错误';
  }
  return json({
    ok: true, connected, status, error,
    latency: Date.now() - t0,
    target: cfg.file,
    bookmarks: ctx.data.bookmarks.length,
    updated_at: ctx.data.updated_at || ''
  });
}

async function handleDavSyncCheck(ctx) {
  // 供前端轮询：确认写入后的数据确实持久化（读回 bookmark 数量）
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  return json({ ok: true, count: ctx.data.bookmarks.length, updated_at: ctx.data.updated_at || '' });
}

function buildSnapshot(ctx) {
  const d = loadAll(ctx);
  return {
    format: 'bookmark-hub', version: 2, exported_at: new Date().toISOString(),
    folders: d.folders, tags: d.tags,
    bookmarks: d.bookmarks.map(b => ({ ...b, tag_ids: d.tagIds[b.id] || [] })),
    permissions: d.perms, settings: ctx.settings, seq: ctx.data.seq
  };
}

async function handleBulk(ctx, b) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const ids = Array.isArray(b.ids) ? b.ids.slice(0, MAX_BULK_IDS).map(Number).filter(Boolean) : [];
  if (!ids.length) return fail('未选择书签');
  const action = String(b.action || '');
  const idSet = new Set(ids);
  if (action === 'delete') {
    for (const bk of ctx.data.bookmarks) if (idSet.has(bk.id)) bk.trashed = 1;
  } else if (action === 'archive') {
    for (const bk of ctx.data.bookmarks) if (idSet.has(bk.id)) bk.archived = 1;
  } else if (action === 'restore' || action === 'unarchive') {
    // 恢复回收站条目只清 trashed；archived 保持原值，从归档删除的条目会回到归档而非主列表。
    const now = new Date().toISOString();
    for (const bk of ctx.data.bookmarks) {
      if (!idSet.has(bk.id)) continue;
      if (action === 'restore') bk.trashed = 0; else bk.archived = 0;
      bk.updated_at = now;
    }
  } else if (action === 'purge') {
    // 彻底删除：物理移除并清理对应书签权限，仅管理员可调。
    ctx.data.bookmarks = ctx.data.bookmarks.filter(bk => !idSet.has(bk.id));
    ctx.data.permissions = ctx.data.permissions.filter(p => !(p.target_type === 'bookmark' && idSet.has(Number(p.target_id))));
  } else if (action === 'move') {
    const folderId = b.folder_id ? Number(b.folder_id) : null;
    for (const bk of ctx.data.bookmarks) if (idSet.has(bk.id)) bk.folder_id = folderId;
  } else if (action === 'permission') {
    const v = String(b.visibility || 'public');
    if (!['public', 'global_password', 'independent', 'admin_only'].includes(v)) return fail('无效权限');
    let hash = '';
    if (v === 'independent') {
      if (!b.password) return fail('请填写独立解锁密码');
      hash = await hashPassword(b.password);
    }
    for (const id of ids) setPerm(ctx, 'bookmark', id, v, hash);
  } else return fail('无效的批量操作');
  await saveData(ctx);
  return json({ ok: true, affected: ids.length });
}

function decodeEntities(s) {
  return String(s == null ? '' : s)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;/gi, "'").replace(/&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ''; }
    })
    .replace(/&#(\d+);/g, (_, d) => {
      try { return String.fromCodePoint(parseInt(d, 10)); } catch { return ''; }
    });
}

// 解析 Netscape/Chrome 导出的 bookmarks.html，保留 <H3>/<DL> 文件夹层级。
// 返回 { title, url, folderPath: [folderName, ...] }，folderPath 为从根到叶的文件夹名数组。
function parseNetscapeHtml(html) {
  const out = [];
  const stack = [];          // 当前文件夹名路径
  let pendingFolder = null;  // 最近遇到的 <H3>，等待其后的 <DL> 入栈
  // 依次扫描：文件夹名(H3)、书签(A，含 HREF/标题)、退出层级(/DL)、进入层级(DL)
  // A 标签不强制要求 <DT> 前缀，兼容部分导出工具；H3/DL 用于还原层级。
  const tokenRe = /<H3\b[^>]*>([\s\S]*?)<\/H3>|<A\b[^>]*\bHREF\s*=\s*"([^"]*)"[^>]*>([\s\S]*?)<\/A\s*>|<\/DL\s*>|<DL\b[^>]*>/gi;
  let m;
  while ((m = tokenRe.exec(html || ''))) {
    const tok = m[0];
    if (/^<H3/i.test(tok)) {
      pendingFolder = decodeEntities(m[1].replace(/<[^>]+>/g, '')).trim().slice(0, 120) || null;
    } else if (/^<A/i.test(tok)) {
      const url = m[2];
      let title = decodeEntities(m[3].replace(/<[^>]+>/g, '')).trim() || url;
      if (url) out.push({ title: title.slice(0, 300), url, folderPath: stack.slice() });
      pendingFolder = null;
    } else if (/^<\/DL/i.test(tok)) {
      if (stack.length) stack.pop();
    } else if (/^<DL/i.test(tok)) {
      if (pendingFolder) { stack.push(pendingFolder); pendingFolder = null; }
    }
  }
  return out;
}

// 按文件夹名路径自动创建（或复用）多级文件夹，返回最末级文件夹 id。
function ensureFolderPath(ctx, path, baseId) {
  let parent = baseId || null;
  for (const raw of path || []) {
    const name = String(raw || '').trim().slice(0, 120);
    if (!name) continue;
    let folder = ctx.data.folders.find(
      f => String(f.name) === name && (f.parent_id || null) === (parent || null)
    );
    if (!folder) {
      folder = {
        id: nextId(ctx, 'folder'), name,
        parent_id: parent || null, icon: 'folder',
        sort_order: ctx.data.folders.length, created_at: new Date().toISOString()
      };
      ctx.data.folders.push(folder);
    }
    parent = folder.id;
  }
  return parent || baseId || null;
}

const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const MAX_BULK_IDS = 5000;
const MAX_REORDER_ITEMS = 1000;
async function handleImport(ctx, b) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  // 限制解析体量，避免超大导入内容长时间占用 isolate CPU / 内存
  const content = String(b.content || '').slice(0, MAX_IMPORT_BYTES);
  const format = String(b.format || 'html');
  const targetFolder = b.folder_id ? Number(b.folder_id) : null;
  const preserve = b.preserve_folders !== false; // 默认保留浏览器原始文件夹层级
  let items = [];
  if (format === 'html') {
    items = parseNetscapeHtml(content);
  } else {
    let parsed;
    try { parsed = JSON.parse(content); } catch { return fail('JSON 解析失败'); }
    if (Array.isArray(parsed)) items = parsed;
    else if (Array.isArray(parsed.bookmarks)) items = parsed.bookmarks;
    else if (parsed.roots && typeof parsed.roots === 'object') {
      // Chrome 原生书签 JSON：roots 是对象（bookmark_bar / other / synced），不是数组。
      // 递归读取 folder 节点的 name 作为层级，忽略 Chrome 内置的可能是英文的容器名由调用方决定。
      const walk = (nodes, path) => {
        for (const n of nodes || []) {
          if (!n || typeof n !== 'object') continue;
          if (n.type === 'url' && n.url) {
            items.push({ title: n.name || n.url, url: n.url, folderPath: path.slice() });
          } else if (n.children) {
            const name = String(n.name || '').trim();
            const nextPath = name && preserve ? path.concat(name) : path;
            walk(n.children, nextPath);
          }
        }
      };
      const roots = parsed.roots;
      const rootNodes = Array.isArray(roots) ? roots : Object.keys(roots).map(k => roots[k]);
      // 顶层容器（书签栏/其他书签/移动设备书签）本身通常不需要作为文件夹，直接从其 children 开始
      for (const r of rootNodes) {
        if (r && Array.isArray(r.children)) walk(r.children, []);
        else walk([r], []);
      }
    } else return fail('无法识别的 JSON 结构');
  }
  // 导入同样补全协议：Chrome/旧版备份里可能存在无协议链接，直接过滤会静默丢失。
  items = items.map(i => {
    if (!i || !i.url) return null;
    const url = normalizeUrl(i.url);
    return url ? { ...i, url } : null;
  }).filter(Boolean).slice(0, 5000);
  if (!items.length) return fail('未解析到有效书签');
  const now = new Date().toISOString();
  const foldersBefore = ctx.data.folders.length;
  // 去重：同 URL 只导入一次，避免重复导入产生大量重复项
  const seen = new Set(ctx.data.bookmarks.map(b => String(b.url || '')));
  let imported = 0;
  for (const i of items) {
    const url = String(i.url).slice(0, 2000);
    if (seen.has(url)) continue;
    seen.add(url);
    const folderId = preserve
      ? ensureFolderPath(ctx, i.folderPath || [], targetFolder)
      : targetFolder;
    const id = nextId(ctx, 'bookmark');
    ctx.data.bookmarks.push({
      id,
      title: String(i.title || i.url).slice(0, 300),
      url,
      description: String(i.description || '').slice(0, 1000),
      favicon: String(i.favicon || '').slice(0, 500),
      folder_id: folderId,
      starred: 0, pinned: 0, archived: 0, trashed: 0,
      created_at: now, updated_at: now,
      tag_ids: []
    });
    imported++;
  }
  await saveData(ctx);
  return json({ ok: true, imported, folders: ctx.data.folders.length - foldersBefore, duplicates: items.length - imported });
}

// 批量导入脚本收藏：每条含标题 / 脚本文本 / 描述与用法说明 / 语言标记。
// 脚本只作为纯文本保存，绝不执行；按 code 去重，一次 WebDAV 写入。
const SCRIPT_IMPORT_LIMIT = 500;
async function handleImportScripts(ctx, b) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const raw = Array.isArray(b.items) ? b.items.slice(0, SCRIPT_IMPORT_LIMIT) : [];
  if (!raw.length) return fail('没有可导入的脚本');
  const folderId = b.folder_id ? Number(b.folder_id) : null;
  const safeFolder = folderId && ctx.data.folders.some(f => Number(f.id) === folderId) ? folderId : null;
  const validTags = Array.isArray(b.tag_ids)
    ? b.tag_ids.map(Number).filter(id => ctx.data.tags.some(t => Number(t.id) === id)).slice(0, 20)
    : [];
  const defaultLang = ['bash', 'sh', 'zsh', 'python', 'shell', 'text'].includes(String(b.lang || '')) ? String(b.lang) : 'bash';
  const norm = s => String(s || '').replace(/\r\n/g, '\n').trim();
  const seen = new Set(ctx.data.bookmarks.filter(x => x.kind === 'script').map(x => norm(x.code)));
  const now = new Date().toISOString();
  let imported = 0, duplicates = 0, skipped = 0;
  for (const it of raw) {
    if (!it || typeof it !== 'object') { skipped++; continue; }
    const title = String(it.title || '').trim().slice(0, 300);
    const code = norm(it.code).slice(0, 20000);
    if (!title || !code) { skipped++; continue; }
    const key = norm(code);
    if (seen.has(key)) { duplicates++; continue; }
    seen.add(key);
    const langRaw = String(it.lang || '').trim().slice(0, 30);
    const lang = /^[a-zA-Z0-9+#_-]{1,30}$/.test(langRaw) ? langRaw : defaultLang;
    ctx.data.bookmarks.push({
      id: nextId(ctx, 'bookmark'),
      title, url: '', kind: 'script', code,
      lang, description: String(it.description || '').trim().slice(0, 1000),
      favicon: '', folder_id: safeFolder, tag_ids: validTags.slice(),
      starred: 0, pinned: 0, archived: 0, trashed: 0, read_later: 0, sort_order: 0,
      created_at: now, updated_at: now
    });
    imported++;
  }
  await saveData(ctx);
  return json({ ok: true, imported, duplicates, skipped });
}

async function handleExport(ctx) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const snap = buildSnapshot(ctx);
  return new Response(JSON.stringify(snap, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="bookmarks-export.json"'
    }
  });
}

// ============================================================
// 扩展功能：元信息抓取 / 去重 / 排序 / 备份
// ============================================================

// SSRF 防护：仅允许公网 http(s)，拒绝内网/回环/链路本地/云元数据地址。
function isPublicHttpUrl(raw) {
  const u = normalizeUrl(raw);
  if (!u) return null;
  let parsed;
  try { parsed = new URL(u); } catch { return null; }
  if (!['http:', 'https:'].includes(parsed.protocol)) return null;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host === '::1' || host === '0.0.0.0') return null;
  // IPv4 私网段
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const a = +ipv4[1], b = +ipv4[2];
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return null;
  }
  // IPv6 唯一本地 / 链路本地
  if (/^fe[89ab]/i.test(host) || /^f[cd]/i.test(host)) return null;
  return u;
}

// 抓取目标页面的 title / description / favicon；失败时返回空字段而非报错。
async function handleFetchMeta(ctx, b) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  let current = isPublicHttpUrl(b.url);
  if (!current) return fail('链接无效或不被允许');
  const empty = () => json({ ok: true, title: '', description: '', favicon: '' });
  const ac = new AbortController();
  const timer = setTimeout(() => { try { ac.abort(); } catch { /* noop */ } }, 6000);
  try {
    // 手动跟随重定向：每一跳都重新校验公网 http(s)，
    // 避免「公网 URL 302 到 169.254.169.254 / 192.168.x.x」绕过 SSRF 白名单。
    let res = null;
    for (let hop = 0; hop < 3; hop++) {
      res = await fetch(current, {
        method: 'GET',
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; BookmarkHub/1.0)', Accept: 'text/html,application/xhtml+xml' },
        redirect: 'manual', signal: ac.signal, cache: 'no-store'
      });
      const loc = res.headers.get('Location');
      if (res.status >= 300 && res.status < 400 && loc) {
        try { await res.text(); } catch { /* 消费响应体，避免连接挂起 */ }
        let next;
        try { next = isPublicHttpUrl(new URL(loc, current).toString()); } catch { next = null; }
        if (!next) return empty();
        current = next;
        continue;
      }
      break;
    }
    if (!res || !res.ok) return empty();
    const html = (await res.text()).slice(0, 300000);
    const decode = s => String(s || '')
      .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"').replace(/&#39;/gi, "'").replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ''; } })
      .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(parseInt(d, 10)); } catch { return ''; } })
      .replace(/\s+/g, ' ').trim();
    let title = '';
    const tm = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
    if (tm) title = decode(tm[1].replace(/<[^>]+>/g, '')).slice(0, 300);
    let description = '';
    const dm = /<meta\b[^>]*\bname\s*=\s*["']?description["']?[^>]*\bcontent\s*=\s*["']([^"']*)["']/i.exec(html)
      || /<meta\b[^>]*\bcontent\s*=\s*["']([^"']*)["'][^>]*\bname\s*=\s*["']?description["']?/i.exec(html);
    if (dm) description = decode(dm[1]).slice(0, 1000);
    let favicon = '';
    const im = /<link\b[^>]*\brel\s*=\s*["'][^"']*icon[^"']*["'][^>]*\bhref\s*=\s*["']([^"']+)["']/i.exec(html)
      || /<link\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*\brel\s*=\s*["'][^"']*icon[^"']*["']/i.exec(html);
    if (im) {
      // 只回传公网 http(s) 的图标地址，避免页面里的相对/内网 href 变成前端探测入口
      try { favicon = isPublicHttpUrl(new URL(decode(im[1]), current).toString()) || ''; } catch { /* noop */ }
      favicon = String(favicon).slice(0, 500);
    }
    return json({ ok: true, title, description, favicon });
  } catch (e) {
    return json({ ok: true, title: '', description: '', favicon: '', error: '抓取失败' });
  } finally {
    clearTimeout(timer);
  }
}

function urlKey(raw) {
  let s = String(raw || '').toLowerCase().trim();
  s = s.replace(/^https?:\/\//, '').replace(/^www\./, '');
  s = s.split(/[?#]/)[0].replace(/\/+$/, '');
  return s;
}

// 重复分析（只读）：按规范化 URL 分组，供管理员审阅。
async function handleDuplicates(ctx) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const groups = new Map();
  for (const bk of ctx.data.bookmarks) {
    if (bk.trashed || bk.archived) continue;
    const key = urlKey(bk.url);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ id: bk.id, title: bk.title, url: bk.url });
  }
  const dup = [...groups.entries()].filter(([, arr]) => arr.length > 1)
    .map(([key, arr]) => ({ key, count: arr.length, items: arr }))
    .sort((a, b2) => b2.count - a.count);
  return json({ ok: true, groups: dup, total: dup.reduce((n, g) => n + g.count - 1, 0) });
}

// 合并重复：保留 keep，其余并入 keep 后删除（真删，非回收站）。
async function handleDedupe(ctx, b) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const keep = Number(b.keep || 0);
  const ids = Array.isArray(b.ids) ? b.ids.slice(0, MAX_REORDER_ITEMS).map(Number).filter(n => n && n !== keep) : [];
  const keeper = ctx.data.bookmarks.find(x => x.id === keep);
  if (!keeper || !ids.length) return fail('参数错误');
  keeper.tag_ids = [...new Set([...(keeper.tag_ids || []), ...ctx.data.bookmarks.filter(x => ids.includes(x.id)).flatMap(x => x.tag_ids || [])])];
  ctx.data.bookmarks = ctx.data.bookmarks.filter(x => !ids.includes(x.id));
  ctx.data.permissions = ctx.data.permissions.filter(p => !(p.target_type === 'bookmark' && ids.includes(Number(p.target_id))));
  await saveData(ctx);
  return json({ ok: true, removed: ids.length });
}

// 重排序 / 移动到文件夹：接收 {kind, items:[{id, sort_order, folder_id?}]}。
// kind=folder|tag 时用于文件夹 / 标签的手动排序；默认 bookmark 保持原行为（兼容拖拽排序与拖到文件夹）。
async function handleReorder(ctx, b) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const kind = String(b.kind || 'bookmark');
  const items = Array.isArray(b.items) ? b.items.slice(0, MAX_REORDER_ITEMS) : [];
  if (!items.length) return fail('参数错误');
  if (kind === 'folder' || kind === 'tag') {
    const list = kind === 'folder' ? ctx.data.folders : ctx.data.tags;
    let affected = 0;
    for (const it of items.slice(0, 1000)) {
      const entry = list.find(x => x.id === Number(it.id));
      if (!entry || !Object.prototype.hasOwnProperty.call(it, 'sort_order')) continue;
      entry.sort_order = clampInt(it.sort_order, 0, 9999, 0);
      affected++;
    }
    if (affected) await saveData(ctx);
    return json({ ok: true, affected });
  }
  if (kind !== 'bookmark') return fail('无效的分类类型');
  for (const it of items) {
    const bk = ctx.data.bookmarks.find(x => x.id === Number(it.id));
    if (!bk) continue;
    if (Object.prototype.hasOwnProperty.call(it, 'sort_order')) bk.sort_order = clampInt(it.sort_order, 0, 999999, 0);
    if (Object.prototype.hasOwnProperty.call(it, 'folder_id')) bk.folder_id = it.folder_id ? Number(it.folder_id) : null;
  }
  await saveData(ctx);
  return json({ ok: true, affected: items.length });
}

// ---------- 备份与恢复（快照存到 WebDAV 同目录的独立文件） ----------
function backupConfig(cfg) {
  const name = 'bookmark-hub-backups.json';
  return { ...cfg, target: cfg.base + '/' + name, file: name };
}
async function davGetBackup(cfg, env) {
  const res = await davFetch(cfg, cfg.base + '/bookmark-hub-backups.json', {
    method: 'GET', cache: 'no-store'
  }, env);
  if (res.status === 404) return { format: 'bookmark-hub-backups', items: [] };
  if (!res.ok) throw new DavError('读取备份失败（HTTP ' + res.status + '），请检查 WebDAV 服务状态', 'DAV_HTTP_ERROR');
  const txt = await res.text();
  if (!txt.trim()) return { format: 'bookmark-hub-backups', items: [] };
  try { return JSON.parse(txt); } catch { return { format: 'bookmark-hub-backups', items: [] }; }
}
async function davPutBackup(cfg, data, env) {
  const res = await davFetch(cfg, cfg.base + '/bookmark-hub-backups.json', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(data)
  }, env);
  if (!res.ok && res.status !== 200 && res.status !== 201 && res.status !== 204) throw new DavError('写入备份失败（HTTP ' + res.status + '），请检查 WebDAV 服务状态', 'DAV_HTTP_ERROR');
  return true;
}

async function handleBackupCreate(ctx, b) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const store = await davGetBackup(ctx.cfg, ctx.env);
  if (!Array.isArray(store.items)) store.items = [];
  const snap = buildSnapshot(ctx);
  const item = {
    id: 'bk_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
    created_at: new Date().toISOString(),
    label: String(b.label || '').slice(0, 80) || ('手动备份 · ' + new Date().toLocaleString('zh-CN')),
    bookmarks: ctx.data.bookmarks.length,
    snapshot: snap
  };
  store.items.unshift(item);
  store.items = store.items.slice(0, 10); // 最多保留 10 份
  store.format = 'bookmark-hub-backups';
  store.updated_at = new Date().toISOString();
  await davPutBackup(ctx.cfg, store, ctx.env);
  return json({ ok: true, id: item.id, count: store.items.length });
}

async function handleBackupList(ctx) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const store = await davGetBackup(ctx.cfg, ctx.env);
  const items = Array.isArray(store.items) ? store.items : [];
  return json({
    ok: true,
    items: items.map(x => ({ id: x.id, created_at: x.created_at, label: x.label, bookmarks: x.bookmarks }))
  });
}

async function handleBackupRestore(ctx, b) {
  const denied = requireAdmin(ctx);
  if (denied) return denied;
  const id = String(b.id || '');
  if (!id) return fail('参数错误');
  const store = await davGetBackup(ctx.cfg, ctx.env);
  const item = (store.items || []).find(x => x.id === id);
  if (!item || !item.snapshot) return fail('备份不存在');
  const snap = item.snapshot;
  if (!Array.isArray(snap.bookmarks)) return fail('备份数据损坏');
  // 用快照覆盖主数据（保留 seq 结构）
  ctx.data.folders = Array.isArray(snap.folders) ? snap.folders : [];
  ctx.data.tags = Array.isArray(snap.tags) ? snap.tags : [];
  ctx.data.bookmarks = snap.bookmarks;
  ctx.data.permissions = Array.isArray(snap.permissions) ? snap.permissions : [];
  if (snap.settings) ctx.data.settings = snap.settings;
  if (snap.seq) ctx.data.seq = snap.seq;
  normalizeData(ctx.data);
  await saveData(ctx);
  return json({ ok: true, restored: ctx.data.bookmarks.length });
}

// ---------- 路由分发 ----------
const routes = [
  ['POST', '/auth/login', handleLogin],
  ['POST', '/auth/logout', handleLogout],
  ['GET', '/auth/me', handleMe],
  ['POST', '/auth/unlock', handleUnlock],
  ['POST', '/auth/revoke-unlock', handleRevokeUnlock],
  ['GET', '/bootstrap', handleBootstrap],
  ['GET', '/admin/all', handleAdminAll],
  ['POST', '/admin/mutate', handleMutate],
  ['POST', '/admin/settings', handleSettings],
  ['POST', '/admin/permission', handlePermission],
  ['POST', '/admin/access-save', handleAccessSave],
  ['GET', '/admin/dav-status', handleDavStatus],
  ['GET', '/admin/dav-check', handleDavSyncCheck],
  ['POST', '/admin/bulk', handleBulk],
  ['POST', '/admin/import', handleImport],
  ['POST', '/admin/import-scripts', handleImportScripts],
  ['GET', '/admin/export', handleExport],
  ['POST', '/admin/fetch-meta', handleFetchMeta],
  ['GET', '/admin/duplicates', handleDuplicates],
  ['POST', '/admin/dedupe', handleDedupe],
  ['POST', '/admin/reorder', handleReorder],
  ['POST', '/admin/backup-create', handleBackupCreate],
  ['GET', '/admin/backups', handleBackupList],
  ['POST', '/admin/backup-restore', handleBackupRestore]
];

// 单 isolate 内串行化读-改-写，避免并发覆盖（同一请求链原子化）
let writeChain = Promise.resolve();
function serialize(fn) {
  const result = writeChain.then(fn, fn);
  writeChain = result.catch(() => {});
  return result;
}

export async function onRequest(context) {
  try {
    const { request, env, waitUntil } = context;
    if (!env.WEBDAV_URL) {
      return fail('WebDAV 未配置：请在 Cloudflare 后台设置环境变量 WEBDAV_URL', 500, 'NO_WEBDAV');
    }
    const url = new URL(request.url);
    let path = url.pathname.replace(/^\/api/, '');
    if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
    const method = request.method.toUpperCase();
    const route = routes.find(r => r[0] === method && r[1] === path);
    if (!route) return fail('接口不存在：' + method + ' ' + path, 404, 'NOT_FOUND');
    const payload = method === 'POST' ? await body(request) : {};
    // 会写库的路由必须基于 WebDAV 最新数据操作，避免多 isolate 下用陈旧缓存覆盖他人写入。
    const WRITE_ROUTES = new Set(['/admin/mutate', '/admin/settings', '/admin/permission', '/admin/access-save', '/admin/bulk', '/admin/import', '/admin/import-scripts', '/admin/dedupe', '/admin/reorder', '/admin/backup-create', '/admin/backup-restore']);
    const needFresh = method === 'POST' && WRITE_ROUTES.has(path);
    const run = async () => {
      const ctx = await buildContext(env, request, needFresh, waitUntil);
      return route[2](ctx, payload);
    };
    // 只有写操作需要串行化读-改-写；只读请求并发执行，避免被排队的写请求（如访问计数）阻塞。
    return needFresh ? await serialize(run) : await run();
  } catch (e) {
    // 数据源连接类错误给出可操作提示（不含 WebDAV 地址/凭据），其余内部异常统一兜底。
    if (e?.isDavError) {
      try { console.error('[bookmark-hub] WebDAV 不可用:', e.publicMessage); } catch { /* noop */ }
      return fail(e.publicMessage, 503, e.code);
    }
    // 不把内部异常（可能含 WebDAV 地址/凭据路径）回显给客户端；仅记录到服务端日志。
    try { console.error('[bookmark-hub] 内部错误:', e?.stack || e?.message || e); } catch { /* noop */ }
    return fail('服务端错误，请稍后重试', 500, 'INTERNAL');
  }
}
