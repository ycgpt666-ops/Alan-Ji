param(
  [switch]$NoTunnel
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot

function Find-Node {
  $command = Get-Command node -ErrorAction SilentlyContinue
  if ($command) { return $command.Source }
  $runtimeNode = Get-ChildItem "$env:LOCALAPPDATA\OpenAI\Codex\runtimes" `
    -Recurse -Filter node.exe -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1
  if ($runtimeNode) { return $runtimeNode.FullName }
  throw "Node.js 24 not found. Install Node.js or use Docker."
}

$node = Find-Node
$server = Start-Process `
  -FilePath $node `
  -ArgumentList @('server.js') `
  -WorkingDirectory $root `
  -WindowStyle Hidden `
  -PassThru

try {
  Start-Sleep -Seconds 1
  Write-Host ""
  Write-Host "Local: http://localhost:5173" -ForegroundColor Green
  if (-not $NoTunnel) {
    Write-Host "Creating public tunnel, please wait..." -ForegroundColor Yellow
    Write-Host ""
    & ssh `
      -o StrictHostKeyChecking=no `
      -o UserKnownHostsFile=/dev/null `
      -R 80:127.0.0.1:5173 `
      nokey@localhost.run
  } else {
    Write-Host "Press Ctrl+C to stop the service." -ForegroundColor Yellow
    Wait-Process -Id $server.Id
  }
} finally {
  if ($server -and -not $server.HasExited) {
    Stop-Process -Id $server.Id -Force
  }
}
