# QuantBit (QB) Zero-Dependency Windows x64 Installer
# Usage: irm https://raw.githubusercontent.com/M-S-A-K/homebrew-qb/main/install.ps1 | iex
param(
  [string]$Repo = $(if ($env:QB_DIST_REPO) { $env:QB_DIST_REPO } else { "M-S-A-K/homebrew-qb" }),
  [string]$Version = "",
  [string]$FromDist = "",
  [string]$Prefix = $(if ($env:QB_PREFIX) { $env:QB_PREFIX } else { Join-Path $env:LOCALAPPDATA "QuantBit" })
)

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$work = Join-Path ([System.IO.Path]::GetTempPath()) ("qb_install_" + [System.Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $work -Force | Out-Null

try {
  $sumsPath = Join-Path $work "SHA256SUMS.txt"
  if ($FromDist -ne "") {
    Copy-Item (Join-Path $FromDist "SHA256SUMS.txt") $sumsPath -Force
  } else {
    if ($Version -ne "") {
      $base = "https://github.com/$Repo/releases/download/v$($Version.TrimStart('v'))"
    } else {
      $resolved = ""
      try {
        $man = Invoke-RestMethod -Uri "https://raw.githubusercontent.com/$Repo/main/manifest.json" -UseBasicParsing -ErrorAction Stop
        if ($man.version) { $resolved = [string]$man.version }
      } catch {
        $resolved = ""
      }
      if ($resolved -ne "") {
        $Version = $resolved
        $base = "https://github.com/$Repo/releases/download/v$($Version.TrimStart('v'))"
      } else {
        $base = "https://github.com/$Repo/releases/latest/download"
      }
    }
    Invoke-WebRequest -Uri "$base/SHA256SUMS.txt" -OutFile $sumsPath -UseBasicParsing
  }

  $sumsLines = Get-Content $sumsPath
  $entry = $null
  foreach ($line in $sumsLines) {
    if ($line -match '^([0-9a-fA-F]{64})\s+(quantbit-.*-win-x64\.zip)$') {
      if ($Version -eq "" -or $Matches[2] -eq "quantbit-$($Version.TrimStart('v'))-win-x64.zip") {
        $entry = @{ Hash = $Matches[1].ToLower(); Name = $Matches[2] }
        break
      }
    }
  }
  if ($null -eq $entry) { throw "No win-x64 .zip entry found in SHA256SUMS.txt — aborting" }

  $zipPath = if ($FromDist -ne "") { Join-Path $FromDist $entry.Name } else {
    $p = Join-Path $work $entry.Name
    Invoke-WebRequest -Uri "$base/$($entry.Name)" -OutFile $p -UseBasicParsing
    $p
  }

  $actual = (Get-FileHash -Path $zipPath -Algorithm SHA256).Hash.ToLower()
  if ($actual -ne $entry.Hash) {
    throw "SHA-256 mismatch for $($entry.Name): expected $($entry.Hash), got $actual"
  }
  Write-Host "SHA-256 verified: $($entry.Name)"

  $extDir = Join-Path $work "ext"
  Expand-Archive -Path $zipPath -DestinationPath $extDir -Force

  $binDir = Join-Path $Prefix "bin"
  $shareDir = Join-Path $Prefix "share\quantbit"
  New-Item -ItemType Directory -Path $binDir, $shareDir -Force | Out-Null

  Get-ChildItem (Join-Path $extDir "bin") -File | ForEach-Object {
    $dst = Join-Path $binDir $_.Name
    if (Test-Path $dst) { Move-Item $dst "$dst.old" -Force -ErrorAction SilentlyContinue }
    Copy-Item $_.FullName $dst -Force
    Remove-Item "$dst.old" -Force -ErrorAction SilentlyContinue
  }
  foreach ($sub in @("core", "std")) {
    $srcSub = Join-Path $extDir $sub
    if (Test-Path $srcSub) {
      $dstSub = Join-Path $shareDir $sub
      if (Test-Path $dstSub) { Remove-Item $dstSub -Recurse -Force }
      Copy-Item $srcSub $dstSub -Recurse -Force
    }
  }

  $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
  if ($null -eq $userPath) { $userPath = "" }
  $parts = $userPath -split ';' | Where-Object { $_ -ne "" }
  if ($parts -notcontains $binDir) {
    [Environment]::SetEnvironmentVariable("Path", (($parts + $binDir) -join ';'), "User")
    Write-Host "Added $binDir to User PATH (restart terminal to activate)."
  }

  Write-Host "Installed QuantBit ($($entry.Name)) into $binDir"
  & (Join-Path $binDir "qbq.exe") --version
} finally {
  Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
}
