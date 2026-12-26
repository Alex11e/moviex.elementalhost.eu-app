param(
    [string]$AndroidProjectPath,
    [string]$KeyStorePath
)

$ErrorActionPreference = "Stop"
if (-not $AndroidProjectPath) {
    $AndroidProjectPath = Join-Path $PSScriptRoot ".."
    $AndroidProjectPath = Join-Path $AndroidProjectPath "gen"
    $AndroidProjectPath = Join-Path $AndroidProjectPath "android"
}
foreach ($name in @("ANDROID_KEY_BASE64", "ANDROID_KEY_ALIAS", "ANDROID_KEY_PASSWORD")) {
    if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($name))) {
        throw "The $name environment variable is required for a signed Android release."
    }
}

$storePassword = if ($env:ANDROID_STORE_PASSWORD) { $env:ANDROID_STORE_PASSWORD } else { $env:ANDROID_KEY_PASSWORD }
foreach ($value in @($env:ANDROID_KEY_ALIAS, $env:ANDROID_KEY_PASSWORD, $storePassword)) {
    if ($value -match "[\r\n]") {
        throw "Android signing values cannot contain line breaks."
    }
}

$projectRoot = (Resolve-Path -LiteralPath $AndroidProjectPath).Path
$gradlePath = Join-Path $projectRoot "app"
$gradlePath = Join-Path $gradlePath "build.gradle.kts"
$propertiesPath = Join-Path $projectRoot "keystore.properties"
if (-not (Test-Path -LiteralPath $gradlePath -PathType Leaf)) {
    throw "Android application Gradle file not found: $gradlePath"
}

if (-not $KeyStorePath) {
    $temporaryDirectory = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { [System.IO.Path]::GetTempPath() }
    $KeyStorePath = Join-Path $temporaryDirectory "moviex-connect-release.jks"
}
$KeyStorePath = [System.IO.Path]::GetFullPath($KeyStorePath)
$keyBytes = [Convert]::FromBase64String($env:ANDROID_KEY_BASE64)
[System.IO.File]::WriteAllBytes($KeyStorePath, $keyBytes)

$properties = @(
    "keyAlias=$($env:ANDROID_KEY_ALIAS)",
    "keyPassword=$($env:ANDROID_KEY_PASSWORD)",
    "storePassword=$storePassword",
    "storeFile=$($KeyStorePath.Replace('\', '/'))"
) -join "`n"
[System.IO.File]::WriteAllText($propertiesPath, "$properties`n", (New-Object System.Text.UTF8Encoding($false)))

$gradleText = [System.IO.File]::ReadAllText($gradlePath)
$newline = if ($gradleText.Contains("`r`n")) { "`r`n" } else { "`n" }
if (-not $gradleText.Contains("import java.io.FileInputStream")) {
    $propertiesImport = "import java.util.Properties"
    if (-not $gradleText.Contains($propertiesImport)) {
        throw "Could not locate the Gradle Properties import."
    }
    $gradleText = $gradleText.Replace(
        $propertiesImport,
        "$propertiesImport$newline" + "import java.io.FileInputStream"
    )
}

if (-not $gradleText.Contains('create("release")')) {
    $buildTypesMarker = "    buildTypes {"
    $buildTypesIndex = $gradleText.IndexOf($buildTypesMarker, [System.StringComparison]::Ordinal)
    if ($buildTypesIndex -lt 0) {
        throw "Could not locate the Android buildTypes block."
    }
    $signingConfig = @'
    signingConfigs {
        create("release") {
            val keystorePropertiesFile = rootProject.file("keystore.properties")
            val keystoreProperties = Properties()
            if (keystorePropertiesFile.exists()) {
                keystoreProperties.load(FileInputStream(keystorePropertiesFile))
            }
            keyAlias = keystoreProperties["keyAlias"] as String
            keyPassword = keystoreProperties["keyPassword"] as String
            storeFile = file(keystoreProperties["storeFile"] as String)
            storePassword = keystoreProperties["storePassword"] as String
        }
    }

'@
    $gradleText = $gradleText.Insert($buildTypesIndex, $signingConfig.Replace("`n", $newline))
}

if (-not $gradleText.Contains('signingConfig = signingConfigs.getByName("release")')) {
    $releaseMarker = '        getByName("release") {'
    $releaseIndex = $gradleText.IndexOf($releaseMarker, [System.StringComparison]::Ordinal)
    if ($releaseIndex -lt 0) {
        throw "Could not locate the Android release build type."
    }
    $insertIndex = $releaseIndex + $releaseMarker.Length
    $gradleText = $gradleText.Insert(
        $insertIndex,
        "$newline            signingConfig = signingConfigs.getByName(""release"")"
    )
}

[System.IO.File]::WriteAllText($gradlePath, $gradleText, (New-Object System.Text.UTF8Encoding($false)))
Write-Output "Android release signing is configured."
