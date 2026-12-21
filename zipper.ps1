# PowerShell script to zip the Boost folder contents, excluding examples folder, .gitignore, and README.md
# Run this in the Boost directory: C:\Users\Leon Lau\Documents\Boost

Write-Host "DEBUG: Starting zip process in current directory: $(Get-Location)" -ForegroundColor Green

# Define the output zip file
$zipFile = "Boost neo.zip"
Write-Host "DEBUG: Output zip file will be: $zipFile" -ForegroundColor Green

# Check if zip file already exists and remove it if so
if (Test-Path $zipFile) {
    Write-Host "DEBUG: Existing zip file found, removing it..." -ForegroundColor Yellow
    Remove-Item $zipFile -Force
}

# Define exclusions
$exclusions = @(
    ".gitignore",
    "examples", 
    "docs",
    "README.md",
    "AGENTS.md", 
    "zipper.zsh", 
    "zipper.ps1",
    ".git",
    ".github",
    ".gitattributes",
    "UI_STYLE_GUIDE.md",
    "bridge-config.json"
)

Write-Host "DEBUG: Exclusions: $($exclusions -join ', ')" -ForegroundColor Green

# Get items to include, excluding the specified ones
Write-Host "DEBUG: Gathering items to include..." -ForegroundColor Green
$itemsToInclude = Get-ChildItem -Exclude $exclusions
Write-Host "DEBUG: Items to include: $($itemsToInclude.Name -join ', ')" -ForegroundColor Green

# Stage a copy so nested dev-only paths can be dropped as well. The boostdev
# agent tooling (tools/boostdev) ships in release zips so users can let an
# agent build their own scripts — but its LOCAL relay state (token) and the
# locally generated bridge-config.json must never leave this machine.
$stage = Join-Path $env:TEMP ("boost-zip-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $stage | Out-Null
try {
    foreach ($item in $itemsToInclude) {
        Copy-Item -LiteralPath $item.FullName -Destination $stage -Recurse -Force
    }
    Remove-Item -LiteralPath (Join-Path $stage 'tools/boostdev/state') -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath (Join-Path $stage "bridge-config.json") -Force -ErrorAction SilentlyContinue

    # Create the zip archive with the staged items
    Write-Host "DEBUG: Creating zip archive..." -ForegroundColor Green
    Compress-Archive -Path (Join-Path $stage "*") -DestinationPath $zipFile -CompressionLevel Optimal
} finally {
    Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
}

# Verify the zip was created
if (Test-Path $zipFile) {
    $zipSize = (Get-Item $zipFile).Length
    Write-Host "DEBUG: Zip created successfully! Size: $zipSize bytes" -ForegroundColor Green
} else {
    Write-Host "ERROR: Zip creation failed!" -ForegroundColor Red
    exit 1
}

Write-Host "DEBUG: Zip process completed." -ForegroundColor Green