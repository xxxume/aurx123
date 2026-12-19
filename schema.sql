-- ============================================================
-- Bookmark Hub · D1 数据库结构
-- 用法：Cloudflare Dashboard → D1 → 你的数据库 → Console
--       把本文件全部内容粘贴执行即可（可重复执行，幂等）。
-- 说明：后端 Pages Functions 首次请求也会自动执行等价的建表
--       与种子逻辑，因此即使不手动粘贴也能正常启动。
-- ============================================================

CREATE TABLE IF NOT EXISTS folders (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT    NOT NULL,
  parent_id  INTEGER REFERENCES folders(id) ON DELETE CASCADE,
  icon       TEXT    DEFAULT 'folder',
  sort_order INTEGER DEFAULT 0,
  created_at TEXT    DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tags (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL UNIQUE,
  color      TEXT DEFAULT '#3B49DF',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS bookmarks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT    NOT NULL,
  url         TEXT    NOT NULL,
  description TEXT    DEFAULT '',
  favicon     TEXT    DEFAULT '',
  folder_id   INTEGER REFERENCES folders(id) ON DELETE SET NULL,
  starred     INTEGER DEFAULT 0,
  pinned      INTEGER DEFAULT 0,
  archived    INTEGER DEFAULT 0,
  trashed     INTEGER DEFAULT 0,
  created_at  TEXT    DEFAULT (datetime('now')),
  updated_at  TEXT    DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS bookmark_tags (
  bookmark_id INTEGER NOT NULL REFERENCES bookmarks(id) ON DELETE CASCADE,
  tag_id      INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (bookmark_id, tag_id)
);

CREATE TABLE IF NOT EXISTS permissions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  target_type   TEXT    NOT NULL,               -- folder | tag | bookmark
  target_id     INTEGER NOT NULL,
  visibility    TEXT    NOT NULL DEFAULT 'public', -- public | global_password | independent | admin_only
  password_hash TEXT    DEFAULT '',
  UNIQUE (target_type, target_id)
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS webdav_config (
  id                INTEGER PRIMARY KEY CHECK (id = 1),
  url               TEXT DEFAULT '',
  username          TEXT DEFAULT '',
  password_encrypted TEXT DEFAULT '',
  backup_path       TEXT DEFAULT '',
  updated_at        TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_bookmarks_folder ON bookmarks(folder_id);
CREATE INDEX IF NOT EXISTS idx_bookmarks_created ON bookmarks(created_at);
CREATE INDEX IF NOT EXISTS idx_bookmarks_flags ON bookmarks(pinned, starred, trashed, archived);
CREATE INDEX IF NOT EXISTS idx_permissions_target ON permissions(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_bt_tag ON bookmark_tags(tag_id);

-- ============================================================
-- 幂等种子数据（重复执行不会插入重复行）
-- ============================================================

INSERT INTO folders (id, name, parent_id, icon, sort_order) SELECT 1, '设计灵感', NULL, 'palette', 1 WHERE NOT EXISTS (SELECT 1 FROM folders WHERE id = 1);
INSERT INTO folders (id, name, parent_id, icon, sort_order) SELECT 2, '开发资源', NULL, 'code', 2 WHERE NOT EXISTS (SELECT 1 FROM folders WHERE id = 2);
INSERT INTO folders (id, name, parent_id, icon, sort_order) SELECT 3, '阅读清单', NULL, 'book-open', 3 WHERE NOT EXISTS (SELECT 1 FROM folders WHERE id = 3);
INSERT INTO folders (id, name, parent_id, icon, sort_order) SELECT 4, '技术书籍', 3, 'library', 1 WHERE NOT EXISTS (SELECT 1 FROM folders WHERE id = 4);
INSERT INTO folders (id, name, parent_id, icon, sort_order) SELECT 5, '私人收藏', NULL, 'lock', 5 WHERE NOT EXISTS (SELECT 1 FROM folders WHERE id = 5);

INSERT OR IGNORE INTO tags (id, name, color) VALUES (1, '设计', '#8B5CF6');
INSERT OR IGNORE INTO tags (id, name, color) VALUES (2, '开发', '#3B49DF');
INSERT OR IGNORE INTO tags (id, name, color) VALUES (3, '效率', '#059669');
INSERT OR IGNORE INTO tags (id, name, color) VALUES (4, '阅读', '#D97706');
INSERT OR IGNORE INTO tags (id, name, color) VALUES (5, '灵感', '#EC4899');

INSERT INTO bookmarks (id, title, url, description, favicon, folder_id, starred, pinned, created_at) SELECT 1, 'Figma — 协作式界面设计工具', 'https://www.figma.com/', '团队实时协作的设计与原型平台', 'https://www.figma.com/favicon.ico', 1, 1, 1, datetime('now', '-1 hours') WHERE NOT EXISTS (SELECT 1 FROM bookmarks WHERE id = 1);
INSERT INTO bookmarks (id, title, url, description, favicon, folder_id, starred, pinned, created_at) SELECT 2, 'Dribbble — 设计师作品社区', 'https://dribbble.com/', '全球设计师的灵感集散地', 'https://dribbble.com/favicon.ico', 1, 1, 0, datetime('now', '-5 hours') WHERE NOT EXISTS (SELECT 1 FROM bookmarks WHERE id = 2);
INSERT INTO bookmarks (id, title, url, description, favicon, folder_id, starred, pinned, created_at) SELECT 3, 'Tailwind CSS 官方文档', 'https://tailwindcss.com/docs', '实用类优先的 CSS 框架', 'https://tailwindcss.com/favicon.ico', 2, 0, 1, datetime('now', '-2 days') WHERE NOT EXISTS (SELECT 1 FROM bookmarks WHERE id = 3);
INSERT INTO bookmarks (id, title, url, description, favicon, folder_id, starred, pinned, created_at) SELECT 4, 'MDN Web Docs', 'https://developer.mozilla.org/', 'Web 技术权威参考文档', 'https://developer.mozilla.org/favicon.ico', 2, 0, 0, datetime('now', '-3 days') WHERE NOT EXISTS (SELECT 1 FROM bookmarks WHERE id = 4);
INSERT INTO bookmarks (id, title, url, description, favicon, folder_id, starred, pinned, created_at) SELECT 5, 'Cloudflare Developers', 'https://developers.cloudflare.com/', 'Pages / Workers / D1 官方文档', 'https://developers.cloudflare.com/favicon.ico', 2, 1, 0, datetime('now', '-4 days') WHERE NOT EXISTS (SELECT 1 FROM bookmarks WHERE id = 5);
INSERT INTO bookmarks (id, title, url, description, favicon, folder_id, starred, pinned, created_at) SELECT 6, 'GitHub', 'https://github.com/', '代码托管与协作平台', 'https://github.com/favicon.ico', 2, 0, 0, datetime('now', '-6 days') WHERE NOT EXISTS (SELECT 1 FROM bookmarks WHERE id = 6);
INSERT INTO bookmarks (id, title, url, description, favicon, folder_id, starred, pinned, created_at) SELECT 7, 'Notion 模板库', 'https://www.notion.so/templates', '个人与团队效率模板', 'https://www.notion.so/favicon.ico', 5, 0, 0, datetime('now', '-8 days') WHERE NOT EXISTS (SELECT 1 FROM bookmarks WHERE id = 7);
INSERT INTO bookmarks (id, title, url, description, favicon, folder_id, starred, pinned, created_at) SELECT 8, '《深度工作》读书笔记', 'https://www.calnewport.com/books/deep-work/', '关于专注力与知识工作的经典', 'https://www.calnewport.com/favicon.ico', 4, 1, 0, datetime('now', '-9 days') WHERE NOT EXISTS (SELECT 1 FROM bookmarks WHERE id = 8);
INSERT INTO bookmarks (id, title, url, description, favicon, folder_id, starred, pinned, created_at) SELECT 9, 'Awesome Design Resources', 'https://github.com/bradtraversy/design-resources-for-developers', '开发者可用的设计资源合集', 'https://github.com/favicon.ico', 1, 0, 0, datetime('now', '-14 days') WHERE NOT EXISTS (SELECT 1 FROM bookmarks WHERE id = 9);
INSERT INTO bookmarks (id, title, url, description, favicon, folder_id, starred, pinned, created_at) SELECT 10, 'Linear — 高效项目管理', 'https://linear.app/', '现代软件团队的协作工具', 'https://linear.app/favicon.ico', 2, 1, 0, datetime('now', '-28 days') WHERE NOT EXISTS (SELECT 1 FROM bookmarks WHERE id = 10);

INSERT OR IGNORE INTO bookmark_tags (bookmark_id, tag_id) VALUES (1, 1), (1, 3);
INSERT OR IGNORE INTO bookmark_tags (bookmark_id, tag_id) VALUES (2, 1), (2, 5);
INSERT OR IGNORE INTO bookmark_tags (bookmark_id, tag_id) VALUES (3, 2);
INSERT OR IGNORE INTO bookmark_tags (bookmark_id, tag_id) VALUES (4, 2);
INSERT OR IGNORE INTO bookmark_tags (bookmark_id, tag_id) VALUES (5, 2), (5, 3);
INSERT OR IGNORE INTO bookmark_tags (bookmark_id, tag_id) VALUES (6, 2);
INSERT OR IGNORE INTO bookmark_tags (bookmark_id, tag_id) VALUES (7, 3);
INSERT OR IGNORE INTO bookmark_tags (bookmark_id, tag_id) VALUES (8, 4), (8, 3);
INSERT OR IGNORE INTO bookmark_tags (bookmark_id, tag_id) VALUES (9, 1), (9, 5);
INSERT OR IGNORE INTO bookmark_tags (bookmark_id, tag_id) VALUES (10, 3);

INSERT OR IGNORE INTO permissions (target_type, target_id, visibility, password_hash) VALUES ('folder', 4, 'public', '');
INSERT OR IGNORE INTO permissions (target_type, target_id, visibility, password_hash) VALUES ('folder', 5, 'public', '');

INSERT OR IGNORE INTO settings (key, value) VALUES ('site_name', '我的书签库');
INSERT OR IGNORE INTO settings (key, value) VALUES ('owner_name', '站长');
INSERT OR IGNORE INTO settings (key, value) VALUES ('owner_avatar', '');
INSERT OR IGNORE INTO settings (key, value) VALUES ('access_mode', 'hybrid');
INSERT OR IGNORE INTO settings (key, value) VALUES ('global_guest_password', '');
INSERT OR IGNORE INTO settings (key, value) VALUES ('seeded_permissions', '0');

INSERT OR IGNORE INTO webdav_config (id, url, username, password_encrypted, backup_path, updated_at) VALUES (1, '', '', '', '', datetime('now'));
