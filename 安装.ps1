# 零镜 ZeroFocus - 一键安装（Windows 自带 PowerShell，无需预装任何东西）
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$ROOT = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $ROOT

$BIN    = Join-Path $ROOT 'bin'
$PYDIR  = Join-Path $ROOT 'runtime\python'   # 免安装 Python
$VENV   = Join-Path $ROOT '.venv'
$LOG    = Join-Path $ROOT 'install.log'

function Log($msg) {
    $line = "[$(Get-Date -Format 'HH:mm:ss')] $msg"
    Write-Host $line
    Add-Content -Path $LOG -Value $line -Encoding UTF8
}

# 用 curl.exe 下载（Win10+ 自带，比 Invoke-WebRequest 快且稳）；断点续传应对网络不稳。
# 成功判据：curl 返回 0，或文件已在之前续传中完整（由调用方后续解压校验兜底）。
function _FetchOnce($url, $out) {
    $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
    if ($curl) {
        # -C - 断点续传；-f 让 HTTP 4xx/5xx 直接失败
        & curl.exe -fL -C - --retry 1 --connect-timeout 20 --max-time 900 -o $out $url 2>$null
        return ($LASTEXITCODE -eq 0)
    }
    try {
        Invoke-WebRequest -Uri $url -OutFile $out -UseBasicParsing -TimeoutSec 900
        return $true
    } catch { return $false }
}

function Download($url, $out) {
    Log "下载 $([System.IO.Path]::GetFileName($out))"
    $retry = 0
    while ($true) {
        if (_FetchOnce $url $out) { return }
        $retry++
        if ($retry -ge 6) { throw "下载失败（已重试6次）: $url" }
        $sz = if (Test-Path $out) { [math]::Round((Get-Item $out).Length / 1MB, 1) } else { 0 }
        Log "网络中断，续传重试 $retry/6（已下载 ${sz}MB）..."
        Start-Sleep -Seconds 2
    }
}

# 优先国内镜像，失败自动回源站
function DownloadMirror($mirror, $origin, $out) {
    Log "下载 $([System.IO.Path]::GetFileName($out))"
    # 镜像不支持续传时从干净文件开始；失败则删掉残片，让 Download 用源站续传
    if (_FetchOnce $mirror $out) { return }
    if (Test-Path $out) { Remove-Item $out -Force }
    Log "镜像慢/失败，切源站..."
    Download $origin $out
}

try {
    New-Item -ItemType Directory -Force -Path $BIN, (Split-Path $PYDIR -Parent) | Out-Null
    "" | Set-Content -Path $LOG -Encoding UTF8
    Log "=== 安装开始：$ROOT ==="

    # ---------- 1. 免安装 Python 3.12 ----------
    $pyExe = Join-Path $PYDIR 'python.exe'
    if (-not (Test-Path $pyExe)) {
        Log "安装免安装 Python 3.12 ..."
        $zip = Join-Path $BIN '_python.zip'
        DownloadMirror `
            'https://mirrors.huaweicloud.com/python/3.12.10/python-3.12.10-embed-amd64.zip' `
            'https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip' $zip
        Expand-Archive -Path $zip -DestinationPath $PYDIR -Force
        Remove-Item $zip -Force
        # embed 版默认禁用 site。改 _pth：启用 site，并把依赖目录加进搜索路径。
        $SITE = Join-Path $ROOT 'runtime\site-packages'
        New-Item -ItemType Directory -Force -Path $SITE | Out-Null
        $pth = Get-ChildItem $PYDIR 'python*._pth' | Select-Object -First 1
        if ($pth) {
            $content = Get-Content $pth.FullName
            $content = $content | ForEach-Object { $_ -replace '^#import site', 'import site' }
            $content += $SITE.Replace('\', '/')
            $content | Set-Content $pth.FullName -Encoding ASCII
        }
        # bootstrap pip
        Log "安装 pip ..."
        $getpip = Join-Path $BIN '_getpip.py'
        Download 'https://bootstrap.pypa.io/get-pip.py' $getpip
        & $pyExe $getpip --quiet --no-warn-script-location
        Remove-Item $getpip -Force
        Log "Python 就绪：$pyExe"
    } else {
        Log "Python 已存在，跳过：$pyExe"
    }

    # ---------- 2. ffmpeg / ffprobe ----------
    $ff = Join-Path $BIN 'ffmpeg.exe'
    $fp = Join-Path $BIN 'ffprobe.exe'
    if (-not (Test-Path $ff) -or -not (Test-Path $fp)) {
        Log "安装 ffmpeg（约 120MB）..."
        $zip = Join-Path $BIN '_ffmpeg.zip'
        Download 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip' $zip
        $tmp = Join-Path $BIN '_fftmp'
        Expand-Archive -Path $zip -DestinationPath $tmp -Force
        $found = Get-ChildItem $tmp -Recurse -Include 'ffmpeg.exe','ffprobe.exe'
        foreach ($f in $found) { Copy-Item $f.FullName -Destination $BIN -Force }
        Remove-Item $tmp -Recurse -Force
        Remove-Item $zip -Force
        Log "ffmpeg 就绪"
    } else {
        Log "ffmpeg 已存在，跳过"
    }

    # ---------- 3. 装 Python 依赖到 runtime/site-packages（免 venv） ----------
    $SITE = Join-Path $ROOT 'runtime\site-packages'
    New-Item -ItemType Directory -Force -Path $SITE | Out-Null
    Log "安装 Python 依赖（faster-whisper 等，约 200MB，首次较慢）..."
    & $pyExe -m pip install --target $SITE --upgrade `
        -r (Join-Path $ROOT 'requirements.txt') `
        -i https://pypi.tuna.tsinghua.edu.cn/simple --quiet --no-warn-script-location
    if ($LASTEXITCODE -ne 0) { throw "Python 依赖安装失败" }
    # 校验关键包能 import
    & $pyExe -c "import sys; sys.path.insert(0, r'$SITE'); import faster_whisper, av; print('deps ok')" 2>$null
    if ($LASTEXITCODE -ne 0) { throw "依赖校验失败：faster_whisper/av 无法导入" }
    Log "Python 依赖就绪（$SITE）"

    # ---------- 4. node 检测 ----------
    $node = Get-Command node -ErrorAction SilentlyContinue
    if ($node) {
        Log "Node 已存在：$($node.Source) (v$(node -v))"
    } else {
        Log "未检测到 Node，下载免安装 Node 22 ..."
        $nodeZip = Join-Path $BIN '_node.zip'
        DownloadMirror `
            'https://mirrors.huaweicloud.com/nodejs/v22.14.0/node-v22.14.0-win-x64.zip' `
            'https://nodejs.org/dist/v22.14.0/node-v22.14.0-win-x64.zip' $nodeZip
        $nodeTmp = Join-Path $BIN '_nodetmp'
        Expand-Archive -Path $nodeZip -DestinationPath $nodeTmp -Force
        $nodeDir = Get-ChildItem $nodeTmp -Directory | Select-Object -First 1
        $nodeTarget = Join-Path $ROOT 'runtime\node'
        if (Test-Path $nodeTarget) { Remove-Item $nodeTarget -Recurse -Force }
        Move-Item $nodeDir.FullName $nodeTarget
        Remove-Item $nodeTmp -Recurse -Force
        Remove-Item $nodeZip -Force
        # 写进 config.json 让 server.py 用内置 node
        $cfgPath = Join-Path $ROOT 'config.json'
        $cfg = Get-Content $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
        $cfg | Add-Member -NotePropertyName node -NotePropertyValue (Join-Path $nodeTarget 'node.exe') -Force
        $cfg | ConvertTo-Json -Depth 10 | Set-Content $cfgPath -Encoding UTF8
        Log "Node 就绪：$nodeTarget\node.exe"
    }

    # ---------- 5. 生成默认 config.json（若缺） ----------
    $cfgPath = Join-Path $ROOT 'config.json'
    if (-not (Test-Path $cfgPath)) {
        @'
{
  "python": "", "recordDir": "", "browser": "", "ffmpeg": "", "ffprobe": "",
  "hfCache": "", "tempDir": "", "scale": 1.75, "fontSize": 44,
  "zoomIn": 14, "hold": 30, "zoomOut": 20, "maxChars": 18,
  "subtitles": true, "zoom": true, "concurrency": 3,
  "segmentFrames": 600, "outputScale": 1
}
'@ | Set-Content $cfgPath -Encoding UTF8
        Log "生成默认 config.json"
    }

    # ---------- 完成 ----------
    Log "=== 安装完成 ==="
    Write-Host ""
    Write-Host "验证结果：" -ForegroundColor Green
    Write-Host "  Python : $pyExe"
    Write-Host "  依赖   : $SITE"
    Write-Host "  ffmpeg : $ff"
    $nodeInfo = if (Get-Command node -ErrorAction SilentlyContinue) { node -v } else { '内置已装' }
    Write-Host "  Node   : $nodeInfo"
    Write-Host ""
    Write-Host "以后双击「启动操作台.bat」即可。" -ForegroundColor Green
    exit 0

} catch {
    Log "安装失败：$_"
    exit 1
}
