# Update only. Never uninstall, clear app data, add a missing app or downgrade.
param(
 [Parameter(Mandatory)][ValidatePattern('^[a-zA-Z0-9._:-]+$')][string]$Serial,
 [string]$Tools="$env:ANDROID_HOME/build-tools/35.0.0",
 [string]$Adb="adb.exe",
 [string]$OutputDirectory,
 [ValidateSet("test","release")][string]$Tag="test",
 [switch]$CheckOnly
)
$ErrorActionPreference="Stop"
. "$PSScriptRoot/android.ps1"
$identity=Get-AnxinBuild $Tag
if(!$OutputDirectory){$OutputDirectory=$identity.Output}
function Invoke-AnxinDevice {
    $reply=& $Adb -s $Serial @args
    if($LASTEXITCODE){throw "Android operation failed. Stopping without removing any app."}
    return $reply
}
$userId=Invoke-AnxinDevice shell am get-current-user
if($userId -notmatch '^\d+$'){throw "Cannot identify current Android user"}
$packages=@(Invoke-AnxinDevice shell pm list packages --user $userId cn.anxin.)
if($packages -notcontains "package:$($identity.Vault)"){
    throw "No compatible vault installed. Legacy trials cannot be updated with this key. Nothing installed."
}
$work=New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ("anxin-update-"+[guid]::NewGuid()))
function Get-InstalledApk([string]$Package) {
    $paths=@(Invoke-AnxinDevice shell pm path --user $userId $Package)
    if($paths.Count -ne 1 -or $paths[0] -notmatch '^package:(/data/app/[^ ]+/base\.apk)$'){throw "Cannot verify installed $Package"}
    $copy=Join-Path $work.FullName "$Package.apk"
    Invoke-AnxinDevice pull $Matches[1] $copy | Out-Null
    Get-AnxinApk $copy $Tools
}
try {
    # Check both before changing either. A second run can resume after a declined helper update.
    $pending=@()
    foreach($module in @("vault","helper")){
        $package=$identity.$module
        $path=(Resolve-Path -LiteralPath "$OutputDirectory/anxin-$module-$Tag.apk").Path
        $next=Get-AnxinApk $path $Tools
        if($next.Package -ne $package -or $next.Code -ne $identity.Code -or $next.Version -ne $identity.Version){
            throw "Unexpected build for $package"
        }
        if($module -eq 'vault'){$signer=$next.Signer}
        if($next.Signer -ne $signer){throw "APK signers differ"}
        if($packages -notcontains "package:$package"){
            if($module -eq 'vault'){throw "No matching vault"}
            Write-Output "Optional helper not installed. Skipping."
            continue
        }
        $old=Get-InstalledApk $package
        if($old.Package -ne $package -or $old.Signer -ne $signer){throw "Incompatible signer for $package"}
        if($old.Code -gt $next.Code){throw "Refusing downgrade of $package"}
        if($old.Code -eq $next.Code){
            if((Get-FileHash -LiteralPath $path).Hash -ne (Get-FileHash -LiteralPath "$work/$package.apk").Hash){
                throw "Different build with same versionCode. Increment both manifest versions."
            }
            Write-Output "$package is already current."
            continue
        }
        Write-Output "Verified $package $($old.Version) -> $($next.Version)"
        $pending+=@([pscustomobject]@{Package=$package; Path=$path})
    }
    if(!$CheckOnly){
        foreach($item in $pending){
            $reply=Invoke-AnxinDevice install -r --user $userId $item.Path
            if($reply -notcontains 'Success'){throw "Update not confirmed. Check device."}
            $installed=Get-InstalledApk $item.Package
            if($installed.Package -ne $item.Package -or $installed.Code -ne $identity.Code -or $installed.Signer -ne $signer){
                throw "Installed APK verification failed"
            }
            Write-Output "PASS: updated $($item.Package) to $($installed.Version)"
        }
    }
} finally {
    foreach($package in @($identity.Vault,$identity.Helper)){
        $copy=Join-Path $work.FullName "$package.apk"
        if(Test-Path -LiteralPath $copy){Remove-Item -LiteralPath $copy}
    }
    Remove-Item -LiteralPath $work.FullName
}
