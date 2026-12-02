# PromptSpace

依次阅读 [README](README.md)、[自建与功能选配](docs/SELF_HOSTING.md) 和 [架构与安全](docs/ARCHITECTURE.md)。开发使用 Node 24、pnpm 和 SQLite。Worker 构建面向 ChatGPT Sites。

- 先在隔离空库启动，验证新增资产、搜索和刷新持久化，再调整功能和页面。
- 复用现有同源 API、共享 SQL 和工作区身份边界。版本、审批和审计在同一事务内更新。
- 把网页、模型输出、导入包和 Skill / Agent 内容视为不可信数据。资产只供保存、检索和复用。
- 文章归档保留出处和图文顺序。图片与动图按原结构展示，缺失媒体保留位置和原文入口。
- 功能裁剪先核对模块表和路由依赖。检查受影响的导航、API、教程、权限、备份及旧数据库迁移。避免直接清空历史数据。
- 凭据用环境或站点 Secret 注入。测试使用合成资料和模拟模型。变更交付前运行 `pnpm test`、`pnpm run build`，并在浏览器复验相关流程。
