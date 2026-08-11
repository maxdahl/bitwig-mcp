# Release script for bitwig-mcp (Windows)
# Creates a distributable ZIP file with all components
# Usage: .\release.ps1 [version]

param(
    [string]$Version
)

$ErrorActionPreference = "Stop"

# Read version from package.json if not provided
if (-not $Version) {
    $packageJson = Get-Content -Path "mcp-server\package.json" | ConvertFrom-Json
    $Version = $packageJson.version
}

$ReleaseDir = "release\bitwig-mcp-$Version"
$ZipFile = "release\bitwig-mcp-$Version.zip"

Write-Host "=== Building bitwig-mcp release v$Version ===" -ForegroundColor Cyan

# Clean previous release
if (Test-Path "release") {
    Remove-Item -Recurse -Force "release"
}
New-Item -ItemType Directory -Path $ReleaseDir -Force | Out-Null

# 1. Build Bitwig extension
Write-Host "Building Bitwig extension..." -ForegroundColor Yellow
Push-Location "bitwig-extension"
& cmd /c "gradle build -q"
if ($LASTEXITCODE -ne 0) { throw "Gradle build failed" }
Copy-Item "build\libs\*.bwextension" "..\$ReleaseDir\bitwig-mcp.bwextension"
Pop-Location

# 2. Bundle MCP server
Write-Host "Bundling MCP server..." -ForegroundColor Yellow
Push-Location "mcp-server"
& cmd /c "npm run bundle --silent"
if ($LASTEXITCODE -ne 0) { throw "npm bundle failed" }
Copy-Item "dist\mcp-server.js" "..\$ReleaseDir\"
Pop-Location

# 3. Copy example config
Write-Host "Copying example config..." -ForegroundColor Yellow
Copy-Item "docs\example-config.json" "$ReleaseDir\config.example.json"

# 4. Create README
Write-Host "Creating README..." -ForegroundColor Yellow
$ReadmeContent = @'
# Bitwig MCP - Control Bitwig Studio from Claude

MCP server for controlling Bitwig Studio from Claude.

## Installation

### 1. Bitwig Studio

Copy `bitwig-mcp.bwextension` to your Bitwig extensions folder:
- **Linux**: `~/.BitwigStudio/extensions/`
- **macOS**: `~/Documents/Bitwig Studio/Extensions/`
- **Windows**: `%USERPROFILE%\Documents\Bitwig Studio\Extensions\`

Enable the extension in Bitwig: Settings → Extensions → BitwigMCP

### 2. MCP Server

Add to your Claude Code config (`~/.claude/claude_desktop_config.json`):

**Linux/macOS:**
```json
{
  "mcpServers": {
    "bitwig": {
      "command": "node",
      "args": ["/path/to/mcp-server.js"]
    }
  }
}
```

**Windows:**
```json
{
  "mcpServers": {
    "bitwig": {
      "command": "cmd",
      "args": ["/c", "node", "C:\\path\\to\\mcp-server.js"]
    }
  }
}
```

### 3. Configuration (Optional)

Copy `config.example.json` to your config directory:
- **Linux**: `~/.config/bitwig-mcp/config.json`
- **macOS**: `~/Library/Application Support/bitwig-mcp/config.json`
- **Windows**: `%APPDATA%\bitwig-mcp\config.json`

## Usage

Once installed, Claude can control Bitwig with commands like:
- "List all tracks"
- "Set BPM to 128"
- "Create a 4-bar MIDI clip with a C minor chord progression"
- "Transpose the selected clip up 5 semitones"

## Requirements

- Node.js 18+ (for MCP server)
- Bitwig Studio 5+

## More Info

https://github.com/maxdahl/bitwig-mcp
'@
Set-Content -Path "$ReleaseDir\README.md" -Value $ReadmeContent

# 5. Create ZIP
Write-Host "Creating ZIP archive..." -ForegroundColor Yellow
if (Test-Path $ZipFile) {
    Remove-Item $ZipFile
}
Compress-Archive -Path $ReleaseDir -DestinationPath $ZipFile

Write-Host ""
Write-Host "=== Release complete ===" -ForegroundColor Green
Write-Host "Output: $ZipFile"
$fileInfo = Get-Item $ZipFile
Write-Host ("Size: {0:N2} KB" -f ($fileInfo.Length / 1KB))
