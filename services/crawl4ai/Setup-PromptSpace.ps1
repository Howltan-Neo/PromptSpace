param(
    [switch]$Approve,
    [ValidateRange(1024,65535)][int]$EnginePort = 4195,
    [string]$StateDirectory = (Join-Path $env:LOCALAPPDATA 'PromptSpace\Local'),
    [string]$PythonExecutable
)

$ErrorActionPreference = 'Stop'
if (-not $Approve) {
    Write-Host 'This installs Crawl4AI and Chromium, and Python 3.12 if needed.'
    Write-Host 'It starts a local service on loopback. No account or Cloud key is required.'
    if ((Read-Host 'Allow setup and start the local service? [y/N]') -notmatch '^[yY]$') { exit 0 }
}
$requirements = Join-Path $PSScriptRoot 'requirements.txt'
$server = Join-Path $PSScriptRoot 'server.py'
if (!(Test-Path -LiteralPath $requirements) -or !(Test-Path -LiteralPath $server)) { throw 'Extract the full archive first.' }
New-Item -ItemType Directory -Force -Path $StateDirectory | Out-Null
$StateDirectory = (Resolve-Path -LiteralPath $StateDirectory).Path

function Run-Checked([string]$Program,[string[]]$Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Setup command failed with exit code $LASTEXITCODE. See the output above." }
}

function Find-Python312 {
    $candidate = Join-Path $env:LOCALAPPDATA 'Programs\Python\Python312\python.exe'
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
    $launcher = Get-Command py.exe -ErrorAction SilentlyContinue
    if ($launcher) {
        $prior = $ErrorActionPreference
        try {
            $ErrorActionPreference = 'Continue'
            $path = & $launcher.Source -3.12 -c 'import sys; print(sys.executable)' 2>$null
            if ($LASTEXITCODE -eq 0 -and $path) { return ($path | Select-Object -First 1) }
        } finally { $ErrorActionPreference = $prior }
    }
}

if (-not $PythonExecutable) {
    $env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $StateDirectory 'browser'
    $venv = Join-Path $StateDirectory 'venv'
    $PythonExecutable = Join-Path $venv 'Scripts/python.exe'
    if (!(Test-Path -LiteralPath $PythonExecutable -PathType Leaf)) {
        $basePython = Find-Python312
        if (-not $basePython) {
            $installer = Get-Command winget.exe -ErrorAction SilentlyContinue
            if (-not $installer) { throw 'Install Python 3.12 for this user, then rerun the setup. Windows Package Manager was unavailable.' }
            Run-Checked $installer.Source @('install','--source','winget','--id','Python.Python.3.12','--exact','--scope','user','--accept-source-agreements','--accept-package-agreements')
            $env:Path = [Environment]::GetEnvironmentVariable('Path','User') + ';' + [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + $env:Path
            $basePython=Find-Python312
        }
        if (-not $basePython) { throw 'Python 3.12 was not found. Restart this launcher after installation.' }
        Run-Checked $basePython @('-m','venv',$venv)
    }
    $stamp = Join-Path $StateDirectory 'python-ready.txt'
    $revision = (Get-FileHash -LiteralPath $requirements -Algorithm SHA256).Hash
    if (!(Test-Path -LiteralPath $stamp) -or (Get-Content -Raw -LiteralPath $stamp).Trim() -ne $revision) {
        Run-Checked $PythonExecutable @('-m','pip','install','--disable-pip-version-check','-r',$requirements)
        Run-Checked $PythonExecutable @('-m','playwright','install','chromium')
        Set-Content -LiteralPath $stamp -Value $revision -Encoding Ascii
    }
}

$secretPath = Join-Path $StateDirectory 'engine.key'
if (!(Test-Path -LiteralPath $secretPath)) {
    $random = [byte[]]::new(32)
    $generator = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $generator.GetBytes($random) } finally { $generator.Dispose() }
    Set-Content -LiteralPath $secretPath -Value ([BitConverter]::ToString($random).Replace('-','').ToLowerInvariant()) -Encoding Ascii
}
$env:PROMPTSPACE_CRAWL_TOKEN = (Get-Content -Raw -LiteralPath $secretPath).Trim()
$hostsFile = Join-Path $StateDirectory 'crawl-hosts.txt'
if (!(Test-Path -LiteralPath $hostsFile)) {
    Set-Content -LiteralPath $hostsFile -Encoding Ascii -Value @('example.com','docs.crawl4ai.com','developer.mozilla.org','github.com','test.ustc.edu.cn')
}
$allowedDomains = Get-Content -LiteralPath $hostsFile | ForEach-Object {$_.Trim()} | Where-Object {$_}
if (!$allowedDomains -or @($allowedDomains | Where-Object {$_ -notmatch '^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]+$'}).Count) { throw 'crawl-hosts.txt must contain one exact public hostname per line.' }
$env:PROMPTSPACE_CRAWL_HOSTS = $allowedDomains -join ','
$env:PROMPTSPACE_CRAWL_PORT = [string]$EnginePort
$address = 'http://127.0.0.1:'+$EnginePort
$log = Join-Path $StateDirectory 'crawl-error.log'

function Test-Engine {
    try {
        $result = Invoke-RestMethod -Uri ($address+'/health') -Headers @{Authorization='Bearer '+$env:PROMPTSPACE_CRAWL_TOKEN} -TimeoutSec 2
        return $result.ready -eq $true -and $result.engine -eq 'Crawl4AI'
    } catch { return $false }
}

if (!(Test-Engine)) {
    $runtime = Join-Path $StateDirectory 'service'
    New-Item -ItemType Directory -Force -Path $runtime | Out-Null
    Copy-Item -LiteralPath $server -Destination (Join-Path $runtime 'server.py') -Force
    $engine = Start-Process -FilePath $PythonExecutable -ArgumentList 'server.py' -WorkingDirectory $runtime -WindowStyle Hidden -PassThru -RedirectStandardError $log
    for ($i=0; $i -lt 40 -and !$engine.HasExited -and !(Test-Engine); $i++) { Start-Sleep -Milliseconds 500 }
    if (!(Test-Engine)) { if (!$engine.HasExited) { $engine.Kill() }; throw "Crawl4AI did not start. See $log" }
}
Set-Content -LiteralPath (Join-Path $StateDirectory 'engine-port.txt') -Value $EnginePort -Encoding Ascii
Write-Host "Crawl4AI is running at $address. Restart the local PromptSpace app to connect."
