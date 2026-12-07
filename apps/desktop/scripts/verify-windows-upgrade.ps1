<#
.SYNOPSIS
    Tests an in-place Windows installer upgrade and launches the separate portable download.
.DESCRIPTION
    Use PowerShell 7 inside a disposable Windows VM with Git, GitHub CLI, Node.js and the desktop
    test dependencies installed. Supply signed packages, a trusted signer and its SHA-256 certificate
    fingerprint. The test installs both releases and uses the VM user's default installed profile.
.EXAMPLE
    ./scripts/verify-windows-upgrade.ps1 -Artifacts release -ExpectedVersion 0.6.4 -SignerSha256 $fingerprint -DisposableWindowsVm
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Artifacts,
    [Parameter(Mandatory)][string]$ExpectedVersion,
    [Parameter(Mandatory)][string]$SignerSha256,
    # Run the candidate's actual first install and first launch in a separate clean hosted VM.
    [switch]$CleanInstall,
    # Run inside an explicitly designated disposable Windows VM with a clean user profile.
    [switch]$DisposableWindowsVm
)
$ErrorActionPreference = 'Stop'
$hostedRunner = $env:GITHUB_ACTIONS -eq 'true' -and $env:RUNNER_ENVIRONMENT -eq 'github-hosted' -and $env:RUNNER_OS -eq 'Windows'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or (!$hostedRunner -and !$DisposableWindowsVm)) {
    throw 'Run this installation test on a hosted Windows runner or use -DisposableWindowsVm inside a clean Windows test VM.'
}
if ($CleanInstall -and !$hostedRunner) { throw 'The clean installation leg requires its own fresh GitHub-hosted Windows VM.' }
if ($SignerSha256 -notmatch '^[0-9A-Fa-f]{64}$') { throw 'Expected a SHA-256 publisher certificate fingerprint.' }
$candidate = [version]$ExpectedVersion
$repo = 'CarlHakim/open-deskmate'
$artifactsPath = (Resolve-Path -LiteralPath $Artifacts).Path
$testTemp = if ($hostedRunner) { $env:RUNNER_TEMP } else { [IO.Path]::GetTempPath() }
$sandbox = Join-Path $testTemp ("opendeskmate-upgrade-" + [guid]::NewGuid())
$installDir = Join-Path $sandbox 'install'
$profile = Join-Path $sandbox 'profile'
$portableProfile = Join-Path $sandbox 'portable-profile'
New-Item -ItemType Directory -Path $sandbox,$profile,$portableProfile | Out-Null

function Assert-Publisher([string]$path) {
    $signature = Get-AuthenticodeSignature -LiteralPath $path
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.GetCertHashString('SHA256') -ne $SignerSha256) {
        throw "Expected a trusted signature from the configured signer on $path. Status $($signature.Status)."
    }
}

function Install-Build([string]$installerPath, [switch]$firstInstall) {
    # Let the upgrade discover the old install. NSIS needs /D last and unquoted on initial install.
    $arguments = if ($firstInstall) { "/S /currentuser /D=$installDir" } else { '/S /currentuser' }
    $process = Start-Process -FilePath $installerPath -ArgumentList $arguments -WindowStyle Hidden -PassThru
    if (!$process.WaitForExit([int][TimeSpan]::FromMinutes(15).TotalMilliseconds)) {
        if (!$process.HasExited) { $process.Kill($true) }
        throw "Installer timed out: $installerPath"
    }
    if ($process.ExitCode -ne 0) { throw "Installer failed with exit code $($process.ExitCode)." }
}

function Test-App([string]$exe, [string]$userData, [string]$version, [string]$mode) {
    [string[]]$profileOptions = @()
    if ($mode -ne 'portable') {
        $profileOptions = if ($hostedRunner) { @('--installed-default-profile') } else { @('--disposable-vm-default-profile') }
    }
    node "$PSScriptRoot/smoke-windows-package.cjs" $exe $userData $version $mode @profileOptions
    if ($LASTEXITCODE -ne 0) { throw "$mode launch of $exe failed." }
}

$installer = Join-Path $artifactsPath "OpenDeskmate-$ExpectedVersion-win-x64-installer.exe"
$portable = Join-Path $artifactsPath "OpenDeskmate-$ExpectedVersion-win-x64-portable.exe"
Assert-Publisher $installer
Assert-Publisher $portable
if ($CleanInstall) {
    function Get-RegisteredApp([string]$hive) {
        Get-ItemProperty "$hive\Software\Microsoft\Windows\CurrentVersion\Uninstall\*" -ErrorAction SilentlyContinue |
            Where-Object { $_.DisplayName -match '^Open\s*Desk\s*Mate(\s|$)' }
    }
    if (@(Get-RegisteredApp 'HKCU:').Count -or @(Get-RegisteredApp 'HKLM:').Count) { throw 'OpenDeskmate is already installed on this runner.' }
    foreach ($name in @('Open Deskmate','OpenDeskmate','Accomplish','@accomplish/desktop','ai.accomplish.desktop','com.accomplish.desktop')) {
        if (Test-Path -LiteralPath (Join-Path $env:APPDATA $name)) { throw "The hosted runner already has an app profile at $name." }
    }
    # Use the normal per-user default install destination and discover it through the actual uninstall entry.
    Install-Build $installer
    $entry = @(Get-RegisteredApp 'HKCU:')
    if ($entry.Count -ne 1 -or $entry[0].DisplayVersion -ne $ExpectedVersion -or
        $entry[0].UninstallString -notmatch '^"([^"]+\.exe)"\s+/currentuser$') {
        throw 'Missing or incorrect per-user installation registration for the candidate.'
    }
    $location = Split-Path -Parent (Resolve-Path -LiteralPath $Matches[1]).Path
    if (!$location.StartsWith($env:LOCALAPPDATA.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw "Unexpected per-user installation location: $location"
    }
    $installedExe = Join-Path $location 'OpenDeskmate.exe'
    Assert-Publisher $installedExe
    Test-App $installedExe $profile $ExpectedVersion 'clean-install'
    Write-Output "Verified the clean NSIS installation, registration, signed executable, and normal first launch of v$ExpectedVersion in $location."
    return
}
$allPages = gh api --paginate --slurp "repos/$repo/releases?per_page=100"
if ($LASTEXITCODE -ne 0) { throw "Failed to fetch published releases for $repo." }
$previous = @(
    foreach ($page in (ConvertFrom-Json -InputObject ($allPages -join "`n") -NoEnumerate)) {
        foreach ($release in $page) {
            # The project also publishes numbered Windows releases on GitHub's prerelease channel.
            if ($release.draft -or $release.tag_name -notmatch '^v(\d+\.\d+\.\d+)$') { continue }
            $numeric = [version]$Matches[1]
            if ($numeric -ge $candidate) { continue }
            $asset = $release.assets | Where-Object name -eq "OpenDeskmate-$numeric-win-x64-installer.exe" | Select-Object -First 1
            if ($asset) { [pscustomobject]@{Version=$numeric; Tag=$release.tag_name; Asset=$asset} }
        }
    }
) | Sort-Object Version -Descending | Select-Object -First 1
if (!$previous -or $previous.Asset.digest -notmatch '^sha256:([a-f0-9]{64})$') {
    throw 'No earlier published Windows installer with a GitHub SHA-256 digest was available.'
}
$expectedHash = $Matches[1]
Write-Output "Downloading the published $($previous.Tag) installer for the upgrade to v$ExpectedVersion."
gh release download $previous.Tag --repo $repo --pattern $previous.Asset.name --dir $sandbox
if ($LASTEXITCODE -ne 0) { throw 'Failed to download the previous release.' }
$oldInstaller = Join-Path $sandbox $previous.Asset.name
if ((Get-FileHash -LiteralPath $oldInstaller -Algorithm SHA256).Hash -ne $expectedHash) {
    throw 'Previous installer does not match the published release digest.'
}
Write-Output "Installing $($previous.Tag) and saving the upgrade conversation."
Install-Build $oldInstaller -firstInstall
$installedExe = Join-Path $installDir 'OpenDeskmate.exe'
Test-App $installedExe $profile $previous.Version.ToString() 'seed'
$legacy = Join-Path $sandbox 'legacy-before-harness.json'
if (Test-Path -LiteralPath $legacy) {
    # Older installers cannot create real harness evidence. Build a test-only, distinct packaged
    # prerelease from the first lab implementation and open that same disposable user's profile.
    # The published legacy NSIS installation remains in place for the target installer to upgrade.
    if ((Get-Content -LiteralPath $legacy -Raw | ConvertFrom-Json).version -ne $previous.Version.ToString()) {
        throw 'Pre-lab version record does not match the installed published binary.'
    }
    $fixtureVersion = "$ExpectedVersion-lab-fixture.1"
    $fixtureDir = Join-Path $sandbox 'lab-predecessor'
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = (Get-Command node -CommandType Application | Select-Object -First 1).Source
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.WorkingDirectory = (Resolve-Path "$PSScriptRoot/..").Path
    foreach ($arg in @('scripts/package.cjs', '--win', '--x64', '--dir', "--config.extraMetadata.version=$fixtureVersion", "--config.directories.output=$fixtureDir", '--config.win.signAndEditExecutable=false', '--publish', 'never')) {
        $start.ArgumentList.Add($arg)
    }
    foreach ($name in @('GH_TOKEN','GITHUB_TOKEN','ACTIONS_RUNTIME_TOKEN','WIN_CSC_LINK','WIN_CSC_KEY_PASSWORD','CSC_LINK','CSC_KEY_PASSWORD')) {
        $start.Environment.Remove($name) | Out-Null
    }
    $start.Environment['CSC_IDENTITY_AUTO_DISCOVERY'] = 'false'
    $fixtureBuild = [Diagnostics.Process]::Start($start)
    $fixtureBuild.WaitForExit()
    if ($fixtureBuild.ExitCode -ne 0) { throw 'Failed to build the lab predecessor fixture.' }
    Write-Output "Opening packaged test fixture $fixtureVersion to seed original trial evidence before NSIS upgrades the installed release."
    Test-App (Join-Path $fixtureDir 'win-unpacked/OpenDeskmate.exe') $profile $fixtureVersion 'seed-lab'
}
if (!(Test-Path -LiteralPath (Join-Path $sandbox 'original-harness-trial.json') -PathType Leaf)) {
    throw 'The pre-upgrade app must save an independently verified original harness trial.'
}
Write-Output "Installing v$ExpectedVersion over $($previous.Tag)."
Install-Build $installer
Assert-Publisher $installedExe
Test-App $installedExe $profile $ExpectedVersion 'preserve'
Test-App $portable $portableProfile $ExpectedVersion 'portable'
Write-Output "Verified the signed upgrade from $($previous.Tag) to v$ExpectedVersion, retained the original harness trial and its evidence, chat, preferences and uncommitted workspace changes, and launched the portable download with a clean profile."
