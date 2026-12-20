# Fetches the PortableGit that the PellPad installer brings along and checks its SHA-256.
# Pinned version: change $Version and $Sha256 together (hash from the Git for Windows release page).
$ErrorActionPreference = 'Stop'
$Version = '2.56.1.windows.2'
$File    = 'PortableGit-2.56.1.2-64-bit.7z.exe'
$Sha256  = '61c3b2828a05e801c8b0f70abfd6df3d8af8c25dfd117d96aadb28f6f326f391'
$Target  = Join-Path $PSScriptRoot '..\src-tauri\installer\git\PortableGit-64-bit.7z.exe'

function Test-Hash($p) { (Get-FileHash $p -Algorithm SHA256).Hash.ToLower() -eq $Sha256 }

if ((Test-Path $Target) -and (Test-Hash $Target)) { Write-Host "PortableGit $Version ist vorhanden und geprüft."; return }
$tmp = "$Target.download"
Write-Host "Lade $File ..."
Invoke-WebRequest "https://github.com/git-for-windows/git/releases/download/v$Version/$File" -OutFile $tmp -UseBasicParsing
if (-not (Test-Hash $tmp)) { Remove-Item $tmp; throw "SHA-256 von $File stimmt nicht. Abbruch." }
Move-Item $tmp $Target -Force
Write-Host "PortableGit $Version geladen und geprüft."
