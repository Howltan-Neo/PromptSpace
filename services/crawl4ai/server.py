"""Loopback Crawl4AI service. Chromium receives network responses through a guarded route."""
import asyncio
import hmac
import ipaddress
import json
import os
import re
import socket
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.metadata import version
from urllib.parse import urljoin, urlsplit
from urllib.robotparser import RobotFileParser

import urllib3
from crawl4ai import AsyncWebCrawler, BrowserConfig, CacheMode, CrawlerRunConfig

os.environ["CRAWL4AI_CHROMIUM_SANDBOX"] = "true"
HOSTS = frozenset(host.strip() for host in os.environ.get("PROMPTSPACE_CRAWL_HOSTS", "").lower().split(",") if host.strip())
TOKEN = os.environ.get("PROMPTSPACE_CRAWL_TOKEN", "")
SLOTS = threading.BoundedSemaphore(2)
AGENT = "PromptSpaceCollector"
LIMIT = 2 * 1024 * 1024


def target(url, allowed):
    parsed = urlsplit(url)
    host = parsed.hostname
    if (len(url) > 2048 or parsed.scheme != "https" or host not in allowed or
            not re.fullmatch(r"[a-z0-9.-]+", host or "") or not any(c.isalpha() for c in host) or
            parsed.username is not None or parsed.password is not None or parsed.port not in (None, 443)):
        raise ValueError("采集目标不在已配置的公开 HTTPS 范围")
    return parsed


def fetch_public(url, allowed, limit, method="GET"):
    parsed = target(url, allowed)
    host = parsed.hostname
    ips = list(dict.fromkeys(row[4][0] for row in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)))
    if not ips or any(not ipaddress.ip_address(addr).is_global or
                      ipaddress.ip_address(addr).is_multicast for addr in ips):
        raise ValueError("来源解析到非公开网络")
    pool = urllib3.HTTPSConnectionPool(ips[0], port=443, assert_hostname=host, server_hostname=host)
    path = parsed.path or "/"
    if parsed.query:
        path += "?" + parsed.query
    try:
        with pool.urlopen(method, path, headers={"Host": host, "User-Agent": AGENT, "Accept-Encoding": "identity"},
                          preload_content=False, redirect=False, retries=False,
                          timeout=urllib3.Timeout(connect=3, read=5)) as response:
            headers = {key.lower(): value for key, value in response.headers.items()
                       if key.lower() in {"content-type", "content-security-policy", "location", "x-robots-tag"}}
            if response.headers.get("content-encoding", "identity").lower() != "identity":
                raise ValueError("来源返回了不受支持的传输编码")
            body = response.read(limit + 1, decode_content=False)
            if len(body) > limit:
                raise ValueError("响应超过采集大小限制")
            return response.status, headers, body
    finally:
        pool.close()


def robots_allowed(origin, url, host):
    status, _, body = fetch_public(origin + "/robots.txt", {host}, 128 * 1024)
    if status in (404, 410):
        return True
    if status != 200:
        return False
    parser = RobotFileParser()
    parser.parse(body.decode("utf-8", "replace").splitlines())
    return parser.can_fetch(AGENT, url)


async def crawl(url):
    parsed = target(url, HOSTS)
    host = parsed.hostname
    origin = f"https://{host}"
    if not await asyncio.to_thread(robots_allowed, origin, url, host):
        raise ValueError("来源的 robots.txt 禁止采集或暂不可核实")
    requests_left = 24
    bytes_left = 5 * 1024 * 1024
    main_failure = ""

    async def initialize(page, context, **_):
        async def serve(route):
            nonlocal requests_left, bytes_left, main_failure
            request = route.request
            main = request.is_navigation_request() and request.frame == page.main_frame
            try:
                if requests_left <= 0 or bytes_left <= 0 or request.method not in ("GET", "HEAD"):
                    raise ValueError("请求超出采集范围")
                if main and request.url != url:
                    raise ValueError("页面跳转，需要检查目标后重新提交")
                if not main and request.resource_type not in ("script", "xhr", "fetch"):
                    raise ValueError("已过滤不需要的网页子资源")
                requests_left -= 1
                limit = min(bytes_left, LIMIT)
                # Reserve before yielding to another browser request.
                bytes_left -= limit
                try:
                    status, headers, body = await asyncio.to_thread(fetch_public, request.url, {host}, limit, request.method)
                except Exception:
                    bytes_left += limit
                    raise
                bytes_left += limit - len(body)
                if main and not 200 <= status < 300:
                    raise ValueError(f"网页获取失败（HTTP {status}），请核对访问限制或跳转地址")
                if 300 <= status < 400:
                    raise ValueError("子资源重定向已停止")
                await route.fulfill(status=status, headers=headers, body=body)
            except Exception as error:
                if main:
                    main_failure = str(error) if isinstance(error, ValueError) else "网页请求失败或超时"
                await route.abort()

        await context.route("**/*", serve)
        if hasattr(context, "route_web_socket"):
            await context.route_web_socket("**/*", lambda route: route.close())

    browser = BrowserConfig(headless=True, verbose=False, java_script_enabled=True,
                            extra_args=["--proxy-server=http://127.0.0.1:9", "--proxy-bypass-list=<-loopback>",
                                        "--host-resolver-rules=MAP * ~NOTFOUND", "--disable-quic",
                                        "--disable-background-networking", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"])
    async with AsyncWebCrawler(config=browser) as engine:
        engine.crawler_strategy.set_hook("on_page_context_created", initialize)
        result = await engine.arun(url, config=CrawlerRunConfig(cache_mode=CacheMode.BYPASS, verbose=False,
                                                                page_timeout=9500, delay_before_return_html=0.65))
    if main_failure or not result.success:
        raise ValueError(main_failure or "浏览器未能提取网页内容")
    if not result.html or len(result.html.encode()) > LIMIT:
        raise ValueError("渲染后的网页为空或超过大小限制")
    markdown = result.markdown.raw_markdown if result.markdown else ""
    return {"html": result.html, "markdown": markdown[:160000], "url": url}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def respond(self, status, payload):
        data = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def authorized(self):
        return hmac.compare_digest(self.headers.get("Authorization", ""), "Bearer " + TOKEN)

    def do_GET(self):
        if not self.authorized():
            return self.respond(401, {"error": "未授权"})
        if self.path != "/health":
            return self.respond(404, {"error": "路径不存在"})
        self.respond(200, {"engine": "Crawl4AI", "version": version("crawl4ai"),
                           "ready": True, "allowedHosts": len(HOSTS)})

    def do_POST(self):
        if not self.authorized():
            return self.respond(401, {"error": "未授权"})
        if self.path != "/capture":
            return self.respond(404, {"error": "路径不存在"})
        try:
            length = int(self.headers.get("Content-Length", 0))
            if not 0 < length <= 4096:
                raise ValueError("请求体大小无效")
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict) or set(data) != {"url"} or not isinstance(data["url"], str):
                raise ValueError("采集参数格式无效")
            target(data["url"], HOSTS)
        except (ValueError, TypeError) as error:
            return self.respond(400, {"error": str(error)[:180]})
        if not SLOTS.acquire(blocking=False):
            return self.respond(429, {"error": "通用采集服务正在处理其他请求"})
        try:
            self.respond(200, asyncio.run(asyncio.wait_for(crawl(data["url"]), timeout=16)))
        except ValueError as error:
            self.respond(422, {"error": str(error)[:180]})
        except TimeoutError:
            self.respond(504, {"error": "通用采集超时"})
        except Exception:
            self.respond(502, {"error": "通用采集运行失败"})
        finally:
            SLOTS.release()

    def setup(self):
        super().setup()
        self.connection.settimeout(6)


if __name__ == "__main__":
    if len(TOKEN) < 32 or not HOSTS:
        raise SystemExit("请配置至少 32 字符的服务凭证及公开域名范围。")
    with ThreadingHTTPServer(("127.0.0.1", int(os.environ.get("PROMPTSPACE_CRAWL_PORT", "4195"))), Handler) as server:
        server.serve_forever()
