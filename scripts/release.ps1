# Builds the signed PellPad installer and publishes it as a GitHub release.
#   .\scripts\release.ps1 -Version 0.2.0
# The release notes come from the "## [0.2.0]" section of CHANGELOG.md (write it first).
# -Notes "..." overrides them.
# Needs: gh (signed in), your update key (default %USERPROFILE%\.tauri\pellpad.key + .pub).
param(
  [Parameter(Mandatory)] [string] $Version,
  [string] $Notes = '',
  [string] $Key = "$env:USERPROFILE\.tauri\pellpad.key",
  [switch] $Draft
)
$ErrorActionPreference = 'Stop'
# Windows PowerShell 5.1 reads and writes ANSI by default: always use UTF-8 without BOM.
$utf8 = New-Object System.Text.UTF8Encoding $false
function Read-Text($path) { [IO.File]::ReadAllText($path, $utf8) }
function Write-Text($path, $text) { [IO.File]::WriteAllText($path, $text, $utf8) }
$root = Resolve-Path (Join-Path $PSScriptRoot '..')
$confPath = Join-Path $root 'src-tauri\tauri.conf.json'
$conf = Read-Text $confPath | ConvertFrom-Json

# 1. The key must match the public key compiled into the app, or nobody could install the update.
if (-not (Test-Path $Key) -or -not (Test-Path "$Key.pub")) { throw "Update-Schlüssel nicht gefunden: $Key (und $Key.pub)" }
$pub = (Read-Text "$Key.pub").Trim()
if ($conf.plugins.updater.pubkey -ne $pub) { throw "Der öffentliche Schlüssel in tauri.conf.json passt nicht zu $Key.pub." }
$endpoint = $conf.plugins.updater.endpoints[0]
if ($endpoint -notmatch 'github\.com/([^/]+/[^/]+)/releases') { throw "Update-Adresse in tauri.conf.json ist nicht gesetzt: $endpoint" }
$repo = $Matches[1]

# 2a. Release notes: the version's section of CHANGELOG.md, also shown in the app.
if (-not $Notes) {
  $log = Read-Text (Join-Path $root 'CHANGELOG.md')
  $m = [regex]::Match($log, "(?ms)^## \[$([regex]::Escape($Version))\][^\n]*\n(.*?)(?=^## \[|\z)")
  if (-not $m.Success -or -not $m.Groups[1].Value.Trim()) { throw "CHANGELOG.md hat keinen Abschnitt `"## [$Version]`". Bitte zuerst eintragen." }
  $Notes = $m.Groups[1].Value.Trim()
}

# 2. Version: never go backwards (the app refuses older versions anyway). The first release may
#    use the version that is already set; GitHub refuses a tag that exists.
if ([version]$Version -lt [version]$conf.version) { throw "Version $Version ist älter als $($conf.version)." }
Write-Text $confPath ((Read-Text $confPath) -replace '"version": "[^"]+"', "`"version`": `"$Version`"")
$cargo = Join-Path $root 'src-tauri\Cargo.toml'
Write-Text $cargo ((Read-Text $cargo) -replace '(?m)^version = "[^"]+"', "version = `"$Version`"")

# 3. Bundled Git, hash-checked.
& (Join-Path $PSScriptRoot 'fetch-git.ps1')

# 4. Build and sign. The key password is typed by you and only lives in this process.
$pw = Read-Host "Passwort für den Update-Schlüssel" -AsSecureString
$env:TAURI_SIGNING_PRIVATE_KEY = Read-Text $Key
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($pw))
try {
  Push-Location $root
  npx tauri build
  if ($LASTEXITCODE -ne 0) { throw "Build fehlgeschlagen." }
} finally {
  Pop-Location
  Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY, Env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD -ErrorAction SilentlyContinue
}

$target = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $root 'src-tauri\target' }
$setup = Join-Path $target "release\bundle\nsis\PellPad_${Version}_x64-setup.exe"
if (-not (Test-Path "$setup.sig")) { throw "Signatur fehlt: $setup.sig" }

# 5. latest.json for the updater.
$asset = Split-Path $setup -Leaf
$latest = [ordered]@{
  version  = $Version
  notes    = $Notes
  pub_date = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  platforms = @{ 'windows-x86_64' = @{
    signature = (Read-Text "$setup.sig").Trim()
    url = "https://github.com/$repo/releases/download/v$Version/$asset" } }
}
$latestPath = Join-Path (Split-Path $setup) 'latest.json'
Write-Text $latestPath ($latest | ConvertTo-Json -Depth 5)

# 6. Commit the version bump, so the tag points at the source this installer was built from.
Push-Location $root
try {
  git add src-tauri/tauri.conf.json src-tauri/Cargo.toml src-tauri/Cargo.lock CHANGELOG.md
  git diff --cached --quiet
  if ($LASTEXITCODE -ne 0) { git commit -q -m "Version $Version"; if ($LASTEXITCODE -ne 0) { throw "Commit fehlgeschlagen." } }
  git push -q
  if ($LASTEXITCODE -ne 0) { throw "Push fehlgeschlagen." }
  $commit = (git rev-parse HEAD).Trim()
} finally { Pop-Location }

# 7. Publish.
# Notes go in as a UTF-8 file: as an argument, Windows PowerShell 5.1 would mangle umlauts and quotes.
$notesPath = Join-Path (Split-Path $setup) 'release-notes.md'
Write-Text $notesPath $Notes
$ghArgs = @("v$Version", $setup, $latestPath, '--repo', $repo, '--target', $commit, '--title', "PellPad $Version", '--notes-file', $notesPath)
if ($Draft) { $ghArgs += '--draft' }
gh release create @ghArgs
Write-Host "Veröffentlicht: https://github.com/$repo/releases/tag/v$Version"
