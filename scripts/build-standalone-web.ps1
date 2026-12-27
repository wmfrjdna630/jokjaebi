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
$ledgerJs = [System.IO.File]::ReadAllText((Join-Path $webPath 'ledger.js'), $utf8NoBom)
$filesJs = [System.IO.File]::ReadAllText((Join-Path $webPath 'files.js'), $utf8NoBom)
$appJs = [System.IO.File]::ReadAllText((Join-Path $webPath 'app.js'), $utf8NoBom)

$iconBytes = [System.IO.File]::ReadAllBytes((Join-Path $webPath 'ledger_icon.png'))
$iconDataUri = 'data:image/png;base64,' + [Convert]::ToBase64String($iconBytes)

$safeJs = {
    param([string]$code)
    return $code.Replace('</script>', '<\/script>')
}

$bundledJs = @(
    (& $safeJs $ledgerJs),
    (& $safeJs $filesJs),
    (& $safeJs $appJs)
) -join "`n"

$html = $html.Replace('href="ledger_icon.png"', ('href="' + $iconDataUri + '"'))
$html = $html.Replace('src="ledger_icon.png"', ('src="' + $iconDataUri + '"'))
$html = $html.Replace('<link rel="stylesheet" href="styles.css" />', "<style>`n$css`n</style>")
$html = $html.Replace(
    "  <script src=`"ledger.js`"></script>`r`n  <script src=`"files.js`"></script>`r`n  <script src=`"app.js`"></script>",
    "  <script>`n$bundledJs`n  </script>"
)
$html = $html.Replace(
    "  <script src=`"ledger.js`"></script>`n  <script src=`"files.js`"></script>`n  <script src=`"app.js`"></script>",
    "  <script>`n$bundledJs`n  </script>"
)

$outDir = Split-Path -Parent $OutFile
if (-not (Test-Path $outDir)) {
    New-Item -ItemType Directory -Path $outDir -Force | Out-Null
}
[System.IO.File]::WriteAllText($OutFile, $html, $utf8NoBom)
Write-Output ("Generated standalone web app: " + (Resolve-Path $OutFile).Path)
