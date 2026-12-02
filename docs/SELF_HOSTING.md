# 自建与功能选配

## 选一种运行方式

| 目标 | 入口 | 数据与身份 |
| --- | --- | --- |
| 在自己的电脑使用 | Node 24 + pnpm，运行 `pnpm dev` | SQLite 存在本机，只监听环回地址，使用本地单工作区。 |
| 部署自己的 ChatGPT Sites 实例 | 在 Sites 中从源码新建站点，配置自己的 D1 | 使用 Sites 登录和工作区身份。访客是只读会话。 |
| 部署到其他服务商 | 复用 `src/` 的共享 API 和数据层，按宿主实现入口 | 需要独立适配身份、静态资源、数据库绑定及迁移。仓库提供的 Worker 入口读取 Sites 签发的身份头。 |

初次尝试从 [本地快速开始](../README.md#快速开始) 走一遍。Node 入口面向本机，套反向代理后仍是单工作区。若需要让外部用户登录，应先建立可信会话和工作区鉴权。

## 按需选择模块

| 功能 | 怎样启用或省略 | 定制入口 |
| --- | --- | --- |
| **核心资产与审查** | 默认可用，无需凭证。保留数据层、SQL 迁移、资产和搜索路由。审批和历史恢复依赖版本数据。 | [领域逻辑](../src/domain.mjs)、[搜索](../src/search.mjs)、[API](../src/app.mjs)、[仓库页面入口](../web/app.js) |
| **文章、网站、作者** | 默认可手动新增。自动采集取决于来源和运行环境，受限来源可手动补正文。只做 Prompt 仓库时可以从导航隐藏收集和相关页面，保留旧资料的阅读、导出与迁移。 | [文章](../web/articles.js)、[分流逻辑](../src/link-intake.mjs)、[收藏与作者](../src/saved-links.mjs)、[采集管线](../src/pipeline.mjs) |
| **模型、AI 助手与语义检索** | 保持 API 连接为空即可手动工作。需要助手或自动整理时，在「API 连接」添加自己的文本模型并授权资料处理。语义检索还要配置支持 Embedding 的模型并建立索引。 | [模型连接](../src/model-connection.mjs)、[模型协议](../src/provider.mjs)、[助手](../src/assistant-runtime.mjs)、[授权工具](../src/tool-registry.mjs) |
| **动态网页采集** | 可选 Python / Chromium 进程，或者使用个人 Crawl4AI Cloud 密钥。无需动态采集时跳过安装和配置，基础录入与内置采集照常。 | [Crawl4AI 服务](../services/crawl4ai/README.md)、[接入层](../src/crawl-engine.mjs)、[Cloud 接入](../src/crawl-cloud.mjs) |
| **浏览器识别助手** | 可选 Chromium 扩展，用于站内采集不足时读取用户授权页面的名称或简介。自用地址适配见下文。 | [扩展](../browser-helper/)、[前端桥接入口](../web/profile-browser.js)、[构建打包](../tools/package-browser-helper.mjs) |
| **外部 AI / MCP** | Sites 上按需启用。原生只读入口和可撤销的外部客户端授权独立配置。本地 Node 入口没有对外 MCP 服务。 | [MCP 能力](../src/mcp.mjs)、[Worker 路由](../src/worker.mjs)、[AI Studio](../web/studio.js) |

模块表可以用作裁剪清单。当前前端仍由 [主入口](../web/app.js) 组装，构建也会打包两种可选的客户端组件。要移除代码时，先改导航、页面和教程，再处理 API、权限、构建依赖及已有数据的兼容。保留旧的 SQL 迁移，新增迁移处理确实需要的数据结构变化。

## 站点与配置

- **本地配置。** 基础功能可以直接启动。修改端口、数据库位置或服务端默认模型时，可将 [`.env.example`](../.env.example) 复制为 `.env` 再填写。平时在「API 连接」管理个人模型更直观。数据库和本机加密根密钥保存在 `data/` 下，保留工作区数据时妥善保管该密钥。
- **Sites 托管。** 为自己的部署新建 Sites 项目，按 [Sites 源码项目说明](https://learn.chatgpt.com/docs/sites/managing-a-site) 绑定独立的 D1 数据库，并按顺序应用 [SQL 迁移](../drizzle/)。[托管配置示例](../.openai/hosting.example.json) 展示绑定名，由 Sites 生成实际的 `.openai/hosting.json`，应用使用 `DB` 绑定。发现空数据或 API 报错时，先核对迁移和身份注入。部署先使用预览和测试账号。
- **托管 Secret。** 如果站点允许用户保存模型或采集凭证，在运行时配置独立的 `PROMPTSPACE_MODEL_VAULT_KEY`，保持其稳定并安全备份。只有特定工作区应使用站点级预设时，再设置 `PROMPTSPACE_AI_OWNER_ID` 和相应模型 Secret。托管的自定义模型地址由管理员通过 `PROMPTSPACE_RELAY_HOSTS` 配置允许的域名。
- **浏览器扩展。** 本地默认支持 `http://127.0.0.1:4173`。在 Chrome 或 Edge 的扩展管理页面开启开发者模式并加载解压后的扩展目录 [`browser-helper/`](../browser-helper/)。部署到自己的 HTTPS 域名，或修改本地端口后，同步修改 [`manifest.json`](../browser-helper/manifest.json) 中的 `content_scripts.matches` 和 [`background.js`](../browser-helper/background.js) 中的 `promptSpace` 来源，再重新加载扩展。保留后台对来源（协议、域名和端口）的精确校验。
- **备份与恢复。** 在应用内导出 JSON 备份来迁移内容、版本与附件，按提示选择合并或覆盖。JSON 不含模型密钥与外部客户端凭证，需要重新配置。Markdown 适合导出可读正文。本地完整恢复也可在停机后保存 SQLite、相关 WAL/SHM 文件和根密钥。备份使用私有存储，部署前用测试数据演练一次恢复。

## 用 AI 辅助自建

把仓库路径交给自己的编程助手，按需修改下面的清单。

```text
将此仓库搭建为我自己的 PromptSpace。先阅读 AGENTS.md、README.md、
docs/SELF_HOSTING.md 与 docs/ARCHITECTURE.md。

部署目标：本机 Node + SQLite。先连接一份新的空数据库。
保留：资产仓库、搜索、版本、审查和备份。
按需接入：文章归档、AI 助手。
暂不启用：外部 MCP、浏览器扩展与 Crawl4AI。

先验证新增 Prompt、搜索命中和刷新持久化，再按模块表调整导航和功能。
凭据只由我填入本地环境或配置界面。保留数据迁移与服务端权限边界。
完成后运行 pnpm test 和 pnpm run build，并在真实浏览器验证保留的流程。
告诉我启动地址、启用的功能、所需配置和仍待验证的部分。
```

## 自建验收

1. 在新实例手动创建一条测试 Prompt，保存后搜索，编辑后查看版本，刷新确认持久化。
2. 导出 JSON 并尝试导入另一份空库。启用文章归档时，再测试原文链接、图文顺序与缺失媒体提示。
3. 启用了模型才调用一次文本测试，核对业务授权和用量。上线托管实例时，用游客和两个独立账号复查读写、附件、备份、模型配置与外部授权的工作区边界。
