@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
set "oldCodePage="
set "ERRORLEVEL="
for /f "tokens=2 delims=:" %%p in ('"%SystemRoot%\System32\chcp.com"') do set "oldCodePage=%%p"
"%SystemRoot%\System32\chcp.com" 65001 >nul
set "PYTHONPATH="
set "PYTHONHOME="
set "PSModulePath=%SystemRoot%\System32\WindowsPowerShell\v1.0\Modules"
set "OPENBLAS_NUM_THREADS=1"
set "OMP_NUM_THREADS=1"
echo.
echo   ProbeSplit    /    Windows x64
echo   断点罗盘 · 整板检查
echo   正在核对运行文件，初次解压可能需要稍等片刻。
echo.
rem Only the three fixed official archives in the byte-pinned manifest.
rem Use stock Windows PowerShell and curl. No policy or machine settings change.
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -Command ^
  "$ErrorActionPreference='Stop';" ^
  "if(-not [Environment]::Is64BitProcess -or $env:PROCESSOR_ARCHITECTURE -ne 'AMD64'){throw 'Windows x64 required'};" ^
  "$lock=Get-Item -LiteralPath 'windows\runtime.lock.json';" ^
  "if((Get-FileHash -LiteralPath $lock.FullName -Algorithm SHA256).Hash -ne 'eb7004a05c7cf95f44427f5ded3c33d3f5eb108050bd146dcc3fb7fd9a92a188'){throw 'Changed runtime.lock.json'};" ^
  "$packages=Get-Content -LiteralPath $lock.FullName -Raw -Encoding UTF8 | ConvertFrom-Json;" ^
  "function Assert-OrdinaryPath($item){if(($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0){throw 'No junctions or links in win-local'}};" ^
  "function Confirm-Archive($path,$spec){$item=Get-Item -LiteralPath $path -Force;Assert-OrdinaryPath $item;if($item.Length -ne $spec.bytes -or (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $spec.sha256){throw ('File mismatch: '+$spec.file)}};" ^
  "$root=Join-Path (Get-Location).Path 'win-local';$cache=Join-Path $root 'archives';$py=Join-Path $root 'python-3.14.11';" ^
  "foreach($dir in @($root,$cache)){if(-not (Test-Path -LiteralPath $dir)){[void][IO.Directory]::CreateDirectory($dir)};Assert-OrdinaryPath (Get-Item -LiteralPath $dir -Force)};" ^
  "$consent=$false;foreach($pkg in $packages){" ^
  "$path=Join-Path $cache $pkg.file;if(-not (Test-Path -LiteralPath $path)){" ^
  "if(-not $consent){Write-Host '首次运行需从 python.org 和 files.pythonhosted.org 下载缺少的文件，合计最多 27.3 MB。';" ^
  "Write-Host '仅准备本文件夹的 win-local，不安装到系统。也可手工放入 archives 后离线运行。';" ^
  "Write-Host '输入 Y 并回车同意下载，其他键取消。  Download runtime? [y/N]';" ^
  "if([Console]::ReadLine() -ne 'Y'){exit 2};$consent=$true};" ^
  "Write-Host ('Downloading '+$pkg.file);$part=Join-Path $cache ([Guid]::NewGuid().ToString('N')+'.part');" ^
  "$curl=Join-Path $env:SystemRoot 'System32\curl.exe';" ^
  "& $curl -q --fail --proto '=https' --show-error --connect-timeout 20 --max-time 240 --retry 3 --output $part $pkg.url;" ^
  "if($LASTEXITCODE){throw 'Download failed. See plan/windows.md for local files.'};" ^
  "Confirm-Archive $part $pkg;[IO.File]::Move($part,$path)};Confirm-Archive $path $pkg};" ^
  "Add-Type -AssemblyName System.IO.Compression.FileSystem;" ^
  "$zip=Join-Path $cache $packages[0].file;" ^
  "if(-not (Test-Path -LiteralPath $py)){[IO.Compression.ZipFile]::ExtractToDirectory($zip,$py)};" ^
  "Assert-OrdinaryPath (Get-Item -LiteralPath $py -Force);$z=[IO.Compression.ZipFile]::OpenRead($zip);" ^
  "try{if(@(Get-ChildItem -LiteralPath $py -Force).Count -ne $z.Entries.Count){throw 'Unexpected runtime files'};" ^
  "foreach($entry in $z.Entries){$file=Get-Item -LiteralPath (Join-Path $py $entry.Name) -Force;Assert-OrdinaryPath $file;" ^
  "$stream=$entry.Open();try{$sha=(Get-FileHash -InputStream $stream -Algorithm SHA256).Hash}finally{$stream.Dispose()};" ^
  "if($sha -ne (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash){throw ('Changed runtime: '+$entry.Name)}}}finally{$z.Dispose()};" ^
  "Write-Host '  3 / 3   已核对 Python、NumPy、Shapely 文件。'"
if "%ERRORLEVEL%"=="2" goto cancelled
if not "%ERRORLEVEL%"=="0" goto failed
"win-local\python-3.14.11\python.exe" -I -B -X utf8 "windows\start.py"
if not "%ERRORLEVEL%"=="0" goto failed
if defined oldCodePage "%SystemRoot%\System32\chcp.com" %oldCodePage% >nul
popd
exit /b 0
:cancelled
if defined oldCodePage "%SystemRoot%\System32\chcp.com" %oldCodePage% >nul
popd
exit /b 2
:failed
echo.
echo   启动或复核未通过。请查阅 plan\windows.md，或直接打开 docs\index.html 体验。
echo   请勿关闭系统保护或忽略文件校验错误。
pause
if defined oldCodePage "%SystemRoot%\System32\chcp.com" %oldCodePage% >nul
popd
exit /b 1
