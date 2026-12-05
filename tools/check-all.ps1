# InverTrack - tools/check-all.ps1
# Verificacion completa sin navegador:
#   1) sintaxis: node --check de todos los js/*.js
#   2) tests:    node de todos los tests/*.test.js
#   3) smoke:    node tools/smoke.js (DOM simulado + integracion)
#   4) auditoria: node tools/audit-portfolio.js (invariantes matematicos)
#
# Uso (PowerShell):
#   powershell -ExecutionPolicy Bypass -File tools\check-all.ps1
# Sale con codigo 0 si todo pasa; != 0 si algo falla.
#
# Autor: test-harness-dev - 2026-12-03

$ErrorActionPreference = "Continue"
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)

# Node incluido en el entorno DSH (con fallback a node del PATH).
$node = 'C:\Users\Raymond\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'
if (-not (Test-Path -LiteralPath $node)) {
    $cmd = Get-Command node -ErrorAction SilentlyContinue
    if ($cmd) {
        $node = $cmd.Source
    } else {
        Write-Host "ERROR: no se encontro Node (ni el incluido ni en PATH)." -ForegroundColor Red
        exit 2
    }
}

$checks = 0
$passed = 0
$failures = New-Object System.Collections.Generic.List[string]

function Write-Section([string]$title) {
    Write-Host ""
    Write-Host "== $title ==" -ForegroundColor Cyan
}

Write-Host "InverTrack - check-all"
Write-Host "Raiz:  $root"
Write-Host "Node:  $node"
$nodeVersion = & $node --version 2>&1
Write-Host "Node version: $nodeVersion"
Write-Host "Fecha: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"

# ------------------------------------------------------------------
# 1) Sintaxis de js/*.js
# ------------------------------------------------------------------
Write-Section "1/4 Sintaxis de js/*.js (node --check)"
$jsDir = Join-Path $root 'js'
$jsFiles = @(Get-ChildItem -LiteralPath $jsDir -Filter '*.js' -File -ErrorAction SilentlyContinue | Sort-Object Name)
if ($jsFiles.Count -eq 0) {
    Write-Host "    ERROR: no hay archivos js/*.js" -ForegroundColor Red
    $checks++
    $failures.Add("sintaxis: no hay archivos js/*.js")
} else {
    foreach ($file in $jsFiles) {
        $checks++
        $output = & $node --check $file.FullName 2>&1
        if ($LASTEXITCODE -eq 0) {
            $passed++
            Write-Host ("    OK    " + $file.Name) -ForegroundColor Green
        } else {
            Write-Host ("    ERROR " + $file.Name) -ForegroundColor Red
            if ($output) { $output | ForEach-Object { Write-Host ("          " + $_) -ForegroundColor DarkYellow } }
            $failures.Add("sintaxis: js/" + $file.Name)
        }
    }
}

# ------------------------------------------------------------------
# 2) Tests de logica pura (tests/*.test.js)
# ------------------------------------------------------------------
Write-Section "2/4 Tests de logica (tests/*.test.js)"
$testsDir = Join-Path $root 'tests'
$testFiles = @(Get-ChildItem -LiteralPath $testsDir -Filter '*.test.js' -File -ErrorAction SilentlyContinue | Sort-Object Name)
if ($testFiles.Count -eq 0) {
    Write-Host "    (no hay tests/*.test.js todavia)" -ForegroundColor DarkGray
} else {
    foreach ($file in $testFiles) {
        $checks++
        Write-Host ("    --- " + $file.Name + " ---") -ForegroundColor DarkGray
        & $node $file.FullName
        if ($LASTEXITCODE -eq 0) {
            $passed++
            Write-Host ("    OK    " + $file.Name) -ForegroundColor Green
        } else {
            Write-Host ("    ERROR " + $file.Name + " (exit $LASTEXITCODE)") -ForegroundColor Red
            $failures.Add("test: tests/" + $file.Name)
        }
    }
}

# ------------------------------------------------------------------
# 3) Smoke de integracion (tools/smoke.js)
# ------------------------------------------------------------------
Write-Section "3/4 Smoke de integracion (tools/smoke.js)"
$smoke = Join-Path $root 'tools\smoke.js'
if (-not (Test-Path -LiteralPath $smoke)) {
    Write-Host "    ERROR: no existe tools/smoke.js" -ForegroundColor Red
    $checks++
    $failures.Add("smoke: tools/smoke.js ausente")
} else {
    $checks++
    & $node $smoke
    $smokeExit = $LASTEXITCODE
    if ($smokeExit -eq 0) {
        $passed++
        Write-Host "    OK    tools/smoke.js" -ForegroundColor Green
    } else {
        Write-Host ("    ERROR tools/smoke.js (exit $smokeExit)") -ForegroundColor Red
        $failures.Add("smoke: tools/smoke.js (exit $smokeExit)")
    }
}

# ------------------------------------------------------------------
# 4) Auditoria matematica de la cartera (tools/audit-portfolio.js)
# ------------------------------------------------------------------
Write-Section "4/4 Auditoria matematica (tools/audit-portfolio.js)"
$audit = Join-Path $root 'tools\audit-portfolio.js'
if (-not (Test-Path -LiteralPath $audit)) {
    Write-Host "    ERROR: no existe tools/audit-portfolio.js" -ForegroundColor Red
    $checks++
    $failures.Add("auditoria: tools/audit-portfolio.js ausente")
} else {
    $checks++
    & $node $audit
    if ($LASTEXITCODE -eq 0) {
        $passed++
        Write-Host "    OK    tools/audit-portfolio.js" -ForegroundColor Green
    } else {
        Write-Host ("    ERROR tools/audit-portfolio.js (exit $LASTEXITCODE)") -ForegroundColor Red
        $failures.Add("auditoria: tools/audit-portfolio.js (exit $LASTEXITCODE)")
    }
}

# ------------------------------------------------------------------
# Resumen
# ------------------------------------------------------------------
Write-Host ""
Write-Host "==================================================" -ForegroundColor Cyan
if ($failures.Count -eq 0) {
    Write-Host ("RESUMEN: OK - $passed/$checks verificaciones pasaron") -ForegroundColor Green
} else {
    Write-Host ("RESUMEN: $($failures.Count) fallo(s) - $passed/$checks verificaciones pasaron") -ForegroundColor Red
    $failures | ForEach-Object { Write-Host ("  [X] " + $_) -ForegroundColor Red }
}
Write-Host "==================================================" -ForegroundColor Cyan
Write-Host ""

if ($failures.Count -gt 0) { exit 1 }
exit 0
