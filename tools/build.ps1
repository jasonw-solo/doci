# doci 构建脚本：图标 → 版本资源 → 单文件 exe。
# 由 build.bat 调用，也可直接： powershell -ExecutionPolicy Bypass -File tools\build.ps1
param(
  [string]$Version = ''
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
# build.bat 已 chcp 65001，这里跟着用 UTF-8 输出，中文提示才不会变问号。
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

if (-not $Version) {
  if (Test-Path 'VERSION') { $Version = (Get-Content 'VERSION' -Raw).Trim() }
  else { $Version = '0.0.0' }
}
$parts = @($Version.Split('.') + @('0', '0', '0'))[0..3]
$quad = ($parts | ForEach-Object { [int]$_ }) -join '.'
$buildTime = (Get-Date).ToString('yyyy-MM-ddTHH:mm')

Write-Host "==> doci $Version" -ForegroundColor Cyan

# 1. vendor 校验：只读本地文件核对 web/vendor 与 lock/import map，缺失即失败，不产出也不覆盖 dist。
Write-Host '==> 校验 vendor 文件'
& go run ./tools/verify-vendor -verify
if ($LASTEXITCODE -ne 0) { throw 'vendor 校验失败：请按上方提示运行 go run ./tools/fetch-vendor -group=<组> 或 -group=all 补齐后重试' }

# 2. 体积报告：超预算只显著打印超限项，构建继续（spec 5.7.3 异常 2）。
Write-Host '==> 前端资源体积报告'
& go run ./tools/verify-vendor -report
if ($LASTEXITCODE -ne 0) { Write-Warning '体积报告生成异常（已忽略，构建继续）' }

# 3. 图标：缺失时才重新打包；改设计请替换 tools\genicon\png 下的 PNG 并删除 assets\app.ico。
if (-not (Test-Path 'assets\app.ico')) {
  Write-Host '==> 生成图标'
  & go run ./tools/genicon
  if ($LASTEXITCODE -ne 0) { throw '生成图标失败' }
}

# 4. 版本资源：把 VERSION 写进 template 的副本，避免手改 JSON。
$tpl = Get-Content 'tools\versioninfo.json' -Raw -Encoding UTF8 | ConvertFrom-Json
$tpl.FixedFileInfo.FileVersion.Major = [int]$parts[0]
$tpl.FixedFileInfo.FileVersion.Minor = [int]$parts[1]
$tpl.FixedFileInfo.FileVersion.Patch = [int]$parts[2]
$tpl.FixedFileInfo.FileVersion.Build = [int]$parts[3]
$tpl.FixedFileInfo.ProductVersion = $tpl.FixedFileInfo.FileVersion
$tpl.StringFileInfo.FileVersion = $quad.Substring(0, $quad.Length - 2)
$tpl.StringFileInfo.ProductVersion = $quad
New-Item -ItemType Directory -Force '.build' | Out-Null
$json = $tpl | ConvertTo-Json -Depth 8
[System.IO.File]::WriteAllText((Join-Path $root '.build\versioninfo.json'), $json,
  (New-Object System.Text.UTF8Encoding($false)))

# 5. goversioninfo：本机没有就装一次（只在首次联网）。
$gvi = Get-Command goversioninfo -ErrorAction SilentlyContinue
if (-not $gvi) {
  $bin = Join-Path (& go env GOPATH) 'bin\goversioninfo.exe'
  if (Test-Path $bin) { $gvi = Get-Item $bin }
}
if (-not $gvi) {
  Write-Host '==> 安装 goversioninfo（仅首次）'
  & go install github.com/josephspurrier/goversioninfo/cmd/goversioninfo@latest
  if ($LASTEXITCODE -ne 0) { throw '安装 goversioninfo 失败，请检查网络' }
  $gvi = Get-Item (Join-Path (& go env GOPATH) 'bin\goversioninfo.exe')
}
$gviPath = if ($gvi.Source) { $gvi.Source } else { $gvi.FullName }

# 6. 资源 + 编译：-s -w 去掉调试信息，-H windowsgui 不弹控制台。
Write-Host '==> 生成资源文件'
& $gviPath '-64' '-icon=assets/app.ico' '-manifest=assets/app.manifest' '-o=resource_windows_amd64.syso' '.build\versioninfo.json'
if ($LASTEXITCODE -ne 0) { throw '生成资源文件失败' }

Write-Host "==> 编译 dist\doci-v$Version-windows-x64.exe"
New-Item -ItemType Directory -Force 'dist' | Out-Null
# 产物名按 GitHub Release 常见约定：产品-版本-系统-架构[-setup].exe，便于分发时一眼看出对应版本与平台。
$out = "dist\doci-v$Version-windows-x64.exe"

# go build：-s -w 去掉调试信息，-H windowsgui 不弹控制台，-trimpath 不留本机路径。
# -X mygo.production=1 关闭 mygo 开发者特性（IsDev=false），生产模式 DevTools 由页面选项显式关闭。
# 不用 garble -literals：字符串混淆会破坏 mygo 的按名方法绑定（AppService.Info 报未绑定）。
& go build '-trimpath' -ldflags "-s -w -H windowsgui -X main.version=$Version -X main.buildTime=$buildTime -X github.com/egoist/mygo.production=1" -o $out .
if ($LASTEXITCODE -ne 0) { throw "go build 失败（$out 是否正在运行？）" }

# 改名前的产物（MarkdownDesk 系列、旧名 HTML-editor）与旧版不带版本号的产物，构建后清掉，避免 dist 里同时存在多份。
Get-ChildItem 'dist\MarkdownDesk*.exe' -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
Get-ChildItem 'dist\HTML-editor*.exe' -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue

# 旧版命名（doci-x64-v<版本>.exe）清掉，避免 dist 里同时存在两份产物。
Get-ChildItem 'dist\doci-x64-v*.exe' -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue

# 以前版本把 exe 放在根目录，构建后顺手清掉，避免两份可执行文件混淆。
Get-ChildItem 'MarkdownDesk*.exe' -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue

# go build 覆盖被占用的目标时会留下 exe~ 备份，清掉让 dist 只有一份产物。
Get-ChildItem 'dist\*.exe~' -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue

$exe = Get-Item $out
$mb = [math]::Round($exe.Length / 1MB, 1)
Write-Host ("==> 完成：{0}  {1} MB  {2}" -f $exe.FullName, $mb, $buildTime) -ForegroundColor Green
# 7. NSIS 安装包：按顺序查找 makensis；失败或缺失只告警，保留便携 exe，脚本仍成功退出。
$nsis = $null
$nsisCandidates = @()
if ($env:NSIS_HOME) { $nsisCandidates += (Join-Path $env:NSIS_HOME 'makensis.exe') }
$cmd = Get-Command makensis -ErrorAction SilentlyContinue
if ($cmd) { $nsisCandidates += $(if ($cmd.Source) { $cmd.Source } else { $cmd.Path }) }
$nsisCandidates += 'C:\Program Files (x86)\NSIS\makensis.exe'
$nsisCandidates += 'C:\Program Files\NSIS\makensis.exe'
$nsisCandidates += (Join-Path $root '.build\nsis\nsis-3.10\makensis.exe')
foreach ($c in $nsisCandidates) {
  if ($c -and (Test-Path $c)) { $nsis = (Resolve-Path $c).Path; break }
}

$setup = Join-Path $root "dist\doci-v$Version-windows-x64-setup.exe"
if (-not $nsis) {
  Write-Warning '安装包未生成：未找到 makensis.exe（请安装 NSIS 3，或解压到 .build\nsis\nsis-3.10\，或设置 NSIS_HOME 指向 NSIS 目录）。便携版 exe 已生成。'
} else {
  try {
    $sizeKb = [int][math]::Ceiling($exe.Length / 1KB)
    $sizeMb = [int][math]::Ceiling($exe.Length / 1MB)
    $nsisArgs = @(
      "/DAPP_VERSION=$Version",
      "/DAPP_EXE=$($exe.FullName)",
      "/DOUT_FILE=$setup",
      "/DAPP_SIZE_KB=$sizeKb",
      "/DAPP_SIZE_MB=$sizeMb",
      (Join-Path $root 'installer\doci.nsi')
    )
    & $nsis @nsisArgs
    if ($LASTEXITCODE -ne 0) {
      Write-Warning "安装包未生成：makensis 退出码 $LASTEXITCODE（请检查 installer\doci.nsi 与 makensis 参数/权限）。便携版 exe 已生成：$($exe.FullName)"
    } elseif (Test-Path $setup) {
      $s = Get-Item $setup
      $sMb = [math]::Round($s.Length / 1MB, 1)
      Write-Host ("==> 安装包：{0}  {1} MB" -f $s.FullName, $sMb) -ForegroundColor Green
    } else {
      Write-Warning "安装包未生成：makensis 返回成功但未找到 $setup。便携版 exe 已生成：$($exe.FullName)"
    }
  } catch {
    Write-Warning "安装包未生成：$($_.Exception.Message)（请检查 NSIS 安装与 installer\doci.nsi）。便携版 exe 已生成：$($exe.FullName)"
  }
}