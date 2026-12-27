param(
    [Parameter(Mandatory = $true)]
    [string]$Version,
    [string]$AppDirectory = (Join-Path $PSScriptRoot "..")
)

$ErrorActionPreference = "Stop"
if ($Version.StartsWith("v", [System.StringComparison]::OrdinalIgnoreCase)) {
    $Version = $Version.Substring(1)
}
$normalizedVersion = $Version
if ($normalizedVersion -notmatch '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?$') {
    throw "Use a semantic version such as v1.2.3 or v1.2.3-rc.1."
}

$appRoot = (Resolve-Path -LiteralPath $AppDirectory).Path
$cargoPath = Join-Path $appRoot "Cargo.toml"
$lockPath = Join-Path $appRoot "Cargo.lock"
$tauriPath = Join-Path $appRoot "tauri.conf.json"
$launcherPath = Join-Path (Join-Path $appRoot "ui") "launch.js"
$utf8WithoutBom = New-Object System.Text.UTF8Encoding($false)

$cargoText = [System.IO.File]::ReadAllText($cargoPath)
$newline = if ($cargoText.Contains("`r`n")) { "`r`n" } else { "`n" }
$cargoLines = [regex]::Split($cargoText, "\r\n|\n|\r")
$insidePackage = $false
$cargoVersionCount = 0
for ($index = 0; $index -lt $cargoLines.Length; $index++) {
    if ($cargoLines[$index] -match '^\s*\[package\]\s*$') {
        $insidePackage = $true
        continue
    }
    if ($insidePackage -and $cargoLines[$index] -match '^\s*\[') {
        $insidePackage = $false
    }
    if ($insidePackage -and $cargoLines[$index] -match '^(\s*version\s*=\s*)"[^"]+"(\s*(?:#.*)?)$') {
        $cargoLines[$index] = $Matches[1] + '"' + $normalizedVersion + '"' + $Matches[2]
        $cargoVersionCount++
    }
}
if ($cargoVersionCount -ne 1) {
    throw "Expected exactly one package version in Cargo.toml; found $cargoVersionCount."
}
$newCargoText = $cargoLines -join $newline

$lockText = [System.IO.File]::ReadAllText($lockPath)
$lockPattern = '(?m)^(\[\[package\]\]\r?\nname = "moviex-connect"\r?\nversion = ")[^"]+(")'
$lockMatches = [regex]::Matches($lockText, $lockPattern)
if ($lockMatches.Count -ne 1) {
    throw "Expected exactly one MovieX Connect package entry in Cargo.lock; found $($lockMatches.Count)."
}
$newLockText = [regex]::Replace(
    $lockText,
    $lockPattern,
    [System.Text.RegularExpressions.MatchEvaluator]{
        param($match)
        $match.Groups[1].Value + $normalizedVersion + $match.Groups[2].Value
    },
    1
)

$tauriText = [System.IO.File]::ReadAllText($tauriPath)
$tauriPattern = '(?m)^(\s*"version"\s*:\s*")[^"]+("\s*,?\s*)$'
$tauriMatches = [regex]::Matches($tauriText, $tauriPattern)
if ($tauriMatches.Count -ne 1) {
    throw "Expected exactly one top-level version in tauri.conf.json; found $($tauriMatches.Count)."
}
$newTauriText = [regex]::Replace(
    $tauriText,
    $tauriPattern,
    [System.Text.RegularExpressions.MatchEvaluator]{
        param($match)
        $match.Groups[1].Value + $normalizedVersion + $match.Groups[2].Value
    },
    1
)
$null = $newTauriText | ConvertFrom-Json

$launcherText = [System.IO.File]::ReadAllText($launcherPath)
$launcherPattern = '(?m)(const currentVersion = ")[^"]+(";)'
$launcherMatches = [regex]::Matches($launcherText, $launcherPattern)
if ($launcherMatches.Count -ne 1) {
    throw "Expected exactly one launcher currentVersion value; found $($launcherMatches.Count)."
}
$newLauncherText = [regex]::Replace(
    $launcherText,
    $launcherPattern,
    [System.Text.RegularExpressions.MatchEvaluator]{
        param($match)
        $match.Groups[1].Value + $normalizedVersion + $match.Groups[2].Value
    },
    1
)

[System.IO.File]::WriteAllText($cargoPath, $newCargoText, $utf8WithoutBom)
[System.IO.File]::WriteAllText($lockPath, $newLockText, $utf8WithoutBom)
[System.IO.File]::WriteAllText($tauriPath, $newTauriText, $utf8WithoutBom)
[System.IO.File]::WriteAllText($launcherPath, $newLauncherText, $utf8WithoutBom)
Write-Output "MovieX Connect version set to $normalizedVersion."
