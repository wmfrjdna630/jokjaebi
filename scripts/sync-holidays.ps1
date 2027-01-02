param(
    [string]$SourceUrl = 'https://holidays.hyunbin.page/basic.json'
)

$ErrorActionPreference = 'Stop'

$rootDir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$jsPath = Join-Path $rootDir 'web\ledger.js'
$ktPath = Join-Path $rootDir 'app\src\main\java\com\jokjebi\calendarbudget\Ledger.kt'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

Write-Output "Fetching official Korean public holidays from $SourceUrl ..."
$response = Invoke-RestMethod -Uri $SourceUrl
$years = @($response.PSObject.Properties.Name | Sort-Object { [int]$_ })
if ($years.Count -eq 0) {
    throw 'No holiday years found in response.'
}
foreach ($y in $years) {
    if ($y -notmatch '^\d{4}$') {
        throw "Invalid holiday year key from remote source: $y"
    }
}
$minYear = [int]$years[0]
$maxYear = [int]$years[$years.Count - 1]

$jsLines = New-Object System.Collections.Generic.List[string]
$jsLines.Add("  const KR_OFFICIAL_HOLIDAY_MIN_YEAR = $minYear;")
$jsLines.Add("  const KR_OFFICIAL_HOLIDAY_MAX_YEAR = $maxYear;")
$jsLines.Add('  const KR_OFFICIAL_HOLIDAYS = new Set([')

$ktLines = New-Object System.Collections.Generic.List[string]
$ktLines.Add("private const val KR_OFFICIAL_HOLIDAY_MIN_YEAR = $minYear")
$ktLines.Add("private const val KR_OFFICIAL_HOLIDAY_MAX_YEAR = $maxYear")
$ktLines.Add('private val KR_OFFICIAL_HOLIDAYS = setOf(')

$parsedDate = [DateTime]::MinValue
foreach ($y in $years) {
    $dates = @($response.$y.PSObject.Properties.Name | Sort-Object)
    foreach ($d in $dates) {
        if ($d -notmatch '^\d{4}-\d{2}-\d{2}$' -or -not [DateTime]::TryParseExact($d, 'yyyy-MM-dd', [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::None, [ref]$parsedDate)) {
            throw "Invalid holiday date key from remote source: $d"
        }
    }
    $jsDates = ($dates | ForEach-Object { "'$_'" }) -join ', '
    $ktDates = ($dates | ForEach-Object { "`"$_`"" }) -join ', '
    $jsLines.Add("    // $y")
    $jsLines.Add("    $jsDates,")
    $ktLines.Add("    // $y")
    $ktLines.Add("    $ktDates,")
}

$jsLines.Add('  ]);')
$ktLines.Add(')')

function Update-MarkedBlock {
    param(
        [string]$FilePath,
        [string]$BeginMarker,
        [string]$EndMarker,
        [string]$ReplacementBody
    )
    $content = [System.IO.File]::ReadAllText($FilePath, $utf8NoBom)
    $newline = if ($content.Contains("`r`n")) { "`r`n" } else { "`n" }
    $beginIdx = $content.IndexOf($BeginMarker)
    $endIdx = $content.IndexOf($EndMarker)
    if ($beginIdx -lt 0 -or $endIdx -lt 0 -or $endIdx -le $beginIdx) {
        throw "Markers not found in $FilePath"
    }
    $afterBegin = $content.IndexOf("`n", $beginIdx)
    if ($afterBegin -lt 0) { throw "Malformed marker in $FilePath" }
    $beforeEnd = $content.LastIndexOf("`n", $endIdx)
    if ($beforeEnd -lt 0) { throw "Malformed end marker in $FilePath" }

    $prefix = $content.Substring(0, $afterBegin + 1)
    $suffix = $content.Substring($beforeEnd + 1)
    $normalizedBody = ($ReplacementBody -split "`r?`n") -join $newline
    $updated = $prefix + $normalizedBody + $newline + $suffix
    [System.IO.File]::WriteAllText($FilePath, $updated, $utf8NoBom)
}

Update-MarkedBlock -FilePath $jsPath `
    -BeginMarker '// BEGIN OFFICIAL_KR_HOLIDAYS' `
    -EndMarker '// END OFFICIAL_KR_HOLIDAYS' `
    -ReplacementBody ($jsLines -join "`n")

Update-MarkedBlock -FilePath $ktPath `
    -BeginMarker '// BEGIN OFFICIAL_KR_HOLIDAYS' `
    -EndMarker '// END OFFICIAL_KR_HOLIDAYS' `
    -ReplacementBody ($ktLines -join "`n")

Write-Output "Updated official Korean holidays ($minYear-$maxYear) in web/ledger.js and Ledger.kt."

