# 独立演示站

访问地址：<https://joinccp.martinzhang.asia>。正式业务仍在 <https://cauc.pw>。

演示站复用当前 `frontend/` 页面、`worker.js` 业务逻辑和 `migrations/` 流程数据。首次打开选择超级管理员、辅导员或学生，不需要账号密码。示例姓名、学号、班级、通知和材料均为虚构。

所有业务请求由页面拦截并交给当前标签页的专用 Web Worker。sql.js 在内存中运行 SQLite，上传文件保存在内存 Map；没有 localStorage、IndexedDB、Cookie 会话或后端数据写入。刷新页面会新建数据库和文件存储，切换身份则保留当前页面内的操作，便于观察审阅与通知的变化。不同标签页、不同访客互不共享数据。

Cloudflare 仅托管公开静态资源，服务端 `/api/*` 返回 404。演示 Worker 不绑定 D1、R2、正式 API 或 AI 密钥；无权访问北京服务器。正式站的数据库和上传文件不会被复制。助手使用明确标注的本地模拟响应，可演示名单查询、材料查询、密码重置、删除和阶段推进的确认流程，不提供真实 DeepSeek 分析。文件检查展示流程，不作真实审查结论。

构建：`npm run build:demo`。本地预览：`npx wrangler dev --config wrangler.demo.jsonc`。发布：`npm run deploy:demo`。这条发布命令仅更新 Cloudflare 的 `joinccp-preview`，不会部署北京正式站。

测试：`npm run check`，其中 `tests/demo.test.mjs` 覆盖身份、权限、数据重建、内存文件和服务端 API 隔离。
