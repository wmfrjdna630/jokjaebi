param(
    [ValidateSet('dev', 'admin', 'prod')]
    [string]$Flavor = 'dev',
    [string]$Pair = '',
    [string]$PairCode = '',
    [string]$Connect = '',
    [string]$Serial = '',
    [switch]$AllowEmulator,
    [switch]$Reinstall,
    [switch]$NoLaunch
)

$ErrorActionPreference = 'Stop'

$rootDir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$sdkDir = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } elseif ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }

if (-not (Test-Path $sdkDir)) {
    throw "Android SDK not found at: $sdkDir. Set ANDROID_HOME or install Android SDK."
}
$env:ANDROID_HOME = $sdkDir

$adbCmd = Get-Command adb -ErrorAction SilentlyContinue
$adb = if ($adbCmd) { $adbCmd.Source } else { Join-Path $sdkDir 'platform-tools\adb.exe' }
if (-not (Test-Path $adb)) {
    throw "adb.exe not found at: $adb"
}

& $adb start-server | Out-Null

if (-not [string]::IsNullOrWhiteSpace($Pair)) {
    Write-Output "[1/4] Pairing wireless ADB device ($Pair)..."
    if (-not [string]::IsNullOrWhiteSpace($PairCode)) {
        & $adb pair $Pair $PairCode
    } else {
        & $adb pair $Pair
    }
    if ($LASTEXITCODE -ne 0) { throw "adb pair failed." }
}

if (-not [string]::IsNullOrWhiteSpace($Connect)) {
    Write-Output "[2/4] Connecting wireless ADB device ($Connect)..."
    & $adb connect $Connect | Out-Null
}

function Get-ConnectedSerials {
    $lines = & $adb devices
    $list = @($lines | Select-String -Pattern "`tdevice$" | ForEach-Object { ($_ -split "`t")[0].Trim() })
    return $list
}

function Get-CandidateSerials {
    $all = @(Get-ConnectedSerials)
    if (-not [string]::IsNullOrWhiteSpace($Serial)) {
        return @($all | Where-Object { $_ -eq $Serial })
    }
    if ($AllowEmulator) {
        return $all
    }
    return @($all | Where-Object { $_ -notlike 'emulator-*' })
}

$connectedDevices = @(Get-CandidateSerials)
if ($connectedDevices.Count -eq 0) {
    # Give wireless mDNS discovery up to 8 seconds to auto-connect paired phones on the same Wi-Fi
    for ($i = 0; $i -lt 8 -and $connectedDevices.Count -eq 0; $i++) {
        Start-Sleep -Seconds 1
        $connectedDevices = @(Get-CandidateSerials)
    }
}

if ($connectedDevices.Count -eq 0) {
    $emulators = @(Get-ConnectedSerials | Where-Object { $_ -like 'emulator-*' })
    Write-Output "No authorized physical Android device connected."
    if ($emulators.Count -gt 0) {
        Write-Output "Detected emulator(s) only: $($emulators -join ', ') (pass -AllowEmulator to target an emulator)."
    }
    Write-Output ""
    Write-Output "Quick Wireless Debugging setup (Galaxy / Android 11+):"
    Write-Output "  1. Phone: Settings -> Developer options -> Wireless debugging (ON)"
    Write-Output "  2. If already paired on same Wi-Fi, turn Wireless debugging ON and re-run:"
    Write-Output "       .\scripts\install-dev.ps1 -Flavor $Flavor"
    Write-Output "  3. Or specify current IP:PORT from Wireless debugging screen:"
    Write-Output "       .\scripts\install-dev.ps1 -Flavor $Flavor -Connect <IP:PORT>"
    exit 1
}

# Prefer mDNS TLS serial if both IP:PORT and mDNS entry point to the same phone
$targetSerial = ($connectedDevices | Where-Object { $_ -like '*._adb-tls-connect._tcp' } | Select-Object -First 1)
if (-not $targetSerial) {
    $targetSerial = ($connectedDevices | Where-Object { $_ -notlike 'emulator-*' } | Select-Object -First 1)
}
if (-not $targetSerial) {
    $targetSerial = $connectedDevices[0]
}
Write-Output "Target device: $targetSerial"

$flavorConfig = @{
    prod  = @{ Task = ':app:assembleProdDebug';  Dir = 'app\build\outputs\apk\prod\debug';  Package = 'com.jokjebi.calendarbudget' }
    admin = @{ Task = ':app:assembleAdminDebug'; Dir = 'app\build\outputs\apk\admin\debug'; Package = 'com.jokjebi.calendarbudget.admin' }
    dev   = @{ Task = ':app:assembleDevDebug';   Dir = 'app\build\outputs\apk\dev\debug';   Package = 'com.jokjebi.calendarbudget.dev' }
}[$Flavor]
$assembleTask = $flavorConfig.Task
$apkDir = Join-Path $rootDir $flavorConfig.Dir
$packageId = $flavorConfig.Package

Write-Output "[3/4] Building APK ($assembleTask)..."
Push-Location $rootDir
try {
    & (Join-Path $rootDir 'gradlew.bat') $assembleTask
    if ($LASTEXITCODE -ne 0) { throw "Gradle build failed ($assembleTask)." }
} finally {
    Pop-Location
}

$apkFile = Get-ChildItem -Path $apkDir -Filter '*.apk' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $apkFile) {
    throw "Built APK not found in $apkDir"
}

if ($Reinstall) {
    Write-Output "Removing existing $packageId before clean reinstall..."
    & $adb -s $targetSerial uninstall $packageId | Out-Null
}

Write-Output "Installing $($apkFile.Name) to $targetSerial ..."
& $adb -s $targetSerial install -r $apkFile.FullName
if ($LASTEXITCODE -ne 0) {
    throw "adb install failed. If signature differs on the test app, re-run with -Reinstall."
}

if (-not $NoLaunch) {
    Write-Output "[4/4] Launching $packageId ..."
    & $adb -s $targetSerial shell monkey -p $packageId -c android.intent.category.LAUNCHER 1 | Out-Null
}

Write-Output "Done! Installed $($apkFile.Name) on $targetSerial."
