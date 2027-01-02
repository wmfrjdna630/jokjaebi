param(
    [string]$WebDir = (Join-Path $PSScriptRoot '..\web'),
    [string]$OutFile = ''
)

$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($OutFile)) {
    # "족제비가계부.html" encoded as Unicode codepoints so Windows PowerShell 5.1 parses it safely regardless of codepage
    $defaultName = ([char]0xC871) + ([char]0xC81C) + ([char]0xBE44) + ([char]0xAC00) + ([char]0xACC4) + ([char]0xBD80) + '.html'
    $OutFile = Join-Path (Join-Path $PSScriptRoot '..\dist') $defaultName
}

$webPath = (Resolve-Path $WebDir).Path
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

$html = [System.IO.File]::ReadAllText((Join-Path $webPath 'index.html'), $utf8NoBom)
$css = [System.IO.File]::ReadAllText((Join-Path $webPath 'styles.css'), $utf8NoBom)
$scriptNames = @('logger.js', 'ledger.js', 'files.js', 'batch-import.js', 'sync-model.js', 'cloud-sync.js', 'app.js')

$iconBytes = [System.IO.File]::ReadAllBytes((Join-Path $webPath 'ledger_icon.png'))
$iconDataUri = 'data:image/png;base64,' + [Convert]::ToBase64String($iconBytes)

$bundledJs = ($scriptNames | ForEach-Object {
    [System.IO.File]::ReadAllText((Join-Path $webPath $_), $utf8NoBom).Replace('</script>', '<\/script>')
}) -join "`n"
$scriptTags = $scriptNames | ForEach-Object { "  <script src=`"$_`"></script>" }

$html = $html.Replace('href="ledger_icon.png"', ('href="' + $iconDataUri + '"'))
$html = $html.Replace('src="ledger_icon.png"', ('src="' + $iconDataUri + '"'))
$html = $html.Replace('<link rel="stylesheet" href="styles.css" />', "<style>`n$css`n</style>")
$html = $html.Replace(
    ($scriptTags -join "`r`n"),
    "  <script>`n$bundledJs`n  </script>"
)
$html = $html.Replace(
    ($scriptTags -join "`n"),
    "  <script>`n$bundledJs`n  </script>"
)

$outDir = Split-Path -Parent $OutFile
if (-not (Test-Path $outDir)) {
    New-Item -ItemType Directory -Path $outDir -Force | Out-Null
}
[System.IO.File]::WriteAllText($OutFile, $html, $utf8NoBom)
Write-Output ("Generated standalone web app: " + (Resolve-Path $OutFile).Path)
