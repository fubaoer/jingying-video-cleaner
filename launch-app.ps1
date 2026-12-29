$ErrorActionPreference = "Stop"

$project = $PSScriptRoot
$url = "http://127.0.0.1:4317"
$logPath = Join-Path $project "storage\launcher.log"
$appName = [string][char]0x4E00 + [char]0x952E + [char]0x6548

function Write-LauncherLog($message) {
    $timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    Add-Content -LiteralPath $logPath -Value "$timestamp $message" -Encoding UTF8
}

function Test-AppPort {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $task = $client.ConnectAsync("127.0.0.1", 4317)
        if (-not $task.Wait(600)) {
            return $false
        }
        return $client.Connected
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

function Show-LaunchError($message) {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show(
        $message,
        $appName,
        [System.Windows.Forms.MessageBoxButtons]::OK,
        [System.Windows.Forms.MessageBoxIcon]::Error
    ) | Out-Null
}

try {
    Write-LauncherLog "Launch requested"

    if (-not (Test-AppPort)) {
        $node = (Get-Command node.exe -ErrorAction Stop).Source
        Write-LauncherLog "Using Node: $node"

        if (-not (Test-Path -LiteralPath (Join-Path $project "node_modules"))) {
            $npm = (Get-Command npm.cmd -ErrorAction Stop).Source
            Write-LauncherLog "Installing Node dependencies"
            Start-Process -FilePath $npm -ArgumentList "install" -WorkingDirectory $project -WindowStyle Hidden -Wait
        }

        $hasYtDlp = (Test-Path -LiteralPath (Join-Path $project "vendor\yt_dlp")) -or
            (Test-Path -LiteralPath (Join-Path $project "bin\yt-dlp.exe"))
        if (-not $hasYtDlp) {
            Write-LauncherLog "Preparing yt-dlp"
            Start-Process -FilePath $node -ArgumentList "scripts\ensure-ytdlp.js" -WorkingDirectory $project -WindowStyle Hidden -Wait
        }

        $server = Start-Process -FilePath $node -ArgumentList "server.js" -WorkingDirectory $project -WindowStyle Hidden -PassThru
        Write-LauncherLog "Server launch requested, PID $($server.Id)"

        $ready = $false
        for ($attempt = 0; $attempt -lt 40; $attempt++) {
            Start-Sleep -Milliseconds 250
            if (Test-AppPort) {
                $ready = $true
                break
            }
        }

        if (-not $ready) {
            throw "The local service did not start in time."
        }
        Write-LauncherLog "Server is ready"
    } else {
        Write-LauncherLog "Existing server detected"
    }

    Start-Process $url
    Write-LauncherLog "Browser opened"
} catch {
    Write-LauncherLog "Launch failed: $($_.Exception.Message)"
    Show-LaunchError $_.Exception.Message
}
