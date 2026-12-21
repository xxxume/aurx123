/* Bookmark Hub · Alpine.js front-end controller */
(function () {
  'use strict';

  // 默认占位图标与侧栏品牌 logo / 站点 favicon 完全一致：紫色圆角方块 + 白色书签
  var DEFAULT_FAVICON = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#3B49DF"/><g transform="translate(4 4)"><path d="M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" fill="none" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></g></svg>'
  );

  // 手动排序序号比较（文件夹 / 标签 / 书签共用）
  function bySortOrder(a, b) { return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0); }

  function app() {
    return {
      // ---------- 基础状态 ----------
      booting: true,
      siteName: '书签库',
      ownerName: '站长',
      avatar: '',
      isAdmin: false,
      sidebarOpen: false,
      view: 'all',
      folderId: null,
      tagId: null,
      query: '',
      viewMode: 'list',
      sortBy: 'created',
      timeFilter: 'all',
      toast: '',

      // 深色模式
      darkMode: false,

      // 命令面板
      cmdOpen: false,
      cmdQuery: '',
      cmdIndex: 0,

      // 拖拽排序
      dragId: null,

      folders: [],
      tags: [],
      bookmarks: [],
      permissions: [],
      locked: {},
      siteSettings: {},

      quickViews: [
        { key: 'all', label: '全部书签', icon: 'library' },
        { key: 'recent', label: '最近添加', icon: 'clock-3' },
        { key: 'star', label: '星标收藏', icon: 'star' },
        { key: 'later', label: '稍后读', icon: 'bookmark-check' },
        { key: 'script', label: '脚本收藏', icon: 'terminal' },
        { key: 'unfiled', label: '未分类', icon: 'inbox' }
      ],

      // ---------- 弹窗状态 ----------
      showLogin: false,
      loginPassword: '',
      loginError: '',
      loginBusy: false,

      lockedTarget: null,
      unlockPassword: '',
      unlockError: '',
      unlockBusy: false,

      selected: [],
      bookmarkDialog: false,
      editingId: null,
      form: { title: '', url: '', description: '', favicon: '', folder_id: '', tag_ids: [], starred: false, pinned: false, read_later: false, kind: 'link', code: '', lang: 'bash' },
      formError: '',
      metaBusy: false,
      metaMsg: '',
      copyBusy: false,

      simpleDialog: null,
      simpleName: '',
      simpleParent: '',
      simpleColor: '#3B49DF',
      simpleEditingId: null,

      // 文件夹管理（编辑 / 删除）
      folderManage: null,          // 当前正在管理的文件夹对象
      folderManageMode: '',        // 'edit' | 'delete'
      folderManageName: '',
      folderManageParent: '',
      folderManageMoveTo: '',      // 删除时书签转移到哪个文件夹
      folderBusy: false,

      // ---------- 批量操作弹窗 ----------
      bulkDialog: null,
      bulkTargetFolder: '',
      bulkVisibility: 'public',
      bulkPassword: '',
      bulkBusy: false,
      bulkPermOptions: [
        { v: 'public', label: '公开', desc: '所有人可见', dot: 'bg-[#059669]', cls: 'border-[#059669] bg-[#ECFDF5]' },
        { v: 'global_password', label: '全局访客密码', desc: '用站点统一密码解锁', dot: 'bg-[#D97706]', cls: 'border-[#D97706] bg-[#FFFBEB]' },
        { v: 'independent', label: '独立密码', desc: '每条书签单独密码保护', dot: 'bg-[#D97706]', cls: 'border-[#D97706] bg-[#FFFBEB]' },
        { v: 'admin_only', label: '仅管理员', desc: '访客完全不可见', dot: 'bg-[#4B5563]', cls: 'border-[#4B5563] bg-[#F3F4F6]' }
      ],

      // ---------- 设置中心 ----------
      settingsOpen: false,
      settingsTab: 'access',
      settingsNav: [
        { key: 'access', label: '访客与权限', icon: 'shield' },
        { key: 'webdav', label: '数据源', icon: 'cloud' },
        { key: 'bulk', label: '批量与导入', icon: 'layers-3' },
        { key: 'health', label: '数据整理', icon: 'list-checks' },
        { key: 'sort', label: '排序管理', icon: 'arrow-up-down' },
        { key: 'backup', label: '备份与恢复', icon: 'archive-restore' },
        { key: 'site', label: '站点设置', icon: 'palette' }
      ],
      settingsForm: { site_name: '', owner_name: '', owner_avatar: '', access_mode: 'hybrid', global_guest_password: '', favicon_mode: 'large' },
      settingsSaved: false,
      saving: false,
      accessBusy: false,
      _accessBaseline: '',
      permissionRows: [],
      sortBusy: false,
      // 首屏本地快照相关（内部状态，不参与 UI 渲染）
      _sig: '',
      _staleWarned: false,

      dav: { connected: false, status: 0, error: '', latency: 0, target: '', bookmarks: 0, updated_at: '' },
      davBusy: false,
      davMsg: '',
      davMsgOk: true,
      importMsg: '',
      importFileName: '',
      preserveFolders: true,
      // 批量导入脚本
      scriptImportText: '',
      scriptImportFileName: '',
      scriptImportItems: [],
      scriptImportFormat: '',
      scriptImportError: '',
      scriptImportNote: '',
      scriptImportBusy: false,
      scriptImportFolderId: '',
      scriptImportLang: 'bash',
      scriptImportTagIds: [],

      // 自定义确认弹窗（替代原生 confirm）
      confirmState: null,

      // ---------- 扩展功能状态 ----------
      // 去重
      dupLoading: false,
      dupGroups: [],
      dupTotal: 0,
      dupBusy: false,
      // 备份
      backups: [],
      backupBusy: false,
      backupLabel: '',
      restoreBusy: false,
      // bookmarklet
      bookmarklet: '',

      // ---------- 初始化 ----------
      async init() {
        var self = this;
        // 深色模式：优先本地偏好，其次系统偏好
        var savedTheme = null;
        try { savedTheme = localStorage.getItem('bm_dark'); } catch (e) { /* noop */ }
        var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        this.darkMode = savedTheme === null ? !!prefersDark : savedTheme === '1';
        this.applyTheme();

        // 导航状态一旦变化就关闭解锁屏。避免「点了加密文件夹 → 不输密码 → 改点普通文件夹」时
        // 解锁屏仍然盖住内容区。用 watch 兜底，覆盖命令面板等所有间接导航入口。
        // 同时收起移动端侧栏：选完栏目后菜单自动关闭，无需再手动点 X。
        this.$watch('view + "|" + folderId + "|" + tagId + "|" + query', function () {
          self._clearUnlockPrompt();
          self.sidebarOpen = false;
        });

        // 只在「新增了未替换的 <i data-lucide> 节点」时刷新图标。
        // 旧实现每次 DOM 变化（含 x-text 改文本、x-show 改 style）都全文档 querySelector
        // 再调用 createIcons() 全量扫描，Alpine 频繁更新时会造成持续掉帧。
        // 注意 lucide 会把 <i> 换成带 data-lucide 的 <svg>，故这里只认 <i>，避免自触发循环。
        var observer = new MutationObserver(function (records) {
          var need = false;
          for (var i = 0; i < records.length && !need; i++) {
            var nodes = records[i].addedNodes;
            for (var j = 0; j < nodes.length; j++) {
              var n = nodes[j];
              if (n.nodeType !== 1) continue;
              if (n.tagName === 'I' && n.hasAttribute('data-lucide')) { need = true; break; }
              if (n.querySelector && n.querySelector('i[data-lucide]')) { need = true; break; }
            }
          }
          if (!need) return;
          clearTimeout(self._iconTimer);
          self._iconTimer = setTimeout(function () { self.refreshIcons(); }, 30);
        });
        observer.observe(document.body, { childList: true, subtree: true });

        window.addEventListener('keydown', function (e) {
          if ((e.metaKey || e.ctrlKey) && String(e.key).toLowerCase() === 'k') {
            e.preventDefault();
            if (self.cmdOpen) self.cmdOpen = false; else self.openCmd();
          }
          if (self.cmdOpen) {
            if (e.key === 'ArrowDown') { e.preventDefault(); self.cmdMove(1); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); self.cmdMove(-1); }
            else if (e.key === 'Enter') { e.preventDefault(); self.cmdRun(); }
          }
          if (e.key === 'Escape') {
            if (self.confirmState) { self.resolveConfirm(false); return; }
            self.showLogin = false; self.bookmarkDialog = false;
            self.simpleDialog = null; self._clearUnlockPrompt(); self.cmdOpen = false;
          }
        });

        // bookmarklet：可拖拽到书签栏的「一键收藏」脚本
        try {
          var origin = location.origin + location.pathname;
          this.bookmarklet = 'javascript:(function(){var t=encodeURIComponent(document.title),u=encodeURIComponent(location.href);window.open(\'' + origin + '?add=1&url=\'+u+\'&title=\'+t+\'&from=bookmarklet\',\'_blank\');})();';
        } catch (e) { /* noop */ }

        // 处理 bookmarklet 带回的 ?add=1 参数：预填并打开添加弹窗
        try {
          var params = new URLSearchParams(location.search);
          if (params.get('add') === '1' && params.get('url')) {
            this._pendingAdd = { url: params.get('url'), title: params.get('title') || '' };
          }
        } catch (e) { /* noop */ }

        try { await this.load(); }
        catch (e) {
          // 有本地快照时是「同步失败、正在离线展示」，而不是彻底加载失败
          this.toastMsg((this._readSnapshot(this._sig) ? '数据同步失败，正在显示本地缓存：' : '数据加载失败：') + (e.message || '未知错误'));
        }
        this.booting = false;
        this.$nextTick(function () {
          self.refreshIcons();
          if (self._pendingAdd) {
            self.openBookmarkDialog(null);
            self.form.url = self._pendingAdd.url;
            self.form.title = self._pendingAdd.title;
            self._pendingAdd = null;
            self.toastMsg('已带入当前页面，确认后保存');
          }
        });

      },

      applyTheme() {
        if (typeof document === 'undefined') return;
        var root = document.documentElement;
        if (this.darkMode) root.classList.add('dark'); else root.classList.remove('dark');
      },
      toggleDark() {
        this.darkMode = !this.darkMode;
        try { localStorage.setItem('bm_dark', this.darkMode ? '1' : '0'); } catch (e) { /* noop */ }
        this.applyTheme();
      },
      openCmd() {
        this.cmdOpen = true; this.cmdQuery = ''; this.cmdIndex = 0;
        this.$nextTick(function () { if (this.$refs.cmdInput) this.$refs.cmdInput.focus(); }.bind(this));
      },

      refreshIcons() {
        try { if (window.lucide) window.lucide.createIcons(); } catch (e) { /* noop */ }
      },

      toastMsg(msg) {
        this.toast = msg;
        clearTimeout(this._toastTimer);
        var self = this;
        this._toastTimer = setTimeout(function () { self.toast = ''; }, 2600);
      },

      // 自定义确认弹窗：返回 Promise<boolean>，替代丑陋的原生 confirm
      askConfirm(message, opts) {
        var self = this;
        opts = opts || {};
        // 若上一个确认还没处理就又触发，先把旧的以「取消」结束，避免 Promise 永久挂起
        if (this.confirmState) this.resolveConfirm(false);
        return new Promise(function (resolve) {
          self.confirmState = {
            message: message,
            title: opts.title || '',
            confirmText: opts.confirmText || '确定',
            danger: !!opts.danger,
            resolve: resolve
          };
        });
      },
      resolveConfirm(yes) {
        var s = this.confirmState;
        this.confirmState = null;
        if (s && typeof s.resolve === 'function') s.resolve(!!yes);
      },

      // ---------- API ----------
      async api(path, options) {
        options = options || {};
        var res;
        try {
          res = await fetch('/api' + path, {
            method: options.method || 'GET',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: options.body ? JSON.stringify(options.body) : undefined
          });
        } catch (e) {
          throw new Error('网络请求失败');
        }
        var data;
        try { data = await res.json(); }
        catch (e) { throw new Error('服务端响应异常'); }
        if (!res.ok || data.ok === false) {
          if (data.code === 'AUTH_REQUIRED') {
            this.isAdmin = false;
            this.settingsOpen = false;
            this.showLogin = true;
          }
          throw new Error(data.error || '请求失败');
        }
        return data;
      },

      // ---------- 首屏本地快照 ----------
      // 只缓存「服务端按当前身份下发的可见数据」，用于下一首屏立即渲染（秒开）。
      // 指纹必须匹配 /auth/me 确认的身份、访问模式与解锁票据集合，
      // 否则绝不渲染本地数据，避免管理员退出后在访客视角看到管理员专属内容。
      _snapshotKey: 'bm_snapshot_v1',
      _snapshotSig(me) {
        var unlocks = (me && Array.isArray(me.unlocks)) ? me.unlocks.slice().sort().join(',') : '';
        return (me && me.admin ? 'admin' : 'guest') + '|' + ((me && me.mode) || 'hybrid') + '|' + unlocks;
      },
      _readSnapshot(sig) {
        try {
          var raw = localStorage.getItem(this._snapshotKey);
          if (!raw) return null;
          var o = JSON.parse(raw);
          return (o && o.sig === sig && o.data && Array.isArray(o.data.bookmarks)) ? o.data : null;
        } catch (e) { return null; }
      },
      _writeSnapshot(sig, d) {
        try {
          var raw = JSON.stringify({ sig: sig, data: d });
          // localStorage 一般有 5MB 上限，超限时放弃缓存而不是抛错或截断
          if (raw.length > 1500000) { localStorage.removeItem(this._snapshotKey); return; }
          localStorage.setItem(this._snapshotKey, raw);
        } catch (e) { /* 隐私模式 / 配额不足时静默跳过 */ }
      },
      _clearSnapshot() {
        try { localStorage.removeItem(this._snapshotKey); } catch (e) { /* noop */ }
      },

      async load() {
        var me = null;
        try {
          var r = await this.api('/auth/me');
          me = r.me || {};
          this.isAdmin = !!me.admin;
          this.siteName = (me.site && me.site.name) || this.siteName;
          this.ownerName = (me.site && me.site.owner) || this.ownerName;
          this.avatar = (me.site && me.site.avatar) || '';
          // 会话级解锁：Cookie 是会话级的，但同一浏览器新开标签会继承它。
          // 用 sessionStorage（每个标签独立）判定——新标签无标记则主动撤销解锁态，强制重新验证。
          var unlocks = (me && me.unlocks) || [];
          if (unlocks.length && !this._hasUnlockSession()) {
            try { await this.api('/auth/revoke-unlock', { method: 'POST' }); } catch (e) { /* noop */ }
            me.unlocks = [];
          }
        } catch (e) { /* 未登录时保持默认 */ }
        this._sig = this._snapshotSig(me);
        // 身份已由服务端确认后，先用本地快照撤掉启动遮罩，再异步用最新数据覆盖
        var snap = this._readSnapshot(this._sig);
        if (snap) {
          this.applyData(snap);
          this.booting = false;
        }
        await this.loadData();
      },

      // sessionStorage 兼容处理（隐私模式下可能抛错）
      _hasUnlockSession() {
        try { return sessionStorage.getItem('bm_unlock_session') === '1'; }
        catch (e) { return true; } // 无法访问时退回宽松策略，避免反复撤销
      },
      _setUnlockSession() {
        try { sessionStorage.setItem('bm_unlock_session', '1'); } catch (e) { /* noop */ }
      },
      _clearUnlockSession() {
        try { sessionStorage.removeItem('bm_unlock_session'); } catch (e) { /* noop */ }
      },

      async loadData() {
        var r = await this.api(this.isAdmin ? '/admin/all' : '/bootstrap');
        this.applyData(r.data);
        this._writeSnapshot(this._sig, r.data);
        // 服务端后台刷新 WebDAV 失败时会带 stale 标记：明确告知用户看到的是缓存，
        // 避免误以为数据最新或保存已生效；只提示一次，恢复后自动重置。
        if (r.data.stale) {
          if (!this._staleWarned) {
            this._staleWarned = true;
            this.toastMsg('数据源刷新失败，当前显示缓存数据，保存可能受影响');
          }
        } else this._staleWarned = false;
      },

      applyData(d) {
        this._invalidatePermCache();
        // 侧栏、权限矩阵、排序管理等所有引用都直接使用手动排序后的顺序
        this.folders = (d.folders || []).slice().sort(bySortOrder);
        this.tags = (d.tags || []).slice().sort(bySortOrder);
        this.bookmarks = d.bookmarks || [];
        this.permissions = d.permissions || [];
        this.locked = d.locked || {};
        this.siteSettings = d.settings || {};
        var s = d.settings || {};
        this.siteName = s.name || s.site_name || this.siteName;
        this.ownerName = s.owner || s.owner_name || this.ownerName;
        this.avatar = s.avatar || s.owner_avatar || '';
        if (typeof document !== 'undefined') document.title = (this.siteName || '书签库') + ' · 书签库';

        if (this.isAdmin) {
          this.settingsForm = {
            site_name: s.site_name || s.name || '',
            owner_name: s.owner_name || s.owner || '',
            owner_avatar: s.owner_avatar || s.avatar || '',
            access_mode: s.access_mode || 'hybrid',
            global_guest_password: '',
            favicon_mode: s.favicon_mode || 'large'
          };
          var pm = {};
          for (var i = 0; i < this.permissions.length; i++) pm[this.permissions[i].target_type + ':' + this.permissions[i].target_id] = this.permissions[i];
          var rows = [];
          this.folders.forEach(function (f) {
            rows.push({ type: 'folder', id: f.id, name: f.name, visibility: (pm['folder:' + f.id] || {}).visibility || 'public', password: '', dirty: false });
          });
          this.tags.forEach(function (t) {
            rows.push({ type: 'tag', id: t.id, name: '#' + t.name, visibility: (pm['tag:' + t.id] || {}).visibility || 'public', password: '', dirty: false });
          });
          this.permissionRows = rows;
          this._accessBaseline = this._accessSnapshot();
        }
      },

      // ---------- 计算属性 ----------
      // 访客与权限页：统一编辑、一次性保存
      _accessSnapshot() {
        var f = this.settingsForm;
        return JSON.stringify({
          site_name: f.site_name, owner_name: f.owner_name, owner_avatar: f.owner_avatar,
          access_mode: f.access_mode, favicon_mode: f.favicon_mode
        });
      },
      get accessDirty() {
        if (!this._accessBaseline) return false;
        return this._accessSnapshot() !== this._accessBaseline || !!this.settingsForm.global_guest_password;
      },
      get dirtyPermCount() {
        return this.permissionRows.filter(function (r) { return r.dirty; }).length;
      },
      get accessChangeCount() {
        return this.dirtyPermCount + (this.accessDirty ? 1 : 0);
      },
      get faviconMode() {
        var m = (this.siteSettings && this.siteSettings.favicon_mode)
          || (this.settingsForm && this.settingsForm.favicon_mode) || 'large';
        return ['large', 'small', 'none'].indexOf(m) >= 0 ? m : 'large';
      },
      // 批量导入脚本时，若目标文件夹（含祖先）受保护，导入前给出明确提示，
      // 避免导入后列表出现「密码保护」徽章却不知来源。
      get scriptImportFolderPerm() {
        if (!this.scriptImportFolderId) return '';
        var info = this.permInfo({ id: null, folder_id: Number(this.scriptImportFolderId) });
        if (info.visibility === 'public') return '';
        var what = info.visibility === 'admin_only' ? '仅管理员可见' : '已开启密码保护';
        return '注意：' + info.source + what + '，导入的脚本会继承该权限，访客需解锁后才能查看或复制。如不需要保护，请改选「未分类」或公开文件夹。';
      },
      get counts() {
        var c = { all: 0, recent: 0, star: 0, later: 0, script: 0, unfiled: 0, archive: 0, trash: 0 };
        var self = this;
        this.bookmarks.forEach(function (b) {
          if (b.trashed) { c.trash++; return; }
          if (b.archived) { c.archive++; return; }
          // 脚本只在「脚本收藏」里统计，其余栏目与网页书签完全分开
          if (b.kind === 'script') { c.script++; return; }
          c.all++;
          if (self.daysAgo(b.created_at) <= 7) c.recent++;
          if (b.starred) c.star++;
          if (b.read_later) c.later++;
          if (!b.folder_id) c.unfiled++;
        });
        return c;
      },

      get folderCounts() {
        // 文件夹视图会连同其中的脚本一起显示，计数需与列表一致
        var m = {};
        this.bookmarks.forEach(function (b) {
          if (b.archived || b.trashed || !b.folder_id) return;
          m[b.folder_id] = (m[b.folder_id] || 0) + 1;
        });
        return m;
      },

      // 批量治理表格只列网页书签；脚本统一在「脚本收藏」中管理
      get allBookmarks() {
        return this.bookmarks.filter(function (b) { return b.kind !== 'script'; });
      },

      // 排序管理：文件夹按同级分组（组内按 sort_order），标签为平级列表
      get sortFolderGroups() {
        var groups = [];
        var seen = {};
        var self = this;
        this.folders.slice().sort(function (a, b) {
          return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0);
        }).forEach(function (f) {
          var pid = f.parent_id || null;
          var key = pid === null ? 'root' : String(pid);
          var g = seen[key];
          if (!g) {
            var pf = pid === null ? null : self.folders.find(function (x) { return x.id === pid; });
            g = { key: key, label: pf ? pf.name : '顶层文件夹', items: [] };
            seen[key] = g;
            groups.push(g);
          }
          g.items.push(f);
        });
        return groups;
      },
      get sortTagList() {
        return this.tags.slice().sort(function (a, b) {
          return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0);
        });
      },

      get flatFolders() {
        var out = [];
        var counts = this.folderCounts;
        var self = this;
        var walk = function (parent, depth) {
          self.folders.filter(function (f) { return (f.parent_id || null) === parent; })
            .sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); })
            .forEach(function (f) {
              out.push({ id: f.id, name: f.name, icon: f.icon, parent_id: f.parent_id, depth: depth, count: counts[f.id] || 0, locked: !!self.locked['folder:' + f.id] });
              walk(f.id, depth + 1);
            });
        };
        walk(null, 0);
        return out;
      },

      get currentTitle() {
        var fid = this.folderId, tid = this.tagId;
        switch (this.view) {
          case 'folder':
            var f = this.folders.find(function (x) { return x.id === fid; });
            return f ? f.name : '文件夹';
          case 'tag':
            var t = this.tags.find(function (x) { return x.id === tid; });
            return t ? '#' + t.name : '标签';
          case 'star': return '星标收藏';
          case 'later': return '稍后读';
          case 'script': return '脚本收藏';
          case 'recent': return '最近添加';
          case 'unfiled': return '未分类';
          case 'archive': return '归档';
          case 'trash': return '回收站';
          default: return '全部书签';
        }
      },

      get visibleList() {
        var self = this;
        var scriptView = this.view === 'script';
        // 分类视图按 folder_id / tag_ids 自然带上脚本（脚本可指定文件夹与标签）；
        // 归档 / 回收站属于数据治理视图，也列出脚本以便恢复或彻底删除。
        // 「全部书签 / 最近添加 / 星标 / 稍后读 / 未分类」仍保持脚本与网页书签分离。
        var mixedViews = ['folder', 'tag', 'archive', 'trash'];
        var mixedView = mixedViews.indexOf(this.view) >= 0;
        var list = this.bookmarks.filter(function (b) {
          var isScript = b.kind === 'script';
          // 「脚本收藏」只显示脚本；其余视图仅分类/治理视图允许混入脚本
          if (scriptView ? !isScript : (isScript && !mixedView)) return false;
          var active = !b.archived && !b.trashed;
          switch (self.view) {
            case 'recent': return active && self.daysAgo(b.created_at) <= 7;
            case 'star': return active && !!b.starred;
            case 'later': return active && !!b.read_later;
            case 'script': return active;
            case 'unfiled': return active && !b.folder_id;
            case 'folder': return active && self.folderIdsIn(self.folderId).indexOf(b.folder_id) >= 0;
            case 'tag': return active && (b.tag_ids || []).indexOf(self.tagId) >= 0;
            case 'archive': return !!b.archived && !b.trashed;
            case 'trash': return !!b.trashed;
            default: return active;
          }
        });
        // 时间范围筛选
        if (this.timeFilter !== 'all') {
          var maxDays = { today: 1, week: 7, month: 30 }[this.timeFilter] || 0;
          if (maxDays) list = list.filter(function (b) { return self.daysAgo(b.created_at) <= maxDays; });
        }
        // 搜索语法：tag:名称 / domain:域名 / is:star|later|dead|unfiled，其余为普通关键词
        var raw = String(this.query || '').trim();
        if (raw) {
          var terms = [];
          var tokenRe = /(\S+):("[^"]*"|\S+)|"([^"]*)"|(\S+)/g;
          var m;
          while ((m = tokenRe.exec(raw))) {
            if (m[1]) {
              var key = m[1].toLowerCase(), val = String(m[2] || '').replace(/^"|"$/g, '').toLowerCase();
              terms.push({ field: key, value: val });
            } else {
              terms.push({ field: '', value: String(m[3] || m[4] || '').toLowerCase() });
            }
          }
          list = list.filter(function (b) {
            return terms.every(function (t) {
              if (t.field === 'tag') {
                return (b.tag_ids || []).some(function (id) { return String(self.tagName(id)).toLowerCase().indexOf(t.value) >= 0; });
              }
              if (t.field === 'domain') return String(b.domain || '').toLowerCase().indexOf(t.value) >= 0;
              if (t.field === 'is') {
                if (t.value === 'star') return !!b.starred;
                if (t.value === 'later') return !!b.read_later;
                if (t.value === 'script') return b.kind === 'script';
                if (t.value === 'link') return b.kind !== 'script';
                if (t.value === 'unfiled') return !b.folder_id;
                return true;
              }
              if (t.field === 'folder') return String(self.folderName(b.folder_id)).toLowerCase().indexOf(t.value) >= 0;
              if (t.field === 'lang') return String(b.lang || '').toLowerCase().indexOf(t.value) >= 0;
              // 普通关键词也搜索脚本文本与语言标签，实现"存着方便查找"
              return [b.title, b.url, b.description, b.domain, b.code, b.lang].some(function (v) { return String(v || '').toLowerCase().indexOf(t.value) >= 0; });
            });
          });
        }
        return list.sort(function (a, b) {
          if (self.sortBy === 'title') return String(a.title).localeCompare(String(b.title));
          if (self.sortBy === 'domain') return String(a.domain || '').localeCompare(String(b.domain || ''));
          if (self.sortBy === 'custom') return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0);
          return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
        });
      },

      get groups() {
        var out = [
          { key: 'pinned', label: '置顶', items: [] },
          { key: 'today', label: '今天', items: [] },
          { key: 'week', label: '七天内', items: [] },
          { key: 'older', label: '更早', items: [] }
        ];
        this.visibleList.forEach(function (b) {
          if (b.pinned) { out[0].items.push(b); return; }
          var d = this.daysAgo(b.created_at);
          if (d <= 1) out[1].items.push(b);
          else if (d <= 7) out[2].items.push(b);
          else out[3].items.push(b);
        }, this);
        return out;
      },

      // ---------- 视图操作 ----------
      // 统一关闭解锁屏并清空密码/错误，供所有导航入口与 watch 调用
      _clearUnlockPrompt() {
        if (!this.lockedTarget) return;
        this.lockedTarget = null;
        this.unlockPassword = '';
        this.unlockError = '';
      },
      selectView(key) {
        this._clearUnlockPrompt();
        this.sidebarOpen = false;
        this.view = key; this.folderId = null; this.tagId = null; this.query = '';
        this.selected = [];
      },
      selectFolder(id) {
        this._clearUnlockPrompt();
        // 移动端选中栏目后自动收起菜单；加密文件夹弹解锁屏时也需要让内容区可见
        this.sidebarOpen = false;
        if (this.locked['folder:' + id]) {
          var fp = this.permissions.find(function (x) { return x.target_type === 'folder' && x.target_id === id; });
          if (fp && fp.visibility === 'admin_only') { this.loginError = ''; this.showLogin = true; return; }
          var f = this.folders.find(function (x) { return x.id === id; });
          this.lockedTarget = { type: 'folder', id: id, name: f ? f.name : '此文件夹' };
          this.unlockPassword = ''; this.unlockError = '';
          return;
        }
        this.view = 'folder'; this.folderId = id; this.tagId = null; this.query = ''; this.selected = [];
      },
      selectTag(id) {
        this._clearUnlockPrompt();
        this.sidebarOpen = false;
        if (this.locked['tag:' + id]) {
          var tp = this.permissions.find(function (x) { return x.target_type === 'tag' && x.target_id === id; });
          if (tp && tp.visibility === 'admin_only') { this.loginError = ''; this.showLogin = true; return; }
          var t = this.tags.find(function (x) { return x.id === id; });
          this.lockedTarget = { type: 'tag', id: id, name: t ? '#' + t.name : '此标签' };
          this.unlockPassword = ''; this.unlockError = '';
          return;
        }
        this.view = 'tag'; this.tagId = id; this.folderId = null; this.query = ''; this.selected = [];
      },
      onSearch() { this._clearUnlockPrompt(); this.selected = []; },
      folderIdsIn(id) {
        var out = [id];
        var changed = true;
        while (changed) {
          changed = false;
          for (var i = 0; i < this.folders.length; i++) {
            var f = this.folders[i];
            if (f.parent_id && out.indexOf(f.parent_id) >= 0 && out.indexOf(f.id) < 0) { out.push(f.id); changed = true; }
          }
        }
        return out;
      },
      toggleSelect(id, e, list) {
        var source = list || this.visibleList;
        // Shift 连选：以上次点击项为锚点，按当前列表顺序批量选中区间
        if (e && e.shiftKey && this._lastSelectId != null) {
          var ids = source.map(function (b) { return b.id; });
          var a = ids.indexOf(this._lastSelectId), z = ids.indexOf(id);
          if (a >= 0 && z >= 0) {
            var lo = Math.min(a, z), hi = Math.max(a, z);
            var add = ids.slice(lo, hi + 1);
            var set = new Set(this.selected.concat(add));
            this.selected = Array.from(set);
            return;
          }
        }
        var i = this.selected.indexOf(id);
        if (i >= 0) this.selected.splice(i, 1); else this.selected.push(id);
        this._lastSelectId = id;
      },
      toggleSelectAll(e, list) {
        var checked = e.target.checked;
        var source = list || this.visibleList;
        this.selected = checked ? source.map(function (b) { return b.id; }) : [];
        this._lastSelectId = null;
      },
      // 悬浮栏「全选当前」：把当前视图可见项全部纳入选择
      selectAllVisible() {
        var ids = this.visibleList.map(function (b) { return b.id; });
        var set = new Set(this.selected.concat(ids));
        this.selected = Array.from(set);
        this.toastMsg('已选中当前视图 ' + ids.length + ' 项');
      },

      // ---------- 展示辅助 ----------
      // 纵深防御：拦截 javascript:/data:/vbscript: 等危险协议，避免 XSS；
      // 兼容历史数据中不带协议的链接（如 www.example.com），自动补全 https://，
      // 否则会被浏览器当成相对路径，点击后跳回本站。
      safeUrl(u) {
        var s = String(u == null ? '' : u).trim();
        if (!s) return '#';
        if (/^(javascript|data|vbscript|file|blob):/i.test(s)) return '#';
        if (/^https?:\/\//i.test(s)) return s;
        if (/^\/\//.test(s)) return 'https:' + s;
        return 'https://' + s.replace(/^\/+/, '');
      },
      // 站点 origin：优先用书签 URL 推导，其次用后端下发的 domain
      _siteOrigin(b) {
        try {
          var u = new URL(b.url || '');
          if (/^https?:$/.test(u.protocol)) return u.origin;
        } catch (e) { /* noop */ }
        return b && b.domain ? 'https://' + b.domain : '';
      },
      favicon(b) {
        var f = String((b && b.favicon) || '').trim();
        if (/^https?:\/\//i.test(f) || /^data:image\//i.test(f)) return f;
        var origin = this._siteOrigin(b);
        // 相对路径 / 协议相对 URL 也补全，避免历史上被直接忽略
        if (f && origin) {
          if (/^\/\//.test(f)) return 'https:' + f;
          if (/^\//.test(f)) return origin + f;
          if (!/^[a-z][a-z0-9+.-]*:/i.test(f)) return origin + '/' + f;
        }
        // 不再依赖 Google s2 服务（国内不可达），直接取站点根 favicon.ico
        return origin ? origin + '/favicon.ico' : DEFAULT_FAVICON;
      },
      onFaviconError(e, b) {
        var el = e.target;
        var origin = this._siteOrigin(b);
        var fallback = origin ? origin + '/favicon.ico' : '';
        // 第一次失败先试站点根 favicon.ico，保留 onerror 供最后一次回退到 logo
        if (fallback && String(el.src).indexOf(fallback) === -1) {
          el.src = fallback;
          return;
        }
        el.onerror = null;
        el.src = DEFAULT_FAVICON;
      },
      tagColor(id) { var t = this.tags.find(function (x) { return x.id === id; }); return t ? t.color : '#3B49DF'; },
      tagName(id) { var t = this.tags.find(function (x) { return x.id === id; }); return t ? t.name : ''; },
      tagCount(id) {
        // 标签视图会显示带该标签的脚本，计数需与列表一致
        return this.bookmarks.filter(function (b) { return !b.archived && !b.trashed && (b.tag_ids || []).indexOf(id) >= 0; }).length;
      },
      hexA(hex, a) {
        var h = String(hex || '#3B49DF').replace('#', '');
        if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
        var r = parseInt(h.slice(0, 2), 16) || 59;
        var g = parseInt(h.slice(2, 4), 16) || 73;
        var b = parseInt(h.slice(4, 6), 16) || 223;
        return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')';
      },
      // 计算条目的「有效权限」及来源说明，供权限徽章使用。
      // 与服务端隔离规则对齐：条目自身权限 > 沿文件夹 parent 链向上最近的非公开权限。
      // 未分类条目不参与继承；target_id 统一转数值比较，避免字符串/数字不一致导致误判。
      // Alpine 每次刷新表达式都会调用多次 permInfo，故结果按 (id, folder_id) 懒缓存；
      // 权限/文件夹/书签结构变化时由 _invalidatePermCache() 主动清空。
      _permCache: null,
      _invalidatePermCache() { this._permCache = null; },
      permInfo(b) {
        // 权限/文件夹数组被整体替换时自动失效，作为显式失效之外的兜底。
        if (!this._permCache || this._permCachePerms !== this.permissions || this._permCacheFolders !== this.folders) {
          this._permCache = {};
          this._permCachePerms = this.permissions;
          this._permCacheFolders = this.folders;
        }
        var key = String(b.id) + '|' + String(b.folder_id || '');
        var hit = this._permCache[key];
        if (hit) return hit;
        var out = this._computePermInfo(b);
        this._permCache[key] = out;
        return out;
      },
      _computePermInfo(b) {
        var perms = this.permissions || [];
        var folders = this.folders || [];
        var find = function (type, id) {
          if (id === null || id === undefined || id === '') return null;
          return perms.find(function (x) {
            return x.target_type === type && Number(x.target_id) === Number(id);
          }) || null;
        };
        var mk = function (visibility, source) {
          var label = visibility === 'global_password' ? '全局访客密码'
            : visibility === 'independent' ? '独立密码'
            : visibility === 'admin_only' ? '仅管理员可见' : '';
          var origin = source === '此条目' ? '此条目单独设置了' : (source ? '继承自' + source + '的' : '');
          var effect = visibility === 'admin_only' ? '；访客不可见' : '；访客需输入密码解锁后才能查看或复制';
          return { visibility: visibility, source: source, title: label ? origin + label + effect : '' };
        };
        var own = find('bookmark', b.id);
        if (own && own.visibility !== 'public') return mk(own.visibility, '此条目');
        var cursor = b.folder_id;
        var guard = 0;
        while (cursor !== null && cursor !== undefined && cursor !== '' && guard++ < 100) {
          var fp = find('folder', cursor);
          if (fp && fp.visibility !== 'public') {
            var f = folders.find(function (x) { return Number(x.id) === Number(cursor); });
            return mk(fp.visibility, '文件夹「' + (f ? f.name : cursor) + '」');
          }
          var cur = folders.find(function (x) { return Number(x.id) === Number(cursor); });
          cursor = cur && cur.parent_id ? cur.parent_id : null;
        }
        return { visibility: 'public', source: '', title: '' };
      },
      permOf(b) { return this.permInfo(b).visibility; },
      folderName(id) { var f = this.folders.find(function (x) { return x.id === id; }); return f ? f.name : '未分类'; },
      daysAgo(ts) {
        if (!ts) return 99999;
        var s = String(ts).replace(' ', 'T');
        if (!/[Zz]|[+-]\d{2}:?\d{2}$/.test(s)) s += 'Z';
        var t = new Date(s).getTime();
        if (!isFinite(t)) return 99999;
        return (Date.now() - t) / 86400000;
      },
      relativeTime(ts) {
        var d = this.daysAgo(ts);
        if (d > 90000) return '';
        if (d < 1 / 24) return Math.max(1, Math.floor(d * 1440)) + ' 分钟前';
        if (d < 1) return Math.floor(d * 24) + ' 小时前';
        if (d < 30) return Math.floor(d) + ' 天前';
        return new Date(String(ts).replace(' ', 'T')).toLocaleDateString('zh-CN');
      },

      // ---------- 认证 ----------
      async doLogin() {
        this.loginBusy = true; this.loginError = '';
        try {
          await this.api('/auth/login', { method: 'POST', body: { password: this.loginPassword } });
          this.showLogin = false; this.loginPassword = '';
          await this.load();
          this.toastMsg('登录成功，已进入管理模式');
        } catch (e) { this.loginError = e.message; }
        finally { this.loginBusy = false; }
      },
      async logout() {
        try { await this.api('/auth/logout', { method: 'POST' }); } catch (e) { /* noop */ }
        this._clearUnlockSession();
        this._clearSnapshot();
        this.isAdmin = false; this.settingsOpen = false; this.selected = [];
        await this.load();
        this.toastMsg('已退出登录');
      },
      async doUnlock() {
        var target = this.lockedTarget;
        if (!target) return;
        this.unlockBusy = true; this.unlockError = '';
        try {
          await this.api('/auth/unlock', {
            method: 'POST',
            body: { type: target.type, id: target.id, password: this.unlockPassword }
          });
          this._setUnlockSession();
          // 仅在仍是同一次解锁时收尾，避免打断用户中途新开的解锁屏
          if (this.lockedTarget === target) {
            this._clearUnlockPrompt();
            var navBefore = this.view + '|' + this.folderId + '|' + this.tagId + '|' + this.query;
            await this.loadData();
            // 兜底：若服务端/isolate 缓存尚未刷新，强制清掉该目标的前端锁标记，
            // 避免刚解锁成功又立刻弹回密码框。
            var targetKey = target.type + ':' + target.id;
            if (this.locked && this.locked[targetKey]) {
              var freshLocked = {};
              for (var k in this.locked) if (k !== targetKey) freshLocked[k] = this.locked[k];
              this.locked = freshLocked;
            }
            // 解锁成功后直接进入目标文件夹/标签，省去再点一次；
            // 若 loadData 期间用户已切走则不覆盖其导航。
            if (!this.lockedTarget && navBefore === this.view + '|' + this.folderId + '|' + this.tagId + '|' + this.query) {
              if (target.type === 'folder') this.selectFolder(target.id);
              else if (target.type === 'tag') this.selectTag(target.id);
            }
          }
          this.toastMsg('解锁成功');
        } catch (e) { this.unlockError = e.message; }
        finally { this.unlockBusy = false; }
      },

      // ---------- 书签 CRUD ----------
      openBookmarkDialog(b, type) {
        this.editingId = b ? b.id : null;
        var isScript = b ? b.kind === 'script' : type === 'script';
        this.form = {
          title: b ? b.title : '', url: b ? b.url : '', description: b ? b.description : '',
          favicon: b ? b.favicon : '', folder_id: b && b.folder_id ? b.folder_id : '',
          tag_ids: b ? (b.tag_ids || []).slice() : [], starred: b ? !!b.starred : false,
          pinned: b ? !!b.pinned : false, read_later: b ? !!b.read_later : false,
          kind: isScript ? 'script' : 'link', code: b ? (b.code || '') : '', lang: b ? (b.lang || 'bash') : 'bash'
        };
        this.formError = ''; this.metaMsg = '';
        this.bookmarkDialog = true;
      },
      toggleFormTag(id) {
        var i = this.form.tag_ids.indexOf(id);
        if (i >= 0) this.form.tag_ids.splice(i, 1); else this.form.tag_ids.push(id);
      },
      async saveBookmark() {
        this.formError = '';
        var isScript = this.form.kind === 'script';
        if (!this.form.title.trim()) { this.formError = '标题不能为空'; return; }
        if (isScript && !this.form.code.trim()) { this.formError = '脚本内容不能为空'; return; }
        var data = {
          id: this.editingId || null, title: this.form.title,
          description: this.form.description,
          folder_id: this.form.folder_id || null, tag_ids: this.form.tag_ids,
          starred: this.form.starred, pinned: this.form.pinned, read_later: this.form.read_later,
          kind: this.form.kind
        };
        if (isScript) {
          data.code = this.form.code;
          data.lang = this.form.lang || 'bash';
        } else {
          if (!this.form.url.trim()) { this.formError = '链接不能为空'; return; }
          data.url = this.form.url;
          data.favicon = this.form.favicon;
        }
        var payload = { op: this.editingId ? 'update' : 'create', kind: 'bookmark', data: data };
        try {
          var r = await this.api('/admin/mutate', { method: 'POST', body: payload });
          this.bookmarkDialog = false;
          // 用后端回传的条目做增量更新，省掉一次全量 /admin/all 和整列表 DOM 重建。
          if (r && r.item && this.isAdmin) {
            var idx = this.bookmarks.findIndex(function (x) { return x.id === r.item.id; });
            if (idx >= 0) this.bookmarks.splice(idx, 1, r.item);
            else this.bookmarks.push(r.item);
            this._invalidatePermCache();
          } else {
            await this.loadData();
          }
          this.toastMsg(this.editingId ? (isScript ? '脚本已更新' : '书签已更新') : (isScript ? '脚本已添加' : '书签已添加'));
        } catch (e) { this.formError = e.message; }
      },
      // 复制脚本文本到剪贴板（仅复制，绝不执行）
      async copyScript(b) {
        var text = b.code || '';
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
            this.toastMsg('脚本已复制，可直接粘贴使用');
          } else {
            var ta = document.createElement('textarea');
            ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
            document.body.appendChild(ta); ta.select();
            document.execCommand('copy'); document.body.removeChild(ta);
            this.toastMsg('脚本已复制');
          }
        } catch (e) { this.toastMsg('复制失败，请手动选中'); }
      },
      async removeBookmark(b) {
        if (!await this.askConfirm('确定删除「' + b.title + '」？将移入回收站，可在回收站中恢复。', { danger: true, title: '删除书签', confirmText: '确认删除' })) return;
        try {
          // 软删除：与批量删除一致地打 trashed 标记，保证提示中的「可在回收站中恢复」真实有效
          await this.api('/admin/bulk', { method: 'POST', body: { ids: [b.id], action: 'delete' } });
          await this.loadData();
          this.toastMsg('已移入回收站');
        } catch (e) { this.toastMsg(e.message); }
      },
      async restoreBookmark(b) {
        try {
          await this.api('/admin/bulk', { method: 'POST', body: { ids: [b.id], action: 'restore' } });
          await this.loadData();
          this.toastMsg(b.archived ? '已恢复（归档中）' : '已恢复');
        } catch (e) { this.toastMsg(e.message); }
      },
      async unarchiveBookmark(b) {
        try {
          await this.api('/admin/bulk', { method: 'POST', body: { ids: [b.id], action: 'unarchive' } });
          await this.loadData();
          this.toastMsg('已取消归档');
        } catch (e) { this.toastMsg(e.message); }
      },
      async purgeBookmark(b) {
        if (!await this.askConfirm('确定彻底删除「' + b.title + '」？此操作不可恢复。', { danger: true, title: '彻底删除', confirmText: '永久删除' })) return;
        try {
          await this.api('/admin/bulk', { method: 'POST', body: { ids: [b.id], action: 'purge' } });
          await this.loadData();
          this.toastMsg('已彻底删除');
        } catch (e) { this.toastMsg(e.message); }
      },
      async toggleStar(b) {
        try {
          await this.api('/admin/mutate', { method: 'POST', body: { op: 'update', kind: 'bookmark', data: { id: b.id, starred: !b.starred } } });
          b.starred = !b.starred;
        } catch (e) { this.toastMsg(e.message); }
      },
      async toggleLater(b) {
        try {
          await this.api('/admin/mutate', { method: 'POST', body: { op: 'update', kind: 'bookmark', data: { id: b.id, read_later: !b.read_later } } });
          b.read_later = !b.read_later;
          this.toastMsg(b.read_later ? '已加入稍后读' : '已移出稍后读');
        } catch (e) { this.toastMsg(e.message); }
      },

      // ---------- 元信息抓取 ----------
      async fetchMeta() {
        if (this.metaBusy) return;
        var url = String(this.form.url || '').trim();
        if (!url) { this.metaMsg = '请先填写 URL'; return; }
        this.metaBusy = true; this.metaMsg = '正在抓取…';
        try {
          var r = await this.api('/admin/fetch-meta', { method: 'POST', body: { url: url } });
          var filled = 0;
          if (r.title && !this.form.title) { this.form.title = r.title; filled++; }
          if (r.description && !this.form.description) { this.form.description = r.description; filled++; }
          if (r.favicon && !this.form.favicon) { this.form.favicon = r.favicon; filled++; }
          this.metaMsg = filled ? ('已自动填充 ' + filled + ' 项') : '已抓取，但无更多信息可填';
        } catch (e) { this.metaMsg = '抓取失败：' + e.message; }
        finally { this.metaBusy = false; }
      },

      // ---------- 重复检测与合并 ----------
      async loadDuplicates() {
        this.dupLoading = true;
        try {
          var r = await this.api('/admin/duplicates');
          this.dupGroups = r.groups || [];
          this.dupTotal = r.total || 0;
        } catch (e) { this.toastMsg(e.message); }
        finally { this.dupLoading = false; }
      },
      async mergeGroup(group) {
        if (this.dupBusy) return;
        if (!await this.askConfirm('保留第一条，合并其余 ' + (group.count - 1) + ' 条重复书签？标签与访问数会合并。', { title: '合并重复书签', confirmText: '确认合并' })) return;
        this.dupBusy = true;
        try {
          var ids = group.items.map(function (x) { return x.id; });
          await this.api('/admin/dedupe', { method: 'POST', body: { keep: ids[0], ids: ids.slice(1) } });
          await this.loadData();
          await this.loadDuplicates();
          this.toastMsg('已合并 ' + (ids.length - 1) + ' 条重复');
        } catch (e) { this.toastMsg(e.message); }
        finally { this.dupBusy = false; }
      },

      // ---------- 备份与恢复 ----------
      async loadBackups() {
        this.backupBusy = true;
        try {
          var r = await this.api('/admin/backups');
          this.backups = r.items || [];
        } catch (e) { this.toastMsg(e.message); }
        finally { this.backupBusy = false; }
      },
      async createBackup() {
        if (this.backupBusy) return;
        this.backupBusy = true;
        try {
          var r = await this.api('/admin/backup-create', { method: 'POST', body: { label: this.backupLabel } });
          this.backupLabel = '';
          await this.loadBackups();
          this.toastMsg('备份已创建（保留最近 ' + r.count + ' 份）');
        } catch (e) { this.toastMsg('备份失败：' + e.message); }
        finally { this.backupBusy = false; }
      },
      async restoreBackup(item) {
        if (this.restoreBusy) return;
        if (!await this.askConfirm('确定恢复到此备份？当前数据会被覆盖（建议先创建一份备份）。', { danger: true, title: '恢复备份', confirmText: '确认恢复' })) return;
        this.restoreBusy = true;
        try {
          var r = await this.api('/admin/backup-restore', { method: 'POST', body: { id: item.id } });
          await this.loadData();
          this.toastMsg('已恢复 ' + r.restored + ' 条书签');
        } catch (e) { this.toastMsg('恢复失败：' + e.message); }
        finally { this.restoreBusy = false; }
      },

      // ---------- 文件夹 / 标签手动排序 ----------
      // 文件夹只在同一个 parent_id 分组内上下移动，不会改变层级；标签为平级列表。
      // 一次请求提交整组新序号，只产生一次 WebDAV 写入。
      async moveTaxonomy(kind, id, dir) {
        if (this.sortBusy) return;
        var list;
        if (kind === 'folder') {
          var f = this.folders.find(function (x) { return Number(x.id) === Number(id); });
          if (!f) return;
          var pid = f.parent_id || null;
          list = this.folders.filter(function (x) { return (x.parent_id || null) === pid; }).sort(bySortOrder);
        } else {
          list = this.sortTagList.slice();
        }
        var idx = list.findIndex(function (x) { return Number(x.id) === Number(id); });
        var target = idx + dir;
        if (idx < 0 || target < 0 || target >= list.length) return;
        var tmp = list[idx]; list[idx] = list[target]; list[target] = tmp;
        var items = list.map(function (x, i) { return { id: x.id, sort_order: i }; });
        this.sortBusy = true;
        try {
          await this.api('/admin/reorder', { method: 'POST', body: { kind: kind, items: items } });
          // 本地立即同步顺序，省掉一次全量拉取
          var map = {};
          items.forEach(function (it) { map[it.id] = it.sort_order; });
          var arr = kind === 'folder' ? this.folders : this.tags;
          arr.forEach(function (x) {
            if (Object.prototype.hasOwnProperty.call(map, x.id)) x.sort_order = map[x.id];
          });
          if (kind === 'folder') this.folders = arr.slice().sort(bySortOrder);
          else this.tags = arr.slice().sort(bySortOrder);
          this._invalidatePermCache();
          this.toastMsg('顺序已更新');
        } catch (e) { this.toastMsg(e.message); }
        finally { this.sortBusy = false; }
      },

      // ---------- 拖拽排序 ----------
      onDragStart(b, e) {
        this.dragId = b.id;
        if (e && e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', String(b.id)); } catch (err) { /* noop */ } }
      },
      onDragOver(e) { if (e) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } },
      async onDrop(target, e) {
        if (e) e.preventDefault();
        var from = this.dragId;
        this.dragId = null;
        if (!from || from === target.id) return;
        var list = this.visibleList.slice();
        var fromIdx = list.findIndex(function (x) { return x.id === from; });
        var toIdx = list.findIndex(function (x) { return x.id === target.id; });
        if (fromIdx < 0 || toIdx < 0 || this.sortBy !== 'custom') {
          this.toastMsg('请先在排序中切换到「自定义排序」再拖拽');
          return;
        }
        // 重排顺序并写入 sort_order
        var moved = list.splice(fromIdx, 1)[0];
        list.splice(toIdx, 0, moved);
        var items = list.map(function (b, i) { return { id: b.id, sort_order: i }; });
        try {
          await this.api('/admin/reorder', { method: 'POST', body: { items: items } });
          await this.loadData();
          this.toastMsg('顺序已更新');
        } catch (err) { this.toastMsg(err.message); }
      },
      async dropOnFolder(folder, e) {
        if (e) e.preventDefault();
        var from = this.dragId;
        this.dragId = null;
        if (!from) return;
        try {
          await this.api('/admin/reorder', { method: 'POST', body: { items: [{ id: from, folder_id: folder.id }] } });
          await this.loadData();
          this.toastMsg('已移动到「' + folder.name + '」');
        } catch (err) { this.toastMsg(err.message); }
      },

      // ---------- 命令面板（⌘K） ----------
      get cmds() {
        var list = [
          { id: 'all', label: '全部书签', icon: 'library', hint: '视图' },
          { id: 'recent', label: '最近添加', icon: 'clock-3', hint: '视图' },
          { id: 'star', label: '星标收藏', icon: 'star', hint: '视图' },
          { id: 'later', label: '稍后读', icon: 'bookmark-check', hint: '视图' },
          { id: 'script', label: '脚本收藏', icon: 'terminal', hint: '视图' },
          { id: 'theme', label: this.darkMode ? '切换为浅色模式' : '切换为深色模式', icon: 'moon', hint: '外观' },
          { id: 'list', label: '列表视图', icon: 'list', hint: '外观' },
          { id: 'grid', label: '卡片视图', icon: 'layout-grid', hint: '外观' }
        ];
        if (this.isAdmin) {
          list.push({ id: 'add', label: '添加书签', icon: 'plus', hint: '管理' });
          list.push({ id: 'add-script', label: '新建脚本收藏', icon: 'terminal', hint: '管理' });
          list.push({ id: 'settings', label: '打开设置中心', icon: 'settings-2', hint: '管理' });
          list.push({ id: 'export', label: '导出备份', icon: 'download', hint: '管理' });
        }
        return list;
      },
      get cmdResults() {
        var q = String(this.cmdQuery || '').trim().toLowerCase();
        var cmds = this.cmds.filter(function (c) { return !q || c.label.toLowerCase().indexOf(q) >= 0 || c.hint.indexOf(q) >= 0; })
          .map(function (c) { return { type: 'cmd', id: c.id, label: c.label, icon: c.icon, hint: c.hint }; });
        var bks = [];
        if (q) {
          bks = this.bookmarks.filter(function (b) {
            if (b.trashed || b.archived) return false;
            var fields = b.kind === 'script' ? [b.title, b.code, b.lang] : [b.title, b.url, b.domain];
            return fields.some(function (v) { return String(v || '').toLowerCase().indexOf(q) >= 0; });
          }).slice(0, 6).map(function (b) {
            return { type: 'bookmark', id: 'b' + b.id, label: b.title, icon: b.kind === 'script' ? 'terminal' : 'globe', hint: b.kind === 'script' ? (b.lang || '脚本') : b.domain, bookmarkId: b.id };
          });
        }
        return cmds.concat(bks).slice(0, 12);
      },
      cmdMove(delta) {
        var n = this.cmdResults.length;
        if (!n) return;
        var self = this;
        this.cmdIndex = (this.cmdIndex + delta + n) % n;
        this.$nextTick(function () {
          var el = document.querySelector('.cmd-item.active');
          if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
        });
      },
      cmdRun() {
        var r = this.cmdResults[this.cmdIndex];
        if (!r) return;
        this.cmdOpen = false;
        if (r.type === 'cmd') {
          var self = this;
          switch (r.id) {
            case 'all': case 'recent': case 'star': case 'later': case 'script': self.selectView(r.id); break;
            case 'theme': self.toggleDark(); break;
            case 'list': self.viewMode = 'list'; break;
            case 'grid': self.viewMode = 'grid'; break;
            case 'add': self.openBookmarkDialog(null, 'link'); break;
            case 'add-script': self.openBookmarkDialog(null, 'script'); break;
            case 'settings': self.openSettings(); break;
            case 'export': self.exportData(); break;
          }
        } else if (r.type === 'bookmark') {
          var bk = this.bookmarks.find(function (x) { return x.id === r.bookmarkId; });
          if (bk) {
            if (bk.kind === 'script') this.copyScript(bk);
            else {
              var url = this.safeUrl(bk.url);
              if (url !== '#') { window.open(url, '_blank', 'noopener,noreferrer'); }
            }
          }
        }
      },
      runCmdItem(r) {
        var idx = this.cmdResults.findIndex(function (x) { return x.id === r.id; });
        if (idx >= 0) this.cmdIndex = idx;
        this.cmdRun();
      },
      copyBookmarklet() {
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(this.bookmarklet).then(() => this.toastMsg('已复制脚本'), () => this.toastMsg('复制失败，请手动选中'));
          } else {
            this.toastMsg('当前浏览器不支持自动复制');
          }
        } catch (e) { this.toastMsg('复制失败'); }
      },

      openFolderDialog() { this.simpleDialog = 'folder'; this.simpleEditingId = null; this.simpleName = ''; this.simpleParent = ''; this.simpleColor = '#3B49DF'; },
      // 传入标签对象即为编辑；不传则为新建
      openTagDialog(t) {
        this.simpleDialog = 'tag';
        this.simpleEditingId = t ? t.id : null;
        this.simpleName = t ? t.name : '';
        this.simpleParent = '';
        this.simpleColor = t ? (t.color || '#3B49DF') : '#3B49DF';
      },
      editTag(t) { this.folderManage = null; this.openTagDialog(t); },
      async deleteTag(t) {
        var n = this.tagCount(t.id);
        var ok = await this.askConfirm(
          '确定删除标签「#' + t.name + '」？' + (n ? '该标签会从 ' + n + ' 条书签上移除，书签本身不会被删除。' : '该标签当前未被使用。'),
          { danger: true, title: '删除标签', confirmText: '确认删除' }
        );
        if (!ok) return;
        try {
          await this.api('/admin/mutate', { method: 'POST', body: { op: 'delete', kind: 'tag', data: { id: t.id } } });
          if (this.view === 'tag' && String(this.tagId) === String(t.id)) this.selectView('all');
          await this.loadData();
          this.toastMsg('标签已删除');
        } catch (e) { this.toastMsg(e.message); }
      },
      async saveSimple() {
        if (!this.simpleName.trim()) return;
        var isFolder = this.simpleDialog === 'folder';
        var editing = !!this.simpleEditingId;
        var data = isFolder
          ? { name: this.simpleName, parent_id: this.simpleParent || null, icon: 'folder' }
          : { name: this.simpleName, color: this.simpleColor };
        if (editing) data.id = this.simpleEditingId;
        try {
          await this.api('/admin/mutate', {
            method: 'POST',
            body: {
              op: editing ? 'update' : 'create',
              kind: isFolder ? 'folder' : 'tag',
              data: data
            }
          });
          this.simpleDialog = null;
          await this.loadData();
          this.toastMsg(editing ? (isFolder ? '文件夹已更新' : '标签已更新') : '创建成功');
        } catch (e) { this.toastMsg(e.message); }
      },

      // ---------- 文件夹管理 ----------
      // 打开编辑弹窗（复用 simpleDialog，带 id 与防循环父级）
      editFolder(f) {
        this.folderManage = null;
        this.simpleDialog = 'folder';
        this.simpleEditingId = f.id;
        this.simpleName = f.name;
        this.simpleParent = f.parent_id ? String(f.parent_id) : '';
      },
      // 打开删除弹窗，列出可选转移目标（排除自身及后代）
      deleteFolder(f) {
        this.folderManage = f;
        this.folderManageMode = 'delete';
        this.folderManageName = f.name;
        this.folderManageMoveTo = '';
        this.folderBusy = false;
      },
      get folderMoveTargets() {
        if (!this.folderManage) return [];
        var excluded = new Set([this.folderManage.id]);
        var f = this.folderManage;
        var changed = true;
        while (changed) {
          changed = false;
          for (var i = 0; i < this.folders.length; i++) {
            var x = this.folders[i];
            if (x.parent_id && excluded.has(Number(x.parent_id)) && !excluded.has(Number(x.id))) { excluded.add(Number(x.id)); changed = true; }
          }
        }
        return this.flatFolders.filter(function (x) { return !excluded.has(Number(x.id)); });
      },
      // 该文件夹（含子树）内的书签数，用于删除提示
      folderBookmarkCount(f) {
        var self = this;
        var ids = new Set([f.id]);
        var changed = true;
        while (changed) {
          changed = false;
          for (var i = 0; i < self.folders.length; i++) {
            var x = self.folders[i];
            if (x.parent_id && ids.has(Number(x.parent_id)) && !ids.has(Number(x.id))) { ids.add(Number(x.id)); changed = true; }
          }
        }
        return this.bookmarks.filter(function (b) { return !b.trashed && b.folder_id && ids.has(Number(b.folder_id)); }).length;
      },
      async confirmDeleteFolder() {
        if (this.folderBusy || !this.folderManage) return;
        this.folderBusy = true;
        try {
          var data = { id: this.folderManage.id };
          if (this.folderManageMoveTo !== '') data.move_to = Number(this.folderManageMoveTo);
          await this.api('/admin/mutate', { method: 'POST', body: { op: 'delete', kind: 'folder', data: data } });
          this.folderManage = null;
          await this.loadData();
          this.toastMsg('文件夹已删除');
        } catch (e) { this.toastMsg(e.message); }
        finally { this.folderBusy = false; }
      },

      // ---------- 批量操作 ----------
      async bulkAction(action) {
        if (action === 'move') {
          this.bulkTargetFolder = '';
          this.bulkDialog = 'move';
          return;
        }
        if (action === 'permission') {
          this.bulkVisibility = 'public';
          this.bulkPassword = '';
          this.bulkDialog = 'permission';
          return;
        }
        var n = this.selected.length;
        if (!n) { this.toastMsg('请先选择书签'); return; }
        if (action === 'delete') {
          if (!await this.askConfirm('确定删除选中的 ' + n + ' 条书签？将移入回收站，可在回收站中恢复。', { danger: true, title: '批量删除', confirmText: '确认删除' })) return;
        } else if (action === 'archive') {
          if (!await this.askConfirm('确定归档选中的 ' + n + ' 条书签？归档后不在主列表显示。', { title: '批量归档', confirmText: '确认归档' })) return;
        } else if (action === 'purge') {
          if (!await this.askConfirm('确定彻底删除选中的 ' + n + ' 条书签？此操作不可恢复。', { danger: true, title: '彻底删除', confirmText: '永久删除' })) return;
        }
        this.performBulk({ ids: this.selected.slice(), action: action });
      },
      async performBulk(payload) {
        try {
          await this.api('/admin/bulk', { method: 'POST', body: payload });
          this.selected = [];
          this.bulkDialog = null;
          await this.loadData();
          this.toastMsg('批量操作完成');
        } catch (e) { this.toastMsg(e.message); }
      },
      async confirmBulk() {
        if (this.bulkBusy) return;
        if (!this.selected.length) { this.toastMsg('请先选择书签'); return; }
        this.bulkBusy = true;
        var payload = { ids: this.selected.slice(), action: this.bulkDialog };
        if (this.bulkDialog === 'move') {
          payload.folder_id = this.bulkTargetFolder === '' ? null : this.bulkTargetFolder;
        } else if (this.bulkDialog === 'permission') {
          payload.visibility = this.bulkVisibility;
          payload.password = this.bulkPassword;
        }
        await this.performBulk(payload);
        this.bulkBusy = false;
      },

      // ---------- 设置中心 ----------
      openSettings() {
        this.settingsOpen = true;
        this.sidebarOpen = false;
        this.settingsTab = 'access';
        this.davStatus();
      },
      switchSettingsTab(key) {
        this.settingsTab = key;
        if (key === 'health') this.loadDuplicates();
        if (key === 'backup') this.loadBackups();
      },
      async saveSettings() {
        if (this.saving) return;
        this.saving = true;
        this.toastMsg('正在保存…');
        try {
          await this.api('/admin/settings', { method: 'POST', body: this.settingsForm });
          // 直接本地同步，避免再次请求 /auth/me + /admin/all 造成多余 WebDAV 往返
          this.siteSettings = Object.assign({}, this.siteSettings, {
            site_name: this.settingsForm.site_name,
            owner_name: this.settingsForm.owner_name,
            owner_avatar: this.settingsForm.owner_avatar,
            access_mode: this.settingsForm.access_mode,
            favicon_mode: this.settingsForm.favicon_mode
          });
          this.siteName = this.settingsForm.site_name || this.siteName;
          this.ownerName = this.settingsForm.owner_name || this.ownerName;
          this.avatar = this.settingsForm.owner_avatar || this.avatar;
          this._accessBaseline = this._accessSnapshot();
          this.settingsSaved = true;
          this.toastMsg('✓ 设置已保存');
          var self = this;
          setTimeout(function () { self.settingsSaved = false; }, 2200);
        } catch (e) { this.toastMsg('保存失败：' + e.message); }
        finally { this.saving = false; }
      },
      // 权限矩阵：只标记脏数据，由「保存更改」统一提交
      setPermField(row, field, value) {
        if (row[field] === value) return;
        row[field] = value;
        row.dirty = true;
      },
      async resetAccess() {
        if (this.accessBusy) return;
        try { await this.loadData(); this.toastMsg('已放弃未保存的更改'); }
        catch (e) { this.toastMsg('重载失败：' + e.message); }
      },
      async saveAccess() {
        if (this.accessBusy) return;
        var dirty = this.permissionRows.filter(function (r) { return r.dirty; });
        var settings = this.accessDirty ? Object.assign({}, this.settingsForm) : null;
        if (!dirty.length && !settings) { this.toastMsg('没有需要保存的更改'); return; }
        this.accessBusy = true;
        try {
          var payload = {
            permissions: dirty.map(function (r) {
              return { target_type: r.type, target_id: r.id, visibility: r.visibility, password: r.password || '' };
            })
          };
          if (settings) payload.settings = settings;
          await this.api('/admin/access-save', { method: 'POST', body: payload });
          // 本地同步，避免保存后再次拉取全量数据
          var self = this;
          dirty.forEach(function (r) {
            var key = r.type + ':' + r.id;
            var perm = self.permissions.find(function (p) { return p.target_type + ':' + p.target_id === key; });
            if (perm) perm.visibility = r.visibility;
            else self.permissions.push({ target_type: r.type, target_id: r.id, visibility: r.visibility });
            self._invalidatePermCache();
            r.password = '';
            r.dirty = false;
          });
          if (settings) {
            this.siteSettings = Object.assign({}, this.siteSettings, {
              site_name: this.settingsForm.site_name,
              owner_name: this.settingsForm.owner_name,
              owner_avatar: this.settingsForm.owner_avatar,
              access_mode: this.settingsForm.access_mode,
              favicon_mode: this.settingsForm.favicon_mode
            });
            this.siteName = this.settingsForm.site_name || this.siteName;
            this.ownerName = this.settingsForm.owner_name || this.ownerName;
            this.avatar = this.settingsForm.owner_avatar || this.avatar;
            this.settingsForm.global_guest_password = '';
          }
          this._accessBaseline = this._accessSnapshot();
          this.settingsSaved = true;
          this.toastMsg('✓ 已保存 ' + (dirty.length + (settings ? 1 : 0)) + ' 项更改');
          var self2 = this;
          setTimeout(function () { self2.settingsSaved = false; }, 2200);
        } catch (e) { this.toastMsg('保存失败：' + e.message); }
        finally { this.accessBusy = false; }
      },

      async davStatus() {
        this.davBusy = true; this.davMsg = '';
        try {
          var r = await this.api('/admin/dav-status');
          this.dav = {
            connected: !!r.connected, status: r.status || 0, error: r.error || '',
            latency: r.latency || 0, target: r.target || '',
            bookmarks: r.bookmarks || 0, updated_at: r.updated_at || ''
          };
          this.davMsg = r.connected
            ? 'WebDAV 连接正常 · 延迟 ' + r.latency + ' ms'
            : '连接失败：' + (r.error || ('HTTP ' + r.status));
          this.davMsgOk = !!r.connected;
        } catch (e) {
          this.davMsg = e.message; this.davMsgOk = false;
        } finally { this.davBusy = false; }
      },

      async onImportFile(e) {
        var file = e.target.files && e.target.files[0];
        if (!file) return;
        this.importMsg = '正在导入 ' + file.name + ' …';
        this.importFileName = file.name;
        try {
          var text = await file.text();
          var format = /\.json$/i.test(file.name) ? 'json' : 'html';
          var r = await this.api('/admin/import', {
            method: 'POST',
            body: { content: text, format: format, preserve_folders: this.preserveFolders }
          });
          var msg = '成功导入 ' + r.imported + ' 条书签';
          if (r.folders) msg += '，自动创建 ' + r.folders + ' 个文件夹';
          if (r.duplicates) msg += '，跳过 ' + r.duplicates + ' 条重复';
          this.importMsg = msg;
          await this.loadData();
        } catch (err) { this.importMsg = '导入失败：' + err.message; }
        e.target.value = '';
      },

      // ---------- 批量导入脚本 ----------
      // 常见字段名兼容：title/name/脚本名称，code/script/content/command，description/desc/usage/说明
      _scriptField(o, keys) {
        for (var i = 0; i < keys.length; i++) {
          var v = o[keys[i]];
          if (v != null && String(v).trim()) return String(v).trim();
        }
        return '';
      },
      _normalizeScriptItem(o, fallbackLang) {
        if (!o || typeof o !== 'object') return null;
        var code = this._scriptField(o, ['code', 'script', 'content', 'text', 'command', 'cmd', '脚本文本', '脚本', '代码', '命令']);
        if (!code) return null;
        var title = this._scriptField(o, ['title', 'name', '脚本名称', '标题', '名称']);
        var description = this._scriptField(o, ['description', 'desc', 'usage', 'note', 'notes', '用法说明', '描述', '说明', '用法']);
        var lang = this._scriptField(o, ['lang', 'language', '语言', '类型']) || fallbackLang || 'bash';
        return {
          title: title || code.split('\n')[0].replace(/^#\s*/, '').slice(0, 60) || '未命名脚本',
          code: code.replace(/\r\n/g, '\n'),
          description: description,
          lang: lang
        };
      },
      _parseScriptJson(text) {
        var parsed = JSON.parse(text);
        var arr = Array.isArray(parsed) ? parsed
          : (Array.isArray(parsed.scripts) ? parsed.scripts
            : Array.isArray(parsed.items) ? parsed.items
              : (parsed && typeof parsed === 'object' && (parsed.code || parsed.script) ? [parsed] : null));
        if (!arr) throw new Error('JSON 需为数组，或含 scripts / items 数组');
        return arr;
      },
      // Markdown 风格：## 标题 → 描述文字 → ```lang 代码块```
      _parseScriptMarkdown(text, fallbackLang) {
        var lines = text.replace(/\r\n/g, '\n').split('\n');
        var blocks = [], cur = null;
        for (var i = 0; i < lines.length; i++) {
          var h = /^#{2,4}\s+(.+?)\s*$/.exec(lines[i]);
          if (h) {
            cur = { title: h[1].trim(), descLines: [], codeLines: [], lang: '', inCode: false, fence: '' };
            blocks.push(cur);
            continue;
          }
          if (!cur) continue;
          var fence = /^\s*(`{3,}|~{3,})\s*([a-zA-Z0-9+#_-]*)\s*$/.exec(lines[i]);
          if (fence) {
            if (!cur.inCode) { cur.inCode = true; cur.fence = fence[1].charAt(0); cur.lang = fence[2] || ''; }
            else if (fence[1].charAt(0) === cur.fence) cur.inCode = false;
            continue;
          }
          if (cur.inCode) cur.codeLines.push(lines[i]);
          else cur.descLines.push(lines[i]);
        }
        return blocks.map(function (b) {
          return {
            title: b.title,
            code: b.codeLines.join('\n').trim(),
            description: b.descLines.join('\n').trim(),
            lang: b.lang || fallbackLang || 'bash'
          };
        }).filter(function (x) { return !!x.code; });
      },
      parseScriptImport() {
        this.scriptImportError = ''; this.scriptImportNote = '';
        this.scriptImportItems = []; this.scriptImportFormat = '';
        var text = String(this.scriptImportText || '').trim();
        if (!text) { this.scriptImportError = '请先粘贴内容或选择文件'; return; }
        var raw = [], format = '';
        try {
          if (text.charAt(0) === '[' || text.charAt(0) === '{') {
            try {
              raw = this._parseScriptJson(text); format = 'JSON';
            } catch (e) {
              // 兼容 JSONL（每行为一个独立对象）
              try {
                raw = text.split(/\r?\n/).filter(function (l) { return !!l.trim(); })
                  .map(function (l) { return JSON.parse(l); });
                format = 'JSONL';
              } catch (e2) { throw new Error('JSON 格式错误：' + (e.message || '')); }
            }
          } else {
            raw = this._parseScriptMarkdown(text, this.scriptImportLang); format = 'Markdown';
          }
        } catch (e) { this.scriptImportError = e.message || '内容解析失败'; return; }
        var self = this;
        var items = raw.map(function (x) { return self._normalizeScriptItem(x, self.scriptImportLang); })
          .filter(Boolean);
        if (!items.length) {
          this.scriptImportError = '未解析到有效脚本：每条需包含「标题」与「脚本文本」，描述 / 用法说明可选';
          return;
        }
        if (raw.length > 500) this.scriptImportNote = '单次最多 500 条，已截取前 500 条';
        this.scriptImportItems = items.slice(0, 500);
        this.scriptImportFormat = format;
      },
      async onScriptImportFile(e) {
        var file = e.target.files && e.target.files[0];
        if (!file) return;
        if (file.size > 2 * 1024 * 1024) { this.scriptImportError = '文件超过 2MB，请拆分后导入'; e.target.value = ''; return; }
        try {
          this.scriptImportText = await file.text();
          this.scriptImportFileName = file.name;
          this.parseScriptImport();
        } catch (err) { this.scriptImportError = '读取文件失败：' + err.message; }
        e.target.value = '';
      },
      fillScriptImportSample() {
        this.scriptImportText = JSON.stringify([
          { title: '查看磁盘占用', code: 'df -hT | sort -k6 -h', description: '按挂载点排序查看各分区使用率，排查磁盘爆满', lang: 'bash' },
          { title: '清理 7 天前的日志', code: 'find /var/log -name "*.log" -mtime +7 -print -delete', description: '先 -print 预览，确认无误后去掉 -delete 前的注释再执行', lang: 'bash' },
          { title: '批量重命名', code: 'for f in *.JPG; do mv -- "$f" "${f%.JPG}.jpg"; done', description: '把当前目录大写 .JPG 后缀统一改成小写', lang: 'sh' }
        ], null, 2);
        this.scriptImportFileName = '';
        this.parseScriptImport();
      },
      toggleScriptImportTag(id) {
        var i = this.scriptImportTagIds.indexOf(id);
        if (i >= 0) this.scriptImportTagIds.splice(i, 1);
        else this.scriptImportTagIds.push(id);
      },
      clearScriptImport() {
        this.scriptImportText = ''; this.scriptImportFileName = ''; this.scriptImportItems = [];
        this.scriptImportFormat = ''; this.scriptImportError = ''; this.scriptImportNote = '';
        this.scriptImportTagIds = [];
      },
      async submitScriptImport() {
        if (!this.scriptImportItems.length) { this.parseScriptImport(); if (!this.scriptImportItems.length) return; }
        var n = this.scriptImportItems.length;
        var folder = this.scriptImportFolderId ? this.folderName(Number(this.scriptImportFolderId)) : '未分类';
        if (!await this.askConfirm('确定导入 ' + n + ' 条脚本到「' + folder + '」？内容重复的脚本会自动跳过；脚本仅保存，不会执行。',
          { title: '批量导入脚本', confirmText: '确认导入' })) return;
        this.scriptImportBusy = true; this.scriptImportError = '';
        try {
          var r = await this.api('/admin/import-scripts', {
            method: 'POST',
            body: {
              items: this.scriptImportItems,
              folder_id: this.scriptImportFolderId ? Number(this.scriptImportFolderId) : null,
              lang: this.scriptImportLang,
              tag_ids: this.scriptImportTagIds.slice()
            }
          });
          this.scriptImportNote = '成功导入 ' + r.imported + ' 条'
            + (r.duplicates ? '，跳过重复 ' + r.duplicates + ' 条' : '')
            + (r.skipped ? '，忽略无效 ' + r.skipped + ' 条' : '');
          this.toastMsg(this.scriptImportNote);
          await this.loadData();
        } catch (e) { this.scriptImportError = '导入失败：' + e.message; }
        finally { this.scriptImportBusy = false; }
      },

      async exportData() {
        try {
          var res = await fetch('/api/admin/export', { credentials: 'same-origin' });
          if (!res.ok) throw new Error('导出失败');
          var blob = await res.blob();
          var a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = 'bookmarks-export.json';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
          this.toastMsg('备份文件已导出');
        } catch (e) { this.toastMsg(e.message); }
      },
      async previewGuest() {
        await this.logout();
        this.view = 'all';
        this.toastMsg('已进入访客视角');
      }
    };
  }

  window.app = app;
})();
