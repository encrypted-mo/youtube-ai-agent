# Lumen Flow launcher for Windows: one double-click (or `powershell -ExecutionPolicy Bypass -File start-lumen.ps1`)
# starts everything the Kidz Ulagam Google Flow clips need, and keeps it running:
#
#   - asks for your studio address and FLOW_WORKER_SECRET once, then remembers them (your Windows user only);
#   - downloads the latest Lumen Flow worker from GitHub each time you start it;
#   - starts flow-mcp (npm run studio) in its own window if it isn't running;
#   - keeps the PC awake while it runs (the screen may still turn off);
#   - restarts the worker if it ever stops or crashes.
#
# Close this window (or press Ctrl+C) to stop. Run it again to start.

# npm and node write warnings to stderr; in Windows PowerShell 5 "Stop" would turn those into crashes.
$ErrorActionPreference = "Continue"

# -Channel "Juu-Muu": a second, separate Flow setup for one channel, signed in to that channel's own Google
# account. It gets its own Chrome profile, flow-mcp data, ports, credit budget and worker, so each account only
# makes clips for its own channel. Without -Channel this is the shared worker for every other Flow channel.
$Channel = ""
$ci = [Array]::IndexOf([string[]]$args, "-Channel")
if ($ci -ge 0 -and $ci + 1 -lt $args.Count) { $Channel = "$($args[$ci + 1])".Trim() }
if ($Channel) {
  $Slug = ($Channel.ToLower() -replace '[^a-z0-9]+', '-').Trim('-')
  $FlowPort = 8788; $CdpPort = 9334; $FlowHome = Join-Path $HOME ".flow-mcp-$Slug"
} else {
  $Slug = ""; $FlowPort = 8787; $CdpPort = 9333; $FlowHome = Join-Path $HOME ".flow-mcp"
}
$env:FLOW_CHANNEL = $Channel; $env:FLOW_MCP_PORT = "$FlowPort"; $env:FLOW_MCP_CDP_PORT = "$CdpPort"; $env:FLOW_MCP_HOME = $FlowHome
$Suffix = if ($Slug) { "-$Slug" } else { "" }
try { $Host.UI.RawUI.WindowTitle = "Lumen Flow$(if ($Channel) { " - $Channel" })" } catch {}
$Log = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) "start-lumen$Suffix.log"
try { Start-Transcript -Path $Log -Append | Out-Null } catch {}
# Never close silently: show what went wrong and wait, so the window can be read.
trap {
  Write-Host "`nSomething went wrong: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host "Details are in $Log. Send that file (or this text) to get it fixed." -ForegroundColor Yellow
  Read-Host "Press Enter to close"
  exit 1
}
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Worker = Join-Path $Here "flow-worker$Suffix.mjs"
$WorkerUrl = "https://raw.githubusercontent.com/encrypted-mo/youtube-ai-agent/claude/epic-cannon-4u9o4s/cloud/flow/flow-worker.mjs"
$FlowMcp = Join-Path $HOME "flow-mcp"

function Say($text, $color = "Cyan") { Write-Host "[$(Get-Date -Format 'HH:mm:ss')] $text" -ForegroundColor $color }

if ($args -contains "-Reset") {
  foreach ($n in "LUMEN_URL", "FLOW_WORKER_SECRET", "FLOW_DAILY_CREDITS") { [Environment]::SetEnvironmentVariable($n, $null, "User") }
  Say "Saved settings cleared; run the launcher again to enter new ones." "Yellow"
  exit
}

# 1. Settings, asked once and remembered for this Windows user.
function Setting($name, $prompt, $default = "", $pattern = ".", [switch]$Quiet) {
  $value = [Environment]::GetEnvironmentVariable($name, "User")
  # Settings with a known default never ask: the default is used and remembered.
  if ($Quiet -and (-not $value -or "$value".Trim() -notmatch $pattern)) { $value = $default; [Environment]::SetEnvironmentVariable($name, $value, "User") }
  # A saved value that doesn't look right (e.g. a pasted command) is asked for again.
  if ($value -and "$value".Trim() -notmatch $pattern) {
    Write-Host "The saved $name doesn't look right ('$value'); please enter it again." -ForegroundColor Yellow
    $value = $null
  }
  if (-not $value) {
    while (-not $value) {
      $value = Read-Host "$prompt$(if ($default) { " [$default]" })"
      if (-not $value) { $value = $default }
      if (-not $value) { Write-Host "This one is needed." -ForegroundColor Yellow }
      elseif ("$value".Trim().Trim('"') -notmatch $pattern) {
        Write-Host "'$value' doesn't look right. Press Enter to use the value in [brackets], or type it again." -ForegroundColor Yellow
        $value = $null
      }
    }
    $value = "$value".Trim().Trim('"')
    [Environment]::SetEnvironmentVariable($name, $value, "User")
  }
  Set-Item -Path "Env:$name" -Value "$value".Trim()
}
Setting "LUMEN_URL" "Your studio address" "https://youtube-ai-agent-cloud-steel.vercel.app" '^https?://\S+$' -Quiet
Setting "FLOW_WORKER_SECRET" "FLOW_WORKER_SECRET (the same value as in Vercel)" "" '^\S{32,}$'
Setting "FLOW_DAILY_CREDITS" "Google Flow credits you can spend per day" "25" '^\d+$' -Quiet
Say "Settings loaded (to change them later: run with -Reset)."

# 2. Node.js must be installed.
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Say "Node.js isn't installed. Install the LTS version from https://nodejs.org, then run this again." "Red"
  Read-Host "Press Enter to close"; exit 1
}

# 3. Keep the PC awake while this window is open.
try {
  Add-Type -Namespace Lumen -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);' -ErrorAction Stop
  # ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED: Chrome stops drawing Flow's page when the
  # screen sleeps or locks, and then finished clips can't be found, so the screen stays on too.
  [Lumen.Power]::SetThreadExecutionState([uint32]2147483651) | Out-Null
  Say "The PC and screen will stay awake while this window is open."
} catch {
  Say "Couldn't keep the PC awake automatically; set Sleep to Never in Windows power settings." "Yellow"
}

# 4. flow-mcp: install once if missing, then make sure its studio is running.
function FlowMcpUp {
  try { (Invoke-RestMethod "http://127.0.0.1:$FlowPort/api/health" -TimeoutSec 3 -ErrorAction Stop).name -eq "flow-mcp" } catch { $false }
}
if (-not (Test-Path (Join-Path $FlowMcp "package.json"))) {
  Say "Installing flow-mcp (first run only)..."
  $zip = Join-Path $HOME "flow-mcp.zip"
  Invoke-WebRequest "https://github.com/GTAI-1/flow-mcp/archive/refs/heads/main.zip" -OutFile $zip -UseBasicParsing -ErrorAction Stop
  Expand-Archive $zip -DestinationPath $HOME -Force
  if (Test-Path (Join-Path $HOME "flow-mcp-main")) { Move-Item (Join-Path $HOME "flow-mcp-main") $FlowMcp -Force }
  Push-Location $FlowMcp; npm install; npm run build
  Say "Sign in to Google in the Chrome window that opens, open https://labs.google/flow once, then close it." "Yellow"
  npm run login; Pop-Location
}
# flow-mcp's Chrome. Started here (flow-mcp attaches to it) so Chrome keeps drawing the Flow page while the
# window is minimized or covered: otherwise Flow's grid never shows the finished clip and every clip fails
# with "locator.waitFor: Timeout" after it was already paid for.
function ChromeUp {
  try { $null = Invoke-RestMethod "http://127.0.0.1:$CdpPort/json/version" -TimeoutSec 2 -ErrorAction Stop; $true } catch { $false }
}
function StartFlowChrome {
  if (ChromeUp) { return }
  $chrome = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
  ) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
  if (-not $chrome) { Say "Chrome not found; flow-mcp will start its own." "Yellow"; return }
  $profileDir = Join-Path $FlowHome "chrome-profile"
  Start-Process $chrome -ArgumentList "--user-data-dir=`"$profileDir`"", "--remote-debugging-port=$CdpPort", "--no-first-run", "--no-default-browser-check",
    "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "https://labs.google/fx/tools/flow" | Out-Null
  for ($i = 0; $i -lt 20 -and -not (ChromeUp); $i++) { Start-Sleep 1 }
  Say "Started Flow's Chrome so it keeps working while minimized." "Green"
}

# Small fixes to flow-mcp for changes Google made to the Flow page (the operator approved applying these
# automatically), applied to the local copy on every start until flow-mcp ships them itself. Each is a
# fixed, reviewed text replacement; flow-mcp is rebuilt and restarted only when one of them changed something.
function PatchFlowMcp {
  $file = Join-Path $FlowMcp "src\flow.ts"
  if (-not (Test-Path $file)) { return }
  $code = Get-Content $file -Raw
  $fixed = $code
  # Flow now shows two "credits" links: the clip's cost ("20 credits") and an "Add AI credits" button, which
  # made flow-mcp's strict lookup fail before every clip. Pick the one that holds a number (also replaces the
  # earlier .first() fix, which picked the button).
  $costLink = 'getByRole("link", { name: /credits?$/ }).filter({ hasText: /\d/ }).first().innerText()'
  $fixed = $fixed.Replace('getByRole("link", { name: /credits?$/ }).first().innerText()', $costLink)
  $fixed = $fixed.Replace('getByRole("link", { name: /credits?$/ }).innerText()', $costLink)
  if ($fixed -eq $code) { return }
  Set-Content -Path $file -Value $fixed -NoNewline
  Say "Applied a fix for a Flow page change to flow-mcp; rebuilding it..." "Yellow"
  Push-Location $FlowMcp; npm run build; Pop-Location
  # A flow-mcp that is already running still has the old code: stop it so it restarts with the fix.
  Get-NetTCPConnection -LocalPort $FlowPort -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
  Start-Sleep 2
}

function StartFlowMcp {
  PatchFlowMcp
  StartFlowChrome
  if (FlowMcpUp) { return }
  Say "Starting flow-mcp in its own window..."
  Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$FlowMcp'; npm run studio" | Out-Null
  for ($i = 0; $i -lt 30 -and -not (FlowMcpUp); $i++) { Start-Sleep 2 }
  if (FlowMcpUp) { Say "flow-mcp is running. Keep a Flow project open in its Chrome window." "Green" }
  else { Say "flow-mcp didn't answer yet; the worker will keep checking." "Yellow" }
}
StartFlowMcp

# Google sign-in: if flow-mcp reports it's signed out, open the sign-in window once and wait for it.
function EnsureSignedIn {
  if (-not (FlowMcpUp)) { return }
  $tokenFile = Join-Path $FlowHome "token"
  if (-not (Test-Path $tokenFile)) { return }
  try {
    $status = Invoke-RestMethod "http://127.0.0.1:$FlowPort/api/status" -Method Post -ContentType "application/json" -Body '{"detailed":false}' -Headers @{ "x-flow-token" = (Get-Content $tokenFile -Raw).Trim() } -TimeoutSec 20 -ErrorAction Stop
  } catch { return }
  if ($status.flow -and $status.flow.signedIn -eq $false) {
    Say "Google is signed out of Flow. A Chrome window opens: sign in, open https://labs.google/flow, then close that window." "Yellow"
    Push-Location $FlowMcp; npm run login; Pop-Location
  } elseif ($status.flow -and $status.flow.inProject -eq $false) {
    Say "Open (or create) a project in the flow-mcp Chrome window at https://labs.google/flow; the worker waits for it." "Yellow"
  }
}
EnsureSignedIn

# 5. Run the worker, always the latest version, and bring it back if it stops.
$restarts = 0
while ($true) {
  try {
    Invoke-WebRequest $WorkerUrl -OutFile "$Worker.new" -TimeoutSec 30 -UseBasicParsing -ErrorAction Stop
    if ((Get-Content "$Worker.new" -Raw) -match "Lumen") { Move-Item "$Worker.new" $Worker -Force; Say "Worker is up to date." }
  } catch {
    Say "Couldn't download the latest worker ($($_.Exception.Message)); using the copy on disk." "Yellow"
  }
  if (-not (Test-Path $Worker)) { Say "No worker file yet; retrying in 60s." "Red"; Start-Sleep 60; continue }

  StartFlowMcp
  EnsureSignedIn
  Say "Starting the Lumen Flow worker..." "Green"
  node $Worker
  $restarts++
  $wait = [Math]::Min(300, 15 * $restarts)
  Say "The worker stopped (exit code $LASTEXITCODE). Restarting in $wait s... (close this window to stop)" "Yellow"
  Start-Sleep $wait
}
