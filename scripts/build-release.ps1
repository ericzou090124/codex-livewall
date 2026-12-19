param(
  [string]$NodeArchive = '',
  [string]$OutputDirectory = ''
)
$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$package = Get-Content -LiteralPath (Join-Path $project 'package.json') -Raw | ConvertFrom-Json
$version = $package.version
$nodeVersion = '22.23.1'
$expectedNodeHash = '7df0bc9375723f4a86b3aa1b7cc73342423d9677a8df4538aca31a049e309c29'
if (-not $OutputDirectory) { $OutputDirectory = Join-Path $project 'dist' }
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$cache = Join-Path $OutputDirectory '.node-cache'
New-Item -ItemType Directory -Path $cache -Force | Out-Null
if (-not $NodeArchive) {
  $NodeArchive = Join-Path $cache "node-v$nodeVersion-win-x64.zip"
  if (-not (Test-Path -LiteralPath $NodeArchive)) {
    Invoke-WebRequest -Uri "https://nodejs.org/dist/v$nodeVersion/node-v$nodeVersion-win-x64.zip" -OutFile $NodeArchive
  }
}
$actualHash = (Get-FileHash -LiteralPath $NodeArchive -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actualHash -cne $expectedNodeHash) { throw "Official Node archive SHA-256 mismatch: $actualHash" }
$stageName = "CodexLiveWall-$version-win-x64"
$stage = Join-Path $OutputDirectory $stageName
if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage -Force | Out-Null
foreach ($directory in @('src', 'scripts', 'docs')) { Copy-Item -LiteralPath (Join-Path $project $directory) -Destination (Join-Path $stage $directory) -Recurse }
foreach ($file in @('README.md', 'CHANGELOG.md', 'LICENSE', 'package.json', 'Start.cmd', 'Stop.cmd', 'Install.cmd')) { Copy-Item -LiteralPath (Join-Path $project $file) -Destination $stage }
$extract = Join-Path $cache 'node-extract'
if (Test-Path -LiteralPath $extract) { Remove-Item -LiteralPath $extract -Recurse -Force }
Expand-Archive -LiteralPath $NodeArchive -DestinationPath $extract
$nodeRoot = Join-Path $extract "node-v$nodeVersion-win-x64"
$runtime = Join-Path $stage 'runtime'
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
foreach ($file in @('node.exe', 'LICENSE')) {
  $name = if ($file -eq 'LICENSE') { 'NODE-LICENSE.txt' } else { $file }
  Copy-Item -LiteralPath (Join-Path $nodeRoot $file) -Destination (Join-Path $runtime $name)
}
$zip = Join-Path $OutputDirectory "$stageName.zip"
if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zip -CompressionLevel Optimal
$zipHash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
Set-Content -LiteralPath "$zip.sha256" -Value "$zipHash  $(Split-Path -Leaf $zip)" -Encoding ascii
[pscustomobject]@{ Version = $version; Node = $nodeVersion; Zip = $zip; Bytes = (Get-Item -LiteralPath $zip).Length; SHA256 = $zipHash } | Format-List
