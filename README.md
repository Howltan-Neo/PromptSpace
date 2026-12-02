# <img src="web/brand/mark.svg" width="32" height="32" alt="PromptSpace 标志"> PromptSpace

**可自建的个人 AI 资料库。** 集中保存、搜索和复用 Prompt、Agent、Skill、图片与工作流。从文章整理出的资料卡可以回到原文，AI 提出的修改经审查批准后才写入正式版本。

0.1.0 首个公开源码版本 · 本地个人使用与 ChatGPT Sites 自建 · [MIT 许可证](LICENSE)

[快速开始](#快速开始) · [自建与功能选配](docs/SELF_HOSTING.md) · [开发记录](docs/DEVELOPMENT.md) · [更新日志](CHANGELOG.md)

## 快速开始

准备 **Node.js 24+**、**pnpm 11** 和 **Git**。没有 pnpm 时，可以运行 `npm install --global pnpm@11` 安装。

```sh
git clone https://github.com/Howltan-Neo/PromptSpace.git
cd PromptSpace
pnpm install --frozen-lockfile
pnpm dev
```

打开 [http://127.0.0.1:4173](http://127.0.0.1:4173/)。首次启动是空工作区，可以按提示完成或跳过新手引导。在 **资产仓库 → 新增资产** 录入下面的测试 Prompt。

- **标题**　论文阅读检查清单
- **Prompt**　提取研究问题、主要结论和一句可核对的原文。

保存后，用侧栏的全局搜索按标题查找。刷新页面后，这条记录仍在资产仓库。这条流程无需第三方账号或 API Key。数据保存在本机 SQLite 数据库 `data/promptspace.sqlite`。

## 能用它做什么

| 日常任务 | 使用方式 |
| --- | --- |
| 整理可复用的指令 | 用标签和合集组织资产，通过搜索找回已保存的内容。模板变量便于复用同一条提示词，版本历史保留历次修改。 |
| 留下文章出处 | 收集链接、收藏网站和作者，归档可获取的正文与配图。整理后的资料卡可以回到原文。 |
| 审阅 AI 草稿 | 接入自己的模型后，用助手检索资料、起草提案，在审查中心对照来源和差异，再批准入库。 |
| 备份和迁移 | 在设置中导出 JSON 保留版本与附件，或导出 Markdown 供日常阅读。 |

## 自建方式与功能选配

| 你想要的用法 | 从这里开始 |
| --- | --- |
| **只在自己的电脑使用** | 按上面的步骤启动 Node + SQLite。本地服务监听环回地址，只有一个工作区。 |
| **部署自己的在线实例** | 按[站点与配置](docs/SELF_HOSTING.md#站点与配置)新建 ChatGPT Sites 站点，配置独立的 D1 数据库和 Sites 登录。 |
| **按需接入或裁剪功能** | 看[模块清单](docs/SELF_HOSTING.md#按需选择模块)。手动资产管理无需模型配置，AI 助手、动态网页采集、浏览器扩展和 Sites MCP 各有接入条件。 |
| **让编程助手帮你适配** | 把仓库和[自建任务模板](docs/SELF_HOSTING.md#用-ai-辅助自建)交给自己的 AI 工具，填写要保留的功能和部署目标。 |

若要在其他宿主上开放多用户访问，需要为该宿主接入身份认证和工作区鉴权。相关入口和边界见[自建指南](docs/SELF_HOSTING.md)与[架构与安全](docs/ARCHITECTURE.md)。

## 从零到成型

项目从「把散落的提示词集中起来、下次找得到」开始。随着资料扩展到文章和工作流，仓库加入原文与版本，让每次整理有出处可查。之后接入提案审查和 AI 助手，再按需扩展网页采集、浏览器识别和外部客户端。

保存、搜索和复用留在主界面，模型权限、任务和用量集中到 AI Studio。各阶段的主要变化与设计理由见[开发记录](docs/DEVELOPMENT.md)。

## 开发与验证

- [`web/`](web/) 放浏览器界面，[`src/`](src/) 放 API 和业务逻辑，[`drizzle/`](drizzle/) 放 SQLite 与 D1 共用的 SQL 迁移。
- [`services/crawl4ai/`](services/crawl4ai/) 和 [`browser-helper/`](browser-helper/) 提供可选的网页采集能力。
- `pnpm test` 运行自动测试，`pnpm run build` 生成 Sites Worker 构建产物。

第三方字体的许可见 [`web/fonts/`](web/fonts/)。
