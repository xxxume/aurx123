# Bookmark Hub · 现代化全栈书签管理器

零构建、可直接部署到 Cloudflare Pages 的单页书签管理器。前端使用原生 HTML + Tailwind CDN + Alpine.js CDN + Lucide CDN；后端为 Pages Functions（Web Standards API）；**所有数据存于 WebDAV 上的单个 JSON 文件，无需 D1、无需 KV、无需任何数据库绑定**。

## 项目文件树

```
bookmark-hub/
├── index.html                      # 单页应用：双栏工作台、解锁屏、设置中心、各类弹窗
├── _headers                        # Cloudflare Pages 安全响应头
├── assets/
│   ├── app.js                      # Alpine.js 应用逻辑（API、权限、批量、导入导出）
│   └── style.css                   # 轻量补充样式（滚动条、表单、卡片、动画）
└── functions/
    └── api/
        └── [[route]].js            # 全部后端 API：鉴权、服务端隔离、CRUD、权限、WebDAV 读写、导入导出
```

> 没有 `schema.sql`、没有 `wrangler.toml`、没有 `package.json`——不需要任何数据库或构建配置。

## 核心特性

- **零构建 + 零数据库**：无 `package.json`、无 D1/KV 绑定；构建命令留空、输出目录填 `/` 即可部署。数据全部在一个 WebDAV JSON 文件里。
- **WebDAV 即数据源**：每次请求从 WebDAV 读取 JSON，写操作后原子写回；单 isolate 内串行化读-改-写，避免并发覆盖。文件可直接用任何 WebDAV 客户端下载、编辑、备份。
- **服务端硬隔离**：所有书签在 Pages Functions 中按 JWT/Cookie 与权限矩阵过滤后才下发；锁定目录/标签的结构会展示（带锁标识），但其中内容绝不下发。
- **自动初始化**：首次请求检测 WebDAV 文件不存在时，自动写入示例数据（5 文件夹 / 5 标签 / 10 书签），无需命令行。
- **双栏工作台**：左侧快捷视图 / 文件夹树 / 标签 / 归档回收站 / 站长卡片；右侧吸顶工具栏与分组书签列表。
- **分级权限**：公开、全局访客密码、独立密码、仅管理员四档，支持逐文件夹/标签配置。
- **批量治理**：多选、批量改权限 / 移动 / 归档 / 删除。移动与改权限均通过可视化弹窗点选（文件夹按层级展示、权限用彩色卡片选择），无需手动输入数字 ID 或英文权限码；支持 `bookmarks.html` 与 JSON 导入导出并自动还原文件夹层级。
- **智能导入**：导入 Chrome / Edge 书签时按原文件夹层级自动建目录并归类，无需逐个手动分类；自动去重。
- **链接兼容**：手动添加或导入时，无协议链接（如 `www.example.com`）自动补全为 `https://`，避免点击跳回本站；`javascript:` / `data:` 等危险协议一律拦截。

## 快速开始

默认示例数据包含：5 个文件夹、5 个标签、10 条书签。其中「技术书籍」文件夹的独立解锁密码为 `demo1234`，「私人收藏」为仅管理员可见。

管理员密码由环境变量 `ADMIN_PASSWORD` 决定，登录后点击左下角站长卡片的「管理后台」进入设置中心。

## 5 分钟 GitHub + Cloudflare 部署清单

### 1. 准备 WebDAV（约 1 分钟）

任何一个标准 WebDAV 服务都可以：Nextcloud、ownCloud、坚果云（用**应用密码**）、Box.com、自建 nginx/Apache WebDAV 等。记下三样东西：

- **WebDAV URL**：指向一个**目录**（如 `https://dav.example.com/remote.php/dav/files/user/bookmarks`），或直接指向一个以 `.json` 结尾的**完整文件路径**（如 `.../bookmarks/my-data.json`）。
- **用户名 / 密码**（或应用密码）。匿名可写的服务可留空用户名。

> 若 URL 是目录，程序会在其中读写 `bookmark-hub-data.json`；若 URL 以 `.json` 结尾，则直接把它当作数据文件。确保该目录已存在且有写权限。

### 2. 上传 GitHub（约 1 分钟）

1. GitHub 新建空仓库（Public / Private 均可）。
2. 将本目录**全部文件**（含隐藏的 `_headers`）上传到仓库根目录，保持目录结构不变。
3. 确认 `functions/api/[[route]].js` 路径正确——方括号文件名必须原样保留。
4. **不要**添加 `wrangler.toml`（会导致 Dashboard 绑定管理被接管，虽然本方案已不用绑定，但保持一致更干净）。

### 3. 创建 Pages 项目（约 1 分钟）

1. 浏览器打开 Pages 专属创建页（绕过新版 Workers 流程）：
   `https://dash.cloudflare.com/?to=/:account/pages/new`
   （`:account` 通常自动替换；未跳转就换成地址栏里的账户 ID。）
   或从控制台：Workers & Pages → 创建应用程序 → 找到「**需要使用旧版 Pages 工作流：继续前往 Pages**」链接进入。
2. 选 **Connect to Git** → GitHub → 选刚才的仓库。
3. Build settings：
   - **Framework preset**：None
   - **Build command**：完全留空
   - **Build output directory**：填 `/`
   - **Root directory**：填 `/`
4. 确认页面**没有** "Deploy command" 字段。点击 **Save and Deploy**。

### 4. 配置环境变量（约 1 分钟）

进入项目 → **Settings → Variables and Secrets → Add variable**，添加：

| 变量名 | 必填 | 说明 |
| --- | --- | --- |
| `WEBDAV_URL` | 是 | WebDAV 目录地址，或以 `.json` 结尾的完整文件路径 |
| `WEBDAV_USER` | 否 | WebDAV 用户名（匿名可留空） |
| `WEBDAV_PASS` | 否 | WebDAV 密码 / 应用密码 |
| `ADMIN_PASSWORD` | 是 | 管理员后台登录密码（务必设强密码） |
| `JWT_SECRET` | 是 | 随机长字符串，用于签名 Token；变更后所有会话失效 |

- 生产环境建议全部勾选 **Encrypt**，并同时添加到 **Production** 与 **Preview**。
- `ADMIN_PASSWORD` 与 `JWT_SECRET` **缺一不可**：未配置时登录接口会直接拒绝（不会退化成空密码或可猜测的默认密钥）。`JWT_SECRET` 请用随机长字符串（如 32 位以上字母数字），不要用 `demo1234` 之类可猜值。
- 保存后进入 **Deployments** → **Retry deployment** 让变量生效（环境变量用 Retry 即可，不像绑定那样需要新部署）。

## 上线前安全检查清单

源码内置了以下防护，部署后请逐项确认：

- [ ] `ADMIN_PASSWORD` 已设为**强密码**且勾选 Encrypt；未设置时后台无法登录（安全退化已被阻止）。
- [ ] `JWT_SECRET` 已设为**随机长字符串**；它一旦泄露，攻击者可伪造管理员 Token。变更后所有人需重新登录。
- [ ] 确认 `WEBDAV_URL` 使用 **HTTPS**（Basic 认证的用户名/密码会随请求传输，HTTP 会明文泄露）。
- [ ] 示例数据里的解锁密码 `demo1234`（文件夹「技术书籍」）**上线后请务必在后台改掉或删除该示例文件夹**。
- [ ] `_headers` 已随代码上传（含 CSP、HSTS、X-Frame-Options 等）；若页面样式/图标异常，检查 CSP 是否拦截了 CDN。
- [ ] 权限隔离在服务端完成：未解锁的文件夹（含所有子文件夹）里的书签不会下发到访客，即使直接调用 API 也拿不到。
- [ ] 访客解锁 Token 与管理员 Token 已做 scope 隔离，不能互相冒充。

### 5. 验证（约 1 分钟）

1. 打开 Pages 分配的 `*.pages.dev` 域名，应看到完整书签工作台。
2. 点击左下角站长卡片的管理按钮 → 输入 `ADMIN_PASSWORD` → 进入设置中心。
3. 设置中心 →「数据源」页 → 点「重新检测」，应显示 **WebDAV 已连接** 及延迟。
4. 访客视角：退出登录后，点击「技术书籍」文件夹，输入 `demo1234` 应可解锁。

## 环境变量说明

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `WEBDAV_URL` | 是 | WebDAV 地址；目录或完整 `.json` 文件路径。未设置时所有接口返回明确错误 |
| `WEBDAV_USER` | 否 | 有 Basic 认证时填写 |
| `WEBDAV_PASS` | 否 | 有 Basic 认证时填写；坚果云等需填应用密码 |
| `ADMIN_PASSWORD` | 是 | 管理员后台密码 |
| `JWT_SECRET` | 是 | JWT HMAC 签名密钥（HS256）；建议 32 位以上随机串 |

## 数据存储说明

- **单一 JSON 文件**：结构包含 `folders` / `tags` / `bookmarks`（含 `tag_ids`） / `permissions` / `settings` / `seq`（自增 ID 计数器）。
- **首次自动初始化**：WebDAV 文件不存在时写入示例数据；文件存在则直接读取，绝不覆盖你的数据。
- **备份**：直接用 WebDAV 客户端下载那个 JSON 文件即为完整备份；设置中心的「导出」也可导出本地快照。
- **恢复**：把之前导出的 JSON 改名为 `bookmark-hub-data.json` 上传回 WebDAV 覆盖即可（需保持 `format: bookmark-hub`）。
- **多端一致**：所有写操作都写回 WebDAV，多个浏览器/设备看到的始终是同一份数据。
- **读取缓存**：为加快速度，服务端在内存中缓存 WebDAV 数据（60 秒），写操作会立即写回并刷新缓存（write-through），因此当前设备的保存即时生效。若你在**另一个设备或 WebDAV 客户端**直接改了文件，最多约 60 秒后缓存过期才会反映到本设备；此时刷新页面或等待片刻即可。

## 为什么保存比以前快 / 做好了即时反馈

- 后端对 WebDAV 读取加了内存缓存，连续操作不再每次都远程读取，保存只需一次写入往返。
- 前端保存后直接本地同步设置与权限，不再重复请求全量数据；按钮会显示「保存中…」禁用态，完成后立即弹出「✓ 已保存」提示。
- 若 WebDAV 服务本身延迟很高（跨境、免费网盘），单次写入仍需等待其响应——这是网络固有延迟，属正常现象。

## 权限与隔离说明

- **完全公开**：所有内容对访客可见（权限矩阵失效）。
- **混合权限**（默认）：按权限矩阵逐项判断；锁定目录/标签在侧栏显示锁图标，点击弹出解锁屏，解锁后写入**会话级** HttpOnly Cookie。
- **纯私人**：未登录访客看不到任何书签内容。
- 管理员 JWT 有效期 7 天；**访客解锁为会话级 Cookie（无 Max-Age），关闭浏览器即失效需重新验证**，JWT 本身另设 7 天安全上限。两者均由服务端签名校验，前端无法伪造。
- 解锁密码使用 PBKDF2-SHA256（10 万次迭代 + 随机盐，符合 Cloudflare Workers 对迭代次数 ≤ 100000 的限制）存储。
- **权限向下继承**：父文件夹被锁定（独立密码 / 全局密码 / 仅管理员）时，其**所有子孙文件夹一并锁定**，子文件夹里的书签在服务端直接过滤，不会出现在「全部书签」或未授权访客的任何响应中。访客点子文件夹时沿用祖先密码即可解锁，解锁后整个子树可见；若子文件夹自身被单独设为「仅管理员」，则不会被祖先密码绕过。所有隔离判定均在服务端完成，前端拿不到未授权数据。

## 会话级解锁：关闭标签后需重新验证

- 无论「独立密码」还是「全局访客密码」，解锁态都使用**会话 Cookie**（不写 `Max-Age`），关闭浏览器后 Cookie 自动清除，再次访问需重新输入密码。
- 由于标准浏览器会在**同一浏览器的新标签页之间共享会话 Cookie**，前端额外用 `sessionStorage`（每个标签页独立）做标记：新标签页若发现继承了解锁 Cookie 但没有本标签标记，会自动调用 `/auth/revoke-unlock` 清除解锁态，强制重新验证。因此「关闭标签后重开」也会要求重新输入密码。
- 刷新当前标签页不会丢失解锁态（sessionStorage 仍在）；管理员登录态不受影响，仍是 7 天有效。
- 需要全局退出时，点侧栏「退出登录」会同时清除管理员登录与解锁标记。

## 书签图标样式（大图标 / 小图标 / 纯文字）

- 管理员在 **设置中心 → 站点设置 → 书签图标样式** 中选择，三档：
  - **大图标**：列表视图 44px、卡片视图 56px，醒目大图（默认）。
  - **小图标**：列表 28px、卡片 32px，紧凑排列。
  - **纯文字**：完全不显示 Logo，仅保留标题与文字信息。
- 设置保存在 WebDAV 的 `settings.favicon_mode`，对管理员和所有访客即时生效；旧数据未含该字段时自动按「大图标」处理。

## 排错

### 打开网站提示「WebDAV 未配置」

说明 `WEBDAV_URL` 环境变量没生效。到 Settings → Variables and Secrets 确认变量名拼写（全大写、无空格），保存后 **Retry deployment**。

### 数据源页显示「连接失败」

1. 确认 WebDAV 地址可被公网访问（Cloudflare Workers 从外网请求，无法访问内网/本地地址）。
2. 确认用户名密码正确；坚果云等要用**应用密码**而非登录密码。
3. 确认 URL 指向的目录已存在且有写权限（首次会自动创建数据文件）。
4. 部分服务对 `PROPFIND` 支持不完整——检测连接用的是 PROPFIND；若你的服务不支持但仍能 GET/PUT，可忽略连接状态，直接看书签能否加载。

### 部署日志出现 `Executing user deploy command: npx wrangler deploy`

这是**项目类型选错**：日志出现 "deploy command" 说明项目被创建成了 **Worker**，而 Pages Functions 只能在 **Pages** 项目运行。判断方法：地址栏 `.../pages/view/...` 是 Pages，`.../workers/services/view/...` 是 Worker。按上文「步骤 3」用 Pages 专属链接重建项目即可。

### 「绑定」按钮变灰

本方案**不需要任何绑定**（不用 D1/KV），请忽略「绑定」区，只配置「Variables and Secrets」里的 5 个环境变量即可。

## 已知限制

- WebDAV 连接检测依赖服务端返回标准 PROPFIND 响应；个别非标准实现可能显示"连接失败"，但只要 GET/PUT 可用就不影响实际功能。
- 浏览器 `bookmarks.html` / Chrome 原生 JSON 导入默认会**自动还原多级文件夹结构**并归类，无需逐个手动分类；同名同级的文件夹会自动复用。若关闭「保留浏览器原文件夹结构」开关，则全部平铺放入未分类。重复的 URL 会自动跳过。
- 单 isolate 内写操作已串行化；跨 isolate 的极高频并发写仍可能相互覆盖（个人书签场景几乎不会触发）。
- Tailwind Play CDN 会在浏览器控制台输出一条生产环境提示，不影响功能；本方案刻意保持零构建。
