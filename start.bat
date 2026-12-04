@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

set MIN_NODE_MAJOR=22

echo == MQTTPingTrackerAPI prelaunch check ==

where node >nul 2>nul
if errorlevel 1 (
  echo ERROR: Node.js is not installed or not on PATH.
  echo Install Node.js %MIN_NODE_MAJOR%+ from https://nodejs.org/ and re-run this script.
  pause
  exit /b 1
)

for /f "tokens=*" %%v in ('node -p "process.versions.node.split('.')[0]"') do set NODE_MAJOR=%%v
if !NODE_MAJOR! LSS %MIN_NODE_MAJOR% (
  echo ERROR: Node.js %MIN_NODE_MAJOR%+ is required. Found:
  node -v
  echo Install a newer Node.js from https://nodejs.org/ and re-run this script.
  pause
  exit /b 1
)
echo|set /p="Node OK: "
node -v

where npm >nul 2>nul
if errorlevel 1 (
  echo ERROR: npm was not found even though Node.js is installed. Reinstall Node.js from https://nodejs.org/.
  pause
  exit /b 1
)

if not exist ".env" (
  if exist ".env.example" (
    echo No .env found - creating one from .env.example
    copy /y ".env.example" ".env" >nul
  ) else (
    echo WARNING: no .env or .env.example found; the app will use its built-in defaults.
  )
)

set NEED_INSTALL=0
if not exist "node_modules" set NEED_INSTALL=1
if not exist "node_modules\.package-lock.json" set NEED_INSTALL=1

if !NEED_INSTALL! EQU 1 (
  echo Installing dependencies ^(npm install^)...
  call npm install
  if errorlevel 1 (
    echo ERROR: npm install failed. See the output above for details.
    pause
    exit /b 1
  )
) else (
  echo Dependencies already installed
)

echo Running tests...
call npm test
if errorlevel 1 (
  echo ERROR: Tests failed. See the output above for details.
  pause
  exit /b 1
)

set MQTT_HOST_VALUE=localhost
set MQTT_PORT_VALUE=1883
set PORT_VALUE=3003
set WEB_ROOT_VALUE=
if exist ".env" (
  for /f "usebackq tokens=1,* delims==" %%a in (`findstr /b /r "^MQTT_HOST=" ".env"`) do set MQTT_HOST_VALUE=%%b
  for /f "usebackq tokens=1,* delims==" %%a in (`findstr /b /r "^MQTT_PORT=" ".env"`) do set MQTT_PORT_VALUE=%%b
  for /f "usebackq tokens=1,* delims==" %%a in (`findstr /b /r "^APIPORT=" ".env"`) do set PORT_VALUE=%%b
  for /f "usebackq tokens=1,* delims==" %%a in (`findstr /b /r "^WEB_ROOT=" ".env"`) do set WEB_ROOT_VALUE=%%b
)

where powershell >nul 2>nul
if not errorlevel 1 (
  echo Checking MQTT broker at !MQTT_HOST_VALUE!:!MQTT_PORT_VALUE!...
  powershell -NoProfile -Command "$c = New-Object Net.Sockets.TcpClient; $iar = $c.BeginConnect('!MQTT_HOST_VALUE!', !MQTT_PORT_VALUE!, $null, $null); if ($iar.AsyncWaitHandle.WaitOne(3000)) { try { $c.EndConnect($iar); exit 0 } catch { exit 1 } } else { exit 1 }" >nul 2>nul
  if errorlevel 1 (
    echo WARNING: can't reach MQTT broker at !MQTT_HOST_VALUE!:!MQTT_PORT_VALUE!. src/index.js awaits mqttApi.ready^(^) before it starts listening on HTTP, so the health check below may hang until the broker is reachable ^(it keeps retrying in the background^).
  ) else (
    echo MQTT broker reachable
  )
)

rem Rebuild the PWA when the server is set to serve web/dist, so the page
rem always matches the code (and the version in package.json). Any other
rem WEB_ROOT is served as-is.
set BUILD_WEB=0
for %%w in (web/dist web/dist/ ./web/dist web\dist web\dist\ .\web\dist) do if /i "!WEB_ROOT_VALUE!"=="%%w" set BUILD_WEB=1
if "!WEB_ROOT_VALUE!"=="" (
  echo WEB_ROOT is empty: serving the API only. Set WEB_ROOT=web/dist in .env to serve the PWA.
)
if !BUILD_WEB! EQU 1 (
  if not exist "web\node_modules\.package-lock.json" (
    echo Installing web dependencies ^(npm install in web\^)...
    pushd web
    call npm install
    set WEB_ERR=!errorlevel!
    popd
    if not "!WEB_ERR!"=="0" (
      echo ERROR: npm install in web\ failed. See the output above for details.
      pause
      exit /b 1
    )
  )
  echo Building the PWA ^(web\dist^)...
  pushd web
  call npm run build
  set WEB_ERR=!errorlevel!
  popd
  if not "!WEB_ERR!"=="0" (
    echo ERROR: PWA build failed. See the output above for details.
    pause
    exit /b 1
  )
)

rem netstat lists every listener, including Docker Desktop's port forward for
rem the dev compose stack.
netstat -ano -p tcp | findstr /r /c:":!PORT_VALUE! .*LISTENING" >nul 2>nul
if not errorlevel 1 (
  echo ERROR: port !PORT_VALUE! is already in use, so the server can't start.
  where docker >nul 2>nul
  if not errorlevel 1 (
    for /f "usebackq tokens=*" %%c in (`docker ps --filter "publish=!PORT_VALUE!" --format "{{.Names}}" 2^>nul`) do (
      echo Docker container '%%c' holds it. For the dev stack run: docker compose -f compose.yaml -f compose.dev.yaml down
    )
  )
  pause
  exit /b 1
)

echo == Starting MQTTPingTrackerAPI on port !PORT_VALUE! ==

start "MQTTPingTrackerAPI" cmd /k npm start

set TRIES=0
:waitloop
curl -s -o nul -w "%%{http_code}" http://localhost:!PORT_VALUE!/health > "%TEMP%\mqttpingtrackerapi_health.txt" 2>nul
set /p HEALTH_CODE=<"%TEMP%\mqttpingtrackerapi_health.txt"
if "!HEALTH_CODE!"=="200" (
  echo Server is up at http://localhost:!PORT_VALUE!
  echo Docs at http://localhost:!PORT_VALUE!/api/docs
  goto done
)
set /a TRIES+=1
if !TRIES! GEQ 60 (
  echo WARNING: server did not report healthy within 60s. It may still be waiting on the MQTT broker to connect - check the MQTTPingTrackerAPI window for errors.
  goto done
)
timeout /t 1 >nul
goto waitloop

:done
del "%TEMP%\mqttpingtrackerapi_health.txt" >nul 2>nul
endlocal
