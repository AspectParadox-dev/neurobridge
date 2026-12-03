<#
  update_github_token.ps1 — saves a new GitHub token into this repo's git remote so
  pushes and build_ios.bat work. Called by update_github_token.bat.

  The token needs the "repo" and "workflow" permissions (workflow is required to
  push the iPhone build file under .github/workflows/).
#>
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Set-Location (Split-Path -Parent $PSScriptRoot)

$secure = Read-Host 'Paste the new token (it stays hidden) and press Enter' -AsSecureString
$token = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)).Trim()
if (-not $token) { Write-Host 'No token entered.' -ForegroundColor Red; exit 1 }

try {
  $response = Invoke-WebRequest -Uri 'https://api.github.com/user' -UseBasicParsing -Headers @{
    Authorization = "Bearer $token"; 'User-Agent' = 'neurobridge-token-check'
  }
} catch {
  Write-Host 'GitHub rejected that token. Check you copied all of it.' -ForegroundColor Red
  exit 1
}

$login = ($response.Content | ConvertFrom-Json).login
$scopes = "$($response.Headers['X-OAuth-Scopes'])"
if ($scopes -and ($scopes -notmatch '\bworkflow\b' -or $scopes -notmatch '\brepo\b')) {
  Write-Host "That token works but is missing a permission. It has: $scopes" -ForegroundColor Red
  Write-Host 'Create a new one with both "repo" and "workflow" ticked.' -ForegroundColor Red
  exit 1
}

git remote set-url origin "https://${login}:$token@github.com/AspectParadox-dev/neurobridge.git"
git ls-remote --heads origin | Out-Null
if ($LASTEXITCODE -ne 0) { Write-Host 'Saved, but git could not reach the repo.' -ForegroundColor Red; exit 1 }
Write-Host "Saved. Signed in to GitHub as $login." -ForegroundColor Green
