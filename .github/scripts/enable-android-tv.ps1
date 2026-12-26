param(
    [string]$ManifestPath
)

$ErrorActionPreference = "Stop"
if (-not $ManifestPath) {
    $ManifestPath = Join-Path $PSScriptRoot ".."
    foreach ($part in @("gen", "android", "app", "src", "main", "AndroidManifest.xml")) {
        $ManifestPath = Join-Path $ManifestPath $part
    }
}
$resolvedManifestPath = (Resolve-Path -LiteralPath $ManifestPath).Path
$document = New-Object System.Xml.XmlDocument
$document.PreserveWhitespace = $true
$document.Load($resolvedManifestPath)
$androidNamespace = "http://schemas.android.com/apk/res/android"
$namespaces = New-Object System.Xml.XmlNamespaceManager($document.NameTable)
$namespaces.AddNamespace("android", $androidNamespace)
$manifest = $document.DocumentElement
$application = $manifest.SelectSingleNode("application")
if (-not $application) {
    throw "The Android manifest has no application element."
}

foreach ($featureName in @("android.software.leanback", "android.hardware.touchscreen")) {
    $found = $false
    foreach ($feature in $manifest.SelectNodes("uses-feature", $namespaces)) {
        if ($feature.GetAttribute("name", $androidNamespace) -eq $featureName) {
            $found = $true
            break
        }
    }
    if (-not $found) {
        $feature = $document.CreateElement("uses-feature")
        $feature.SetAttribute("name", $androidNamespace, $featureName) | Out-Null
        $feature.SetAttribute("required", $androidNamespace, "false") | Out-Null
        $manifest.InsertBefore($feature, $application) | Out-Null
    }
}

$mainActivity = $null
foreach ($activity in $application.ChildNodes) {
    if ($activity.LocalName -notin @("activity", "activity-alias")) {
        continue
    }
    $hasMainAction = $false
    $hasLauncherCategory = $false
    foreach ($filter in $activity.SelectNodes("intent-filter")) {
        foreach ($action in $filter.SelectNodes("action")) {
            if ($action.GetAttribute("name", $androidNamespace) -eq "android.intent.action.MAIN") {
                $hasMainAction = $true
            }
        }
        foreach ($category in $filter.SelectNodes("category")) {
            if ($category.GetAttribute("name", $androidNamespace) -eq "android.intent.category.LAUNCHER") {
                $hasLauncherCategory = $true
            }
        }
    }
    if ($hasMainAction -and $hasLauncherCategory) {
        $mainActivity = $activity
        break
    }
}
if (-not $mainActivity) {
    throw "Could not find the Android main activity with the MAIN and LAUNCHER intent."
}

$hasLeanbackCategory = $false
foreach ($filter in $mainActivity.SelectNodes("intent-filter")) {
    foreach ($category in $filter.SelectNodes("category")) {
        if ($category.GetAttribute("name", $androidNamespace) -eq "android.intent.category.LEANBACK_LAUNCHER") {
            $hasLeanbackCategory = $true
            break
        }
    }
}
if (-not $hasLeanbackCategory) {
    $launcherFilter = $null
    foreach ($filter in $mainActivity.SelectNodes("intent-filter")) {
        foreach ($action in $filter.SelectNodes("action")) {
            if ($action.GetAttribute("name", $androidNamespace) -eq "android.intent.action.MAIN") {
                $launcherFilter = $filter
                break
            }
        }
        if ($launcherFilter) {
            break
        }
    }
    if (-not $launcherFilter) {
        throw "Could not find the Android MAIN intent filter for the TV launcher."
    }
    $category = $document.CreateElement("category")
    $category.SetAttribute("name", $androidNamespace, "android.intent.category.LEANBACK_LAUNCHER") | Out-Null
    $launcherFilter.AppendChild($category) | Out-Null
}

$application.SetAttribute("banner", $androidNamespace, "@drawable/tv_banner") | Out-Null
$resourceDirectory = Join-Path (Split-Path -Parent $resolvedManifestPath) "res"
$resourceDirectory = Join-Path $resourceDirectory "drawable"
New-Item -ItemType Directory -Path $resourceDirectory -Force | Out-Null
$bannerPath = Join-Path $resourceDirectory "tv_banner.xml"
@'
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item>
        <shape android:shape="rectangle">
            <solid android:color="#101116" />
        </shape>
    </item>
    <item android:width="64dp" android:height="64dp" android:gravity="center">
        <bitmap android:src="@mipmap/ic_launcher" android:gravity="center" />
    </item>
</layer-list>
'@ | Set-Content -LiteralPath $bannerPath -Encoding UTF8

$settings = New-Object System.Xml.XmlWriterSettings
$settings.Indent = $true
$settings.Encoding = New-Object System.Text.UTF8Encoding($false)
$writer = [System.Xml.XmlWriter]::Create($resolvedManifestPath, $settings)
try {
    $document.Save($writer)
} finally {
    $writer.Dispose()
}

Write-Output "Android TV launcher category and banner are configured."
