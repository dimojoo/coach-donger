@echo off
setlocal
cd /d "%~dp0"

if exist "%~dp0installer\League-of-Legends-Coach-Setup.exe" (
  echo Launching bundled League of Legends Coach installer...
  start "" "%~dp0installer\League-of-Legends-Coach-Setup.exe"
  exit /b 0
)

echo Downloading latest prebuilt League of Legends Coach installer from GitHub Releases...
set "DEST=%TEMP%\League-of-Legends-Coach-Setup.exe"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$rel = Invoke-RestMethod -Uri 'https://api.github.com/repos/dimojoo/league-of-legends-coach/releases/latest';" ^
  "$asset = $rel.assets | Where-Object { $_.name -like '*.exe' } | Select-Object -First 1;" ^
  "if (-not $asset) { throw 'Installer asset not found on latest release.' };" ^
  "Invoke-WebRequest -Uri $asset.browser_download_url -OutFile '%DEST%';"
if errorlevel 1 (
  echo Could not download installer automatically. Opening GitHub Releases page...
  start "" "https://github.com/dimojoo/league-of-legends-coach/releases/latest"
  pause
  exit /b 1
)
start "" "%DEST%"
exit /b 0
