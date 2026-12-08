<#
  build_ios.ps1 — pushes NeuroBridge to GitHub, starts the iPhone build on GitHub's Mac
  runners, waits for it, and reports the result. Called by build_ios.bat.

  -Mode auto       (default) TestFlight upload if the signing secrets exist, otherwise compile check
  -Mode compile    tests + unsigned iOS build only
  -Mode testflight sign and upload to TestFlight

  Uses the GitHub token already stored in this repo's git remote. The full build log is
  saved to ios_build_log.txt next to build_ios.bat.
#>
param(
  [ValidateSet('auto', 'compile', 'testflight')]
  [string]$Mode = 'auto'
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot
$logFile = Join-Path $repoRoot 'ios_build_log.txt'

function Say([string]$text, [string]$color = 'Gray') { Write-Host $text -ForegroundColor $color }

# ── GitHub access from the git remote ───────────────────────────────────────
$remote = (git remote get-url origin).Trim()
if ($remote -notmatch 'https://(?<auth>[^@]+)@github\.com/(?<owner>[^/]+)/(?<repo>[^/]+?)(\.git)?$') {
  Say 'Could not read a GitHub token from the git remote.' Red
  exit 1
}
# Read every part before the next -match, which overwrites $Matches.
$api = "https://api.github.com/repos/$($Matches.owner)/$($Matches.repo)"
$token = $Matches.auth.Split(':')[-1]
$headers = @{
  Authorization = "Bearer $token"
  Accept = 'application/vnd.github+json'
  'User-Agent' = 'neurobridge-build-script'
  'X-GitHub-Api-Version' = '2022-11-28'
}
function Api([string]$path, [string]$method = 'GET', $body = $null) {
  $params = @{ Uri = "$api$path"; Headers = $headers; Method = $method }
  if ($body) { $params.Body = ($body | ConvertTo-Json -Depth 5); $params.ContentType = 'application/json' }
  Invoke-RestMethod @params
}

# ── Push ────────────────────────────────────────────────────────────────────
$dirty = git status --porcelain
if ($dirty) {
  Say 'Note: some files have changes that are not committed. The cloud build only sees committed code.' Yellow
}
Say 'Pushing to GitHub...' Cyan
# git reports normal progress on stderr, which PowerShell 5.1 treats as fatal under 'Stop'.
$ErrorActionPreference = 'Continue'
git push origin main 2>&1 | ForEach-Object { Say "  $_" }
$pushExit = $LASTEXITCODE
$ErrorActionPreference = 'Stop'
if ($pushExit -ne 0) { Say 'git push failed. If it mentions the token, run update_github_token.bat.' Red; exit 1 }
$sha = (git rev-parse HEAD).Trim()

# ── Decide the mode ─────────────────────────────────────────────────────────
if ($Mode -eq 'auto') {
  try {
    $names = (Api '/actions/secrets?per_page=100').secrets | ForEach-Object { $_.name }
  } catch { $names = @() }
  $needed = 'APPLE_TEAM_ID', 'ASC_KEY_ID', 'ASC_ISSUER_ID', 'ASC_KEY_P8_BASE64', 'IOS_DIST_CERT_P12_BASE64', 'IOS_PROFILE_BASE64'
  $missing = $needed | Where-Object { $names -notcontains $_ }
  if ($missing) {
    $Mode = 'compile'
    Say 'Apple signing is not set up yet (run ios_signing_setup.bat once your Apple account is approved).' Yellow
    Say 'Running the compile check instead: tests + an unsigned iPhone build.' Yellow
  } else {
    $Mode = 'testflight'
  }
}

# ── Start the workflow, retrying when GitHub never gives us a Mac ───────────
# GitHub drops a queued macOS job after about 15 minutes when no runner comes free
# (a known, intermittent capacity problem). Such a run completes with no steps at all,
# so retry it instead of reporting a build failure.
$maxAttempts = 5
$jobs = @()
for ($attempt = 1; $attempt -le $maxAttempts; $attempt++) {
  if ($attempt -gt 1) {
    Say ''
    Say "No Mac was free, so GitHub dropped that build. Trying again ($attempt of $maxAttempts)..." Yellow
    Start-Sleep -Seconds 60
  }

  $run = $null
  if ($Mode -eq 'compile' -and $attempt -eq 1) {
    # A push that changes the app starts a compile run by itself; follow it instead of starting another.
    for ($i = 0; $i -lt 4 -and -not $run; $i++) {
      Start-Sleep -Seconds 5
      $run = (Api "/actions/workflows/ios.yml/runs?event=push&head_sha=$sha&per_page=5").workflow_runs |
        Where-Object { $_.status -ne 'completed' } | Select-Object -First 1
    }
    if ($run) { Say 'Following the compile check that the push started...' Cyan }
  }

  if (-not $run) {
    $started = (Get-Date).ToUniversalTime().AddSeconds(-5)
    $wantTestflight = if ($Mode -eq 'testflight') { 'true' } else { 'false' }
    Say "Starting the $Mode build on GitHub's Mac..." Cyan
    Api '/actions/workflows/ios.yml/dispatches' 'POST' @{ ref = 'main'; inputs = @{ testflight = $wantTestflight } } | Out-Null

    for ($i = 0; $i -lt 24 -and -not $run; $i++) {
      Start-Sleep -Seconds 5
      $runs = (Api "/actions/workflows/ios.yml/runs?event=workflow_dispatch&head_sha=$sha&per_page=10").workflow_runs
      $run = $runs | Where-Object { ([datetime]$_.created_at).ToUniversalTime() -ge $started } | Select-Object -First 1
    }
  }
  if (-not $run) { Say 'The build did not start. Check the Actions tab on GitHub.' Red; exit 1 }
  Say "Build page: $($run.html_url)"
  Say 'This usually takes 15-30 minutes. You can leave this window open.' Gray

  # ── Wait ────────────────────────────────────────────────────────────────────
  $t0 = Get-Date
  $lastStep = ''
  while ($true) {
    Start-Sleep -Seconds 30
    $run = Api "/actions/runs/$($run.id)"
    $jobs = (Api "/actions/runs/$($run.id)/jobs").jobs
    $active = $jobs | ForEach-Object { $_.steps } | Where-Object { $_.status -eq 'in_progress' } | Select-Object -First 1
    $elapsed = [int]((Get-Date) - $t0).TotalMinutes
    if ($active -and $active.name -ne $lastStep) {
      $lastStep = $active.name
      Say ("  [{0,2} min] {1}" -f $elapsed, $lastStep)
    }
    if ($run.status -eq 'completed') { break }
  }

  # A dropped run has no steps on any job. Anything else is a real result.
  if ($jobs | Where-Object { $_.steps.Count -gt 0 }) { break }
}

# ── Report ──────────────────────────────────────────────────────────────────
$log = @()
foreach ($job in $jobs) {
  try {
    $text = Invoke-WebRequest -Uri "$api/actions/jobs/$($job.id)/logs" -Headers $headers -UseBasicParsing
    $log += $text.Content
  } catch { }
}
$log -join "`n" | Out-File -FilePath $logFile -Encoding utf8

Write-Host ''
if ($run.conclusion -eq 'success') {
  if ($Mode -eq 'testflight') {
    Say 'SUCCESS - the app was uploaded to TestFlight.' Green
    Say 'Apple takes 5-15 minutes to process it. Then open TestFlight on your iPhone and tap Install.' Green
  } else {
    Say 'SUCCESS - all tests passed and the iPhone app compiled.' Green
  }
} elseif (-not ($jobs | Where-Object { $_.steps.Count -gt 0 })) {
  # Every attempt waited for a free Mac at GitHub and never got one, so nothing was built.
  Say "NO MAC WAS AVAILABLE - GitHub dropped the build $maxAttempts times." Yellow
  Say 'Nothing is wrong with the code. GitHub is short of Mac machines; try again in a few hours.' Yellow
  Say "Build page: $($run.html_url)"
  exit 1
} else {
  Say "BUILD FAILED ($($run.conclusion))" Red
  foreach ($job in $jobs) {
    $job.steps | Where-Object { $_.conclusion -eq 'failure' } | ForEach-Object { Say "  Failed step: $($_.name)" Red }
  }
  $errors = ($log -join "`n") -split "`n" | Where-Object { $_ -match 'error:|::error::' } | Select-Object -Unique -First 25
  if ($errors) {
    Say 'First errors:' Red
    $errors | ForEach-Object { Say "  $($_.Trim())" }
  }
}
Say "Full log saved to: $logFile"
Say "Build page: $($run.html_url)"
if ($run.conclusion -ne 'success') { exit 1 }
