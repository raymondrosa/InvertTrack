# InverTrack · build.ps1
# Genera InverTrack.html: un único archivo autocontenido (CSS + JS inline).
# Uso: powershell -ExecutionPolicy Bypass -File build.ps1
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$htmlPath = Join-Path $root "index.html"
$outPath = Join-Path $root "InverTrack.html"

if (-not (Test-Path $htmlPath)) { throw "No se encontró index.html" }
$html = [System.IO.File]::ReadAllText($htmlPath, [System.Text.Encoding]::UTF8)

# 1) CSS inline
$cssPath = Join-Path $root "css\app.css"
if (-not (Test-Path $cssPath)) { throw "No se encontró css/app.css" }
$css = [System.IO.File]::ReadAllText($cssPath, [System.Text.Encoding]::UTF8)
$linkTag = '<link rel="stylesheet" href="css/app.css">'
if (-not $html.Contains($linkTag)) { throw "No se encontró el <link> de app.css en index.html" }
$html = $html.Replace($linkTag, "<style>`n$css`n</style>")

# 2) JS inline en el orden declarado
$scripts = [regex]::Matches($html, '<script src="([^"]+)"></script>')
if ($scripts.Count -eq 0) { throw "No se encontraron <script src> en index.html" }
foreach ($m in $scripts) {
  $rel = $m.Groups[1].Value -replace '/', '\'
  $jsPath = Join-Path $root $rel
  if (-not (Test-Path $jsPath)) { throw "No se encontró $($m.Groups[1].Value)" }
  $js = [System.IO.File]::ReadAllText($jsPath, [System.Text.Encoding]::UTF8)
  if ($js.Contains('</script>')) { throw "El archivo $rel contiene </script> y rompería el HTML inline" }
  $html = $html.Replace($m.Value, "<script>`n$js`n</script>")
}

# 3) Cabecera de build
$stamp = Get-Date -Format "yyyy-MM-dd HH:mm"
$banner = "<!-- InverTrack · build único generado $stamp. Edita index.html + css/ + js/ y vuelve a ejecutar build.ps1 -->`n"
$html = $html.Replace('<!doctype html>', "<!doctype html>`n$banner")

[System.IO.File]::WriteAllText($outPath, $html, [System.Text.UTF8Encoding]::new($false))
$size = [math]::Round((Get-Item $outPath).Length / 1KB, 1)
Write-Host "OK -> $outPath ($size KB)"
