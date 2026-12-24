# Windows PowerShell 5.1 and PowerShell 7
param(
    [switch]$Https,
    [Alias('DnsName', 'IpAddress')]
    [string]$HttpsHost
)

$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
    if (-not (Test-Path -LiteralPath 'dist/index.html' -PathType Leaf)) {
        throw 'Der Web-Build fehlt. Bitte die ZIP-Datei komplett entpacken oder npm run build ausfuehren.'
    }

    $serverArgs = @('server.ts')
    if ($HttpsHost) {
        $serverArgs += "--https=$HttpsHost"
    } elseif ($Https) {
        $serverArgs += '--https'
    }

    $node = Get-Command -Name node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($node) {
        $active = & $node.Source --version
        if ($LASTEXITCODE -eq 0 -and $active -match '^v(\d+)\.' -and [int]$Matches[1] -ge 24) {
            & $node.Source @serverArgs
            exit $LASTEXITCODE
        }
    }

    # fnm exec works without a PowerShell profile and leaves the current shell unchanged.
    $fnm = Get-Command -Name fnm -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $fnm) {
        throw 'Node.js ab Version 24 oder fnm muss im PATH erreichbar sein.'
    }
    $versions = & $fnm.Source list
    if ($LASTEXITCODE -ne 0) {
        throw 'fnm konnte die installierten Node-Versionen nicht auflisten.'
    }
    $version = $versions | ForEach-Object {
        if ($_ -match 'v(\d+\.\d+\.\d+)') { [version]$Matches[1] }
    } | Where-Object { $_.Major -ge 24 } | Sort-Object -Descending | Select-Object -First 1
    if (-not $version) {
        throw 'Bitte einmal fnm install 24 ausfuehren und Start.ps1 erneut starten.'
    }
    & $fnm.Source exec "--using=$version" node @serverArgs
    exit $LASTEXITCODE
}
finally {
    Pop-Location
}
