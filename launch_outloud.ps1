$ErrorActionPreference = "SilentlyContinue"
$appDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$port = 8765
$url = "http://localhost:$port"

function Test-TypeAppListening {
    param([int]$PortNumber)
    try {
        $client = New-Object System.Net.Sockets.TcpClient
        $iar = $client.BeginConnect("127.0.0.1", $PortNumber, $null, $null)
        $connected = $iar.AsyncWaitHandle.WaitOne(250, $false)
        if ($connected -and $client.Connected) {
            $client.EndConnect($iar)
            $client.Close()
            return $true
        }
        $client.Close()
    } catch {}
    return $false
}

if (-not (Test-TypeAppListening -PortNumber $port)) {
    $pythonw = (Get-Command pythonw.exe -ErrorAction SilentlyContinue).Source
    $python  = (Get-Command python.exe  -ErrorAction SilentlyContinue).Source
    $exe = if ($pythonw) { $pythonw } else { $python }

    if ($exe) {
        Start-Process -FilePath $exe `
            -ArgumentList "`"$appDir\server.py`" --auto-shutdown" `
            -WorkingDirectory $appDir `
            -WindowStyle Hidden
    }

    for ($i = 0; $i -lt 35; $i++) {
        Start-Sleep -Milliseconds 150
        if (Test-TypeAppListening -PortNumber $port) { break }
    }
}

# Prefer opening in standalone app window (Edge or Chrome), fallback to default browser
$appBrowsers = @(
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "${env:ProgramFiles}\Microsoft\Edge\Application\msedge.exe",
    "${env:ProgramFiles}\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe"
)
$browserExe = $appBrowsers | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($browserExe) {
    Start-Process -FilePath $browserExe -ArgumentList "--app=$url"
} else {
    Start-Process $url
}
