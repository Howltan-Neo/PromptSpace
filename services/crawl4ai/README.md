# PromptSpace Crawl4AI 服务

服务以独立进程运行。Sites Worker 通过固定服务地址调用，浏览器端只访问 PromptSpace 本身。

## 本地运行

Windows 可在「AI Studio → 网页采集库 → 在电脑上配置 Crawl4AI」下载独立采集服务。解压后双击 `Start-PromptSpace.cmd` 并授权。配置程序准备依赖并启动环回服务，设置和日志保存在 `%LOCALAPPDATA%/PromptSpace/Local`。本地 PromptSpace 启动时自动读取此配置。线上工作区使用独立的服务连接和数据。

用独立的 Python 3.12 或兼容环境安装依赖。安装 Chromium 后，以权限受限的账户运行服务。

```powershell
python -m venv .venv
.venv/Scripts/python -m pip install -r services/crawl4ai/requirements.txt
.venv/Scripts/python -m playwright install chromium
.venv/Scripts/python -m unittest discover -s services/crawl4ai
```

以环境变量传入 `PROMPTSPACE_CRAWL_TOKEN`，服务与站点使用同一至少 32 字符的随机值。服务另需
`PROMPTSPACE_CRAWL_HOSTS`，填逗号分隔的精确公共域名。默认端口为 4195，可用 `PROMPTSPACE_CRAWL_PORT` 设置。
执行 `python services/crawl4ai/server.py`。在 Node 进程设置 `PROMPTSPACE_CRAWL_URL=http://127.0.0.1:4195`，
再运行 `pnpm dev`。可用 `PROMPTSPACE_CRAWL_FALLBACK=off` 统一关闭专用采集失败后的补救。

在「AI Studio → 网页采集库 → 通用采集引擎」输入允许域名中的公开页面，执行一次真实采集测试。

已安装本机 Crawl4AI 环境的 Windows 用户可直接运行
`./services/crawl4ai/start-windows.ps1 -AllowedHosts example.com,docs.crawl4ai.com`。
脚本只启动环回服务，凭证可以从环境注入或在密码提示中填写。第二个终端用同一凭证启动本地 PromptSpace。

Cloud 模式使用独立的「API 连接 → Crawl4AI Cloud」表单和用户自己的密钥。确认需要 Cloud 时，在网页采集库设置月度和单次预留上限。默认是本地优先，自动转 Cloud 关闭。

## Sites 部署约束

Python 和 Chromium 运行在独立主机、容器或受控服务。服务自身只绑定环回地址。使用可信 HTTPS 网关提供
私有接入，在发布环境中注入服务地址及凭证，保持服务原生管理接口关闭。网关应限制请求体、速率和来源，
并对部署环境实施外发隔离。禁止访问站点数据库、模型凭证、云元数据和私网。保持 Chromium 沙箱及操作系统隔离。

应用层逐次检查公开 DNS 响应，向校验过的数值地址发起 TLS 请求，按原主机校验证书。隔离浏览器的请求经路由受控提供响应，
只读取同源的正文与必要脚本。当前停止重定向，限制请求数与体积，并检查 robots.txt。公开页面仍可能因需要跨域资源、登录或验证而无法读取。

现阶段通用引擎会保留图片位置及缺失提示。内置采集器的原图与动图归档继续按原流程执行。
