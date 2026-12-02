param(
    [Parameter(Mandatory = $true)][string[]]$AllowedHosts,
    [ValidateRange(1024, 65535)][int]$Port = 4195,
    [string]$Python = "$env:LOCALAPPDATA/Codex/Crawl4AI/.venv/Scripts/python.exe"
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath $Python -PathType Leaf)) {
    throw '请选择已安装 Crawl4AI 和 Chromium 的 Python 解释器。'
}
foreach ($website in $AllowedHosts) {
    if ($website -notmatch '^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]+$') {
        throw '允许范围只填写精确公网域名，无需协议或路径。'
    }
}
if (-not $env:PROMPTSPACE_CRAWL_TOKEN) {
    $credential = Read-Host -Prompt '输入与 PromptSpace 配置一致的服务凭证' -AsSecureString
    $env:PROMPTSPACE_CRAWL_TOKEN = [System.Net.NetworkCredential]::new('', $credential).Password
}
if ($env:PROMPTSPACE_CRAWL_TOKEN.Length -lt 32) {
    throw '服务凭证至少需要 32 个字符。'
}
$env:PROMPTSPACE_CRAWL_HOSTS = $AllowedHosts -join ','
$env:PROMPTSPACE_CRAWL_PORT = [string]$Port
& $Python (Join-Path $PSScriptRoot 'server.py')
exit $LASTEXITCODE
