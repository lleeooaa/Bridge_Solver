param(
    [string]$BazeliskPath = "bazelisk"
)

$ErrorActionPreference = "Stop"
$repositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$desktopManifestPath = Join-Path $repositoryRoot "public\dds\manifest.json"
$desktopManifest = Get-Content -LiteralPath $desktopManifestPath -Raw | ConvertFrom-Json
$revision = $desktopManifest.revision
$workRoot = Join-Path $env:TEMP ("bridge-dds-mobile-" + [Guid]::NewGuid().ToString("N"))
$sourceDirectory = Join-Path $workRoot "source"
$completed = $false

if (-not (Get-Command -Name $BazeliskPath -ErrorAction SilentlyContinue)) {
    throw "Bazelisk was not found. Install Bazelisk or pass its executable path with -BazeliskPath."
}

New-Item -ItemType Directory -Path $workRoot | Out-Null
try {
    git clone --filter=blob:none --no-checkout --no-tags $desktopManifest.repository $sourceDirectory
    if ($LASTEXITCODE -ne 0) { throw "Could not clone the pinned DDS repository." }
    git -C $sourceDirectory fetch --depth 1 origin $revision
    if ($LASTEXITCODE -ne 0) { throw "Could not fetch DDS revision $revision." }
    git -C $sourceDirectory checkout --detach FETCH_HEAD
    if ($LASTEXITCODE -ne 0) { throw "Could not check out DDS revision $revision." }
    if ((git -C $sourceDirectory rev-parse HEAD).Trim() -ne $revision) {
        throw "The checked-out DDS source does not match revision $revision."
    }

    $buildConfigPath = Join-Path $sourceDirectory "wasm_compat.bzl"
    $buildConfig = [System.IO.File]::ReadAllText($buildConfigPath)
    $changes = @(
        [pscustomobject]@{ From = "-sINITIAL_MEMORY=268435456"; To = "-sINITIAL_MEMORY=67108864" },
        [pscustomobject]@{ From = "-sPTHREAD_POOL_SIZE=8"; To = "-sPTHREAD_POOL_SIZE=2" }
    )
    foreach ($change in $changes) {
        $count = [regex]::Matches($buildConfig, [regex]::Escape($change.From)).Count
        if ($count -ne 1) {
            throw "Expected one occurrence of '$($change.From)' in the pinned DDS build config; found $count."
        }
        $buildConfig = $buildConfig.Replace($change.From, $change.To)
    }
    if ([regex]::Matches($buildConfig, "-sMAXIMUM_MEMORY=").Count -ne 0) {
        throw "The pinned DDS build config already sets MAXIMUM_MEMORY; update the mobile profile patch deliberately."
    }
    $poolOption = '    "-sPTHREAD_POOL_SIZE=2",'
    if ([regex]::Matches($buildConfig, [regex]::Escape($poolOption)).Count -ne 1) {
        throw "Expected one mobile pthread pool option in the pinned DDS build config."
    }
    $buildConfig = $buildConfig.Replace(
        $poolOption,
        $poolOption + [Environment]::NewLine + '    "-sMAXIMUM_MEMORY=536870912",'
    )
    [System.IO.File]::WriteAllText(
        $buildConfigPath,
        $buildConfig,
        [System.Text.UTF8Encoding]::new($false)
    )

    $buildExitCode = 0
    Push-Location $sourceDirectory
    try {
        & $BazeliskPath build --verbose_failures //web:dds_web_wasm
        $buildExitCode = $LASTEXITCODE
    } finally {
        Pop-Location
    }

    $mobileDirectory = Join-Path $repositoryRoot "public\dds\mobile"
    New-Item -ItemType Directory -Path $mobileDirectory -Force | Out-Null
    $mobileJs = Join-Path $mobileDirectory "dds_web_wasm.js"
    $mobileWasm = Join-Path $mobileDirectory "dds_web_wasm.wasm"
    foreach ($name in @("dds_web_wasm.js", "dds_web_wasm.wasm")) {
        $builtAsset = Join-Path $sourceDirectory ("bazel-bin\web\" + $name)
        if ($buildExitCode -eq 0) {
            if (-not (Test-Path -LiteralPath $builtAsset)) {
                throw "The DDS build did not produce $builtAsset."
            }
            Copy-Item -LiteralPath $builtAsset -Destination (Join-Path $mobileDirectory $name) -Force
        }
    }

    if ($buildExitCode -ne 0) {
        Push-Location $sourceDirectory
        try {
            $executionRoot = & $BazeliskPath info execution_root
            if ($LASTEXITCODE -ne 0) { throw "Could not locate Bazel's compiled DDS archive." }
            $outputBase = & $BazeliskPath info output_base
            if ($LASTEXITCODE -ne 0) { throw "Could not locate Bazel's Emscripten extractor." }
        } finally {
            Pop-Location
        }
        $executionRoot = [System.IO.Path]::GetFullPath($executionRoot.Trim())
        $outputBase = [System.IO.Path]::GetFullPath($outputBase.Trim())
        $archives = @(
            foreach ($configuration in Get-ChildItem -LiteralPath (Join-Path $executionRoot "bazel-out") -Directory -Filter "wasm-*") {
                $archivePath = Join-Path $configuration.FullName "bin\web\dds_web_wasm_cc"
                if (Test-Path -LiteralPath $archivePath) { Get-Item -LiteralPath $archivePath }
            }
        )
        if ($archives.Count -ne 1) {
            throw "Bazel failed with exit code $buildExitCode and did not leave exactly one compiled DDS archive."
        }
        $extractor = Join-Path $outputBase "external\emsdk+\emscripten_toolchain\wasm_binary.py"
        if (-not (Test-Path -LiteralPath $extractor)) {
            throw "The upstream Emscripten WASM archive extractor was not found: $extractor."
        }
        if (-not (Get-Command -Name "python" -ErrorAction SilentlyContinue)) {
            throw "Python is required to run the upstream WASM archive extractor."
        }
        & python $extractor --archive $archives[0].FullName --outputs "$mobileJs,$mobileWasm"
        if ($LASTEXITCODE -ne 0) { throw "The upstream WASM archive extraction failed." }
        Write-Warning "Bazel's Windows launcher failed after linking (exit code $buildExitCode); extracted the compiled outputs with upstream wasm_binary.py."
    }

    Copy-Item -LiteralPath (Join-Path $repositoryRoot "public\dds\runtime-worker.js") `
        -Destination (Join-Path $mobileDirectory "runtime-worker.js") -Force

    $mobileFiles = [ordered]@{}
    foreach ($name in @("dds_web_wasm.js", "dds_web_wasm.wasm")) {
        $mobileFiles[$name] = (Get-FileHash -LiteralPath (Join-Path $mobileDirectory $name) -Algorithm SHA256).Hash.ToLowerInvariant()
    }
    $mobileManifest = [ordered]@{
        schema = "bridge-dds-mobile-runtime/v1"
        repository = $desktopManifest.repository
        revision = $revision
        profile = "mobile"
        buildOptions = [ordered]@{
            allowMemoryGrowth = $true
            initialMemoryBytes = 67108864
            maximumMemoryBytes = 536870912
            stackBytes = 8388608
            pthreadPoolSize = 2
        }
        files = $mobileFiles
    }
    $manifestJson = $mobileManifest | ConvertTo-Json -Depth 8
    [System.IO.File]::WriteAllText(
        (Join-Path $mobileDirectory "manifest.json"),
        $manifestJson + [Environment]::NewLine,
        [System.Text.UTF8Encoding]::new($false)
    )

    Push-Location $repositoryRoot
    try {
        & node scripts/verify-dds.mjs
        if ($LASTEXITCODE -ne 0) { throw "DDS runtime verification failed." }
    } finally {
        Pop-Location
    }

    $completed = $true
    Write-Host "Built and verified the mobile DDS runtime from revision $revision."
} finally {
    if ($completed -and (Test-Path -LiteralPath $workRoot)) {
        try {
            Remove-Item -LiteralPath $workRoot -Recurse -Force -ErrorAction Stop
        } catch {
            Write-Warning "Could not remove temporary build workspace '$workRoot': $($_.Exception.Message)"
        }
    } elseif (Test-Path -LiteralPath $workRoot) {
        Write-Warning "Build workspace retained for diagnosis: $workRoot"
    }
}
