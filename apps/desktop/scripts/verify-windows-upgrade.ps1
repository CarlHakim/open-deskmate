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
    # Run inside an explicitly designated disposable Windows VM with a clean user profile.
    [switch]$DisposableWindowsVm
)
$ErrorActionPreference = 'Stop'
$hostedRunner = $env:GITHUB_ACTIONS -eq 'true' -and $env:RUNNER_ENVIRONMENT -eq 'github-hosted' -and $env:RUNNER_OS -eq 'Windows'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or (!$hostedRunner -and !$DisposableWindowsVm)) {
    throw 'Run this installation test on a hosted Windows runner or use -DisposableWindowsVm inside a clean Windows test VM.'
}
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
Write-Output "Installing v$ExpectedVersion over $($previous.Tag)."
Install-Build $installer
Assert-Publisher $installedExe
Test-App $installedExe $profile $ExpectedVersion 'preserve'
Test-App $portable $portableProfile $ExpectedVersion 'portable'
Write-Output "Verified the signed upgrade from $($previous.Tag) to v$ExpectedVersion, retained chat, preferences and uncommitted workspace changes, and launched the portable download with a clean profile."
