# Bookmark Hub · 现代化全栈书签管理器

零构建、可直接部署到 Cloudflare Pages 的单页书签管理器。前端使用原生 HTML + Tailwind CDN + Alpine.js CDN + Lucide CDN；后端为 Pages Functions（Web Standards API）；数据存 D1，会话/初始化标记可选存 KV。

## 项目文件树

```
bookmark-hub/
├── index.html                      # 单页应用：双栏工作台、解锁屏、设置中心、各类弹窗
├── _headers                        # Cloudflare Pages 安全响应头
├── schema.sql                      # D1 完整表结构 + 幂等种子数据（可在 D1 Console 粘贴）
├── assets/
│   ├── app.js                      # Alpine.js 应用逻辑（API、权限、批量、WebDAV、导入导出）
│   └── style.css                   # 轻量补充样式（滚动条、表单、卡片、动画）
└── functions/
    └── api/
        └── [[route]].js            # 全部后端 API：鉴权、服务端隔离、CRUD、权限、WebDAV、导入导出
```

## 核心特性

- **零构建部署**：无 `package.json`、无 `npm run build`，Cloudflare Pages 构建命令留空、输出目录填 `/` 即可。
- **服务端硬隔离**：所有书签在 Pages Functions 中按 JWT/Cookie 与权限矩阵过滤后才下发；锁定目录/标签的结构会展示（带锁标识），但其中内容不下发。
- **自动初始化**：首次请求自动 `CREATE TABLE IF NOT EXISTS` 并写入幂等示例数据，无需命令行迁移。
- **双栏工作台**：左侧快捷视图 / 文件夹树 / 标签 / 归档回收站 / 站长卡片；右侧吸顶工具栏与分组书签列表。
- **分级权限**：公开、全局访客密码、独立密码、仅管理员四档，支持逐文件夹/标签配置。
- **WebDAV 备份**：AES-GCM 加密保存密码，支持测试连接、立即备份、远程列表与一键恢复。
- **批量治理**：多选、批量改权限 / 移动 / 归档 / 删除，支持 bookmarks.html 与 JSON 导入导出。

## 快速开始

默认示例数据包含：5 个文件夹、5 个标签、10 条书签。其中「技术书籍」文件夹的独立解锁密码为 `demo1234`，「私人收藏」为仅管理员可见。

管理员密码由环境变量 `ADMIN_PASSWORD` 决定，登录后点击左下角站长卡片的「管理后台」进入设置中心。

## 5 分钟 GitHub + Cloudflare 部署清单

### 1. 上传 GitHub（约 1 分钟）
1. 在 GitHub 新建一个空仓库（建议设为 Private 或 Public 均可）。
2. 将本目录**全部文件**（含隐藏的 `_headers`）上传到仓库根目录，保持目录结构不变。
3. 确认 `functions/api/[[route]].js` 路径正确——方括号文件名必须原样保留。

### 2. 创建 D1 数据库（约 1 分钟）
1. Cloudflare Dashboard → **Workers & Pages** → **D1** → **Create database**。
2. 名称随意（如 `bookmark-hub-db`），创建后记下数据库。
3. 可选但推荐：进入该数据库的 **Console**，把 `schema.sql` 全部内容粘贴执行一遍（后端也可自动建表，此步用于提前确认结构）。
4. 可选：创建 KV namespace（如 `bookmark-hub-kv`），用于缓存初始化标记。

### 3. 创建 Pages 项目（约 1 分钟）
1. **Workers & Pages** → **Create** → **Pages** → **Connect to Git** → 选择刚才的仓库。
2. Build settings：
   - **Build command**：留空（不填任何内容）
   - **Build output directory**：填 `/`
   - **Root directory**：留 `/`
3. 点击 **Save and Deploy**。首次部署约 10–30 秒。

### 4. 绑定数据库与环境变量（约 1 分钟）
进入项目 → **Settings**：
1. **Functions → D1 database bindings** → Add binding：
   - Variable name 填 `DB` → 选择第 2 步创建的 D1 数据库 → Save。
2. **Functions → KV namespace bindings**（可选）→ Add binding：
   - Variable name 填 `KV` → 选择第 2 步创建的 KV → Save。
3. **Environment variables** → Add variable：
   - `ADMIN_PASSWORD` = 你的管理员登录密码（务必设强密码）
   - `JWT_SECRET` = 一段随机长字符串（用于签名 Token 与加密 WebDAV 密码，变更后所有会话失效）
   - 生产环境建议两者都勾选 **Encrypt**，并同时添加到 Production 与 Preview。
4. 保存后进入 **Deployments** → 点击最新一次部署右侧的 **⋯ → Retry deployment**，使绑定生效。

### 5. 验证（约 1 分钟）
1. 打开 Pages 分配的 `*.pages.dev` 域名，应看到完整书签工作台。
2. 点击左下角站长卡片的管理按钮 → 输入 `ADMIN_PASSWORD` → 进入设置中心。
3. 访客视角：退出登录后，点击「技术书籍」文件夹，输入 `demo1234` 应可解锁。
4. 在设置中心的 WebDAV 卡片填写连接信息，点击「测试连接」验证延迟。

## 环境变量说明

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `DB` | 是 | D1 数据库绑定名（在 Functions 绑定里配置，不是环境变量） |
| `KV` | 否 | KV 命名空间绑定名，用于缓存初始化标记；未绑定会自动降级为 D1 检查 |
| `ADMIN_PASSWORD` | 是 | 管理员后台密码 |
| `JWT_SECRET` | 是 | JWT HMAC 签名密钥 + WebDAV 密码 AES-GCM 派生密钥 |

## 权限与隔离说明

- **完全公开**：所有内容对访客可见（权限矩阵失效）。
- **混合权限**（默认）：按权限矩阵逐项判断；锁定目录/标签在侧栏显示锁图标，点击弹出解锁屏，解锁后写入 30 天有效的 HttpOnly Cookie。
- **纯私人**：未登录访客看不到任何书签内容。
- 管理员 JWT 有效期 7 天，访客解锁 Cookie 有效期 30 天；两者均由服务端签名校验，前端无法伪造。
- 解锁密码使用 PBKDF2-SHA256（10 万次迭代 + 随机盐，符合 Cloudflare Workers 对迭代次数 ≤ 100000 的限制）存储，WebDAV 密码使用 AES-GCM 加密后存入 D1。

## 排错：部署日志出现 `Executing user deploy command: npx wrangler deploy`

这是**项目类型选错**导致的，不是源码问题。Cloudflare 把 Workers 和 Pages 合并到同一个「Workers & Pages」入口，日志里出现 "deploy command" 说明当前项目被创建成了 **Worker**；而 Pages Functions 只能在 **Pages** 项目里运行，因此 Wrangler 报 "functions directory and static files in its root"。

**判断方法**：打开项目后看浏览器地址栏
- `.../workers/services/view/...` → Worker 项目（类型错了）
- `.../pages/view/...` → Pages 项目（类型正确）

**修复 A（推荐，零构建）**：走「旧版 Pages 工作流」重建项目

**最快方式**：浏览器直接打开 Pages 专属创建页（绕过新版 Workers 流程）：
`https://dash.cloudflare.com/?to=/:account/pages/new`
（`:account` 会自动替换为你的账户，登录后如未跳转，把 `:account` 换成地址栏里的账户 ID。）

若从控制台进入：
1. 在 Workers 和 Pages 页面点「创建应用程序」，下拉菜单里**不要选「来自 Git 仓库」**——那是新版 Workers 流程（截图里「配置您的 Worker 项目」即此流程），走下去仍会报 `wrangler deploy` 错误。
2. 该界面下方有一行小字链接：**「需要使用旧版 Pages 工作流：继续前往 Pages」**，点击它进入真正的 Pages 创建流程。
3. 在 Pages 流程里选 **Connect to Git** → GitHub → 选同一个仓库；或在「创建应用程序」下拉里选「上传静态文件」后同样点「继续前往 Pages」。
4. Framework preset 选 **None**；**Build command 完全留空**；**Build output directory 填 `/`**。
5. 不要填任何 "Deploy command" —— Pages 项目由 Cloudflare 直接上传目录并自动编译 `functions/`。
6. 按上文第 2/4 步绑定 `DB`、可选 `KV` 与两个环境变量，然后 **Retry deployment**。

**修复 B（当前确实是 Pages 项目，但部署命令填错）**：
Settings → Build & deployment，把 Deploy command 清空；或改为 `npx wrangler pages deploy . --project-name <你的项目名>`，保存后重新部署。

**CLI 部署（可选）**：需要命令行部署时，可在项目根目录自建 `wrangler.toml` 并声明 `pages_build_output_dir = "."`，用 `npx wrangler pages deploy . --project-name <项目名>` 部署，**切勿用 `npx wrangler deploy`**（Workers 命令）。
注意：本项目**默认不附带 wrangler.toml**。因为一旦仓库里存在带 `pages_build_output_dir` 的 wrangler 配置文件，Cloudflare 会把「配置文件」当作唯一配置源，Dashboard 的绑定管理会被接管——表现为 **Settings 里「绑定」区域的「+ 添加」按钮变灰、无法添加 D1/KV**。若你走 Dashboard 配置路线（本方案默认），请勿添加该文件。

## 排错：Settings 里「绑定」的「+ 添加」按钮是灰色 / 绑定列表空了

### 症状
- 「变量和密钥」区块正常，但「绑定」区块的「+ 添加」是灰色、点不动
- 绑定列表是空的（之前绑过的 D1/KV 消失了）

### 根因
仓库里曾存在过 `wrangler.toml` / `wrangler.jsonc`（含 `pages_build_output_dir`）。Cloudflare 检测到后把配置源切换成「配置文件」，Dashboard 绑定界面被只读接管；**那次带配置文件的空部署还会把已绑定的 D1/KV 覆盖清空**。删除文件后，锁定状态仍挂在部署记录上，需要清缓存 + 新部署才能彻底恢复。

### 快速修复（按顺序做，别跳步）
1. **确认仓库已删除 `wrangler.toml` / `wrangler.jsonc`** 并提交到 GitHub（本地删了不算，云端仓库也要删）。
2. **彻底清掉 Dashboard 前端缓存**——这一步最容易被忽略，很多"按钮灰"是缓存的旧状态：
   - 用**隐身 / 无痕窗口**打开 `https://dash.cloudflare.com`，重新登录；
   - 或 Ctrl/Cmd + Shift + R 强制刷新，再不行就退出登录重进。
3. 进入项目 → **Settings → 绑定**，确认「+ 添加」恢复可点。
4. **重新绑定**（之前的已被覆盖，必须重加）：
   - `+ 添加` → **D1 database** → Variable name 填 `DB` → 选你的 D1 数据库 → Save
   - `+ 添加` → **KV namespace** → Variable name 填 `KV` → 选你的 KV → Save（可选）
5. 触发**一次全新部署**让绑定生效——注意不是「Retry deployment」：
   - 向生产分支 push 一个新 commit（改一个字也行），Git 集成会自动创建新部署；
   - 或在 **Deployments** 页点「创建新部署 / Create deployment」。
6. 新部署完成后打开 `*.pages.dev` 验证书签能正常加载。

### 补充说明
- 环境变量（ADMIN_PASSWORD、JWT_SECRET）不受这次影响，加密变量不回显明文属正常。
- 若按上面全部做完「+ 添加」仍是灰色：这是 Cloudflare Dashboard 的平台侧 bug（社区有多起报告，官方曾确认修复过类似问题）。此时**换浏览器 / 换网络**再试，仍不行就去 Cloudflare 提交工单，源码本身无需改动。
- 官方文档原文：*"If you decide that you do not want to use a Wrangler configuration file, you can safely delete it and create a new deployment. Configuration values from your last deployment will still apply and you will be able to edit them from the dashboard."* 注意前提是 **create a new deployment**，Retry 不算。

## 已知限制

- WebDAV 目录列表依赖服务端返回标准 PROPFIND XML，个别非标准实现可能无法列出文件（测试连接与备份仍可用）。
- 浏览器 `bookmarks.html` 导入会提取所有链接，不还原原始多级文件夹结构，统一放入指定文件夹或未分类。
- Tailwind Play CDN 会在浏览器控制台输出一条生产环境提示，不影响功能；如需消除，可自行构建 Tailwind 并替换 CDN（本方案刻意保持零构建）。
