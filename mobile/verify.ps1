param(
 [string]$Tools="$env:ANDROID_HOME/build-tools/35.0.0",
 [string]$OutputDirectory,
 [ValidateSet("test","release")][string]$Tag="test",
 [ValidatePattern('^emulator-[0-9]+$')][string]$Emulator,
 [string]$Adb="adb.exe",
 [switch]$CheckHelper
)
$ErrorActionPreference="Stop"
Add-Type -AssemblyName System.IO.Compression.FileSystem
. "$PSScriptRoot/android.ps1"
$identity=Get-AnxinBuild $Tag
if(!$OutputDirectory){$OutputDirectory=$identity.Output}
$vault="$OutputDirectory/anxin-vault-$Tag.apk"
$helper="$OutputDirectory/anxin-helper-$Tag.apk"
$mainApk=Get-AnxinApk $vault $Tools
$pluginApk=Get-AnxinApk $helper $Tools
if ($mainApk.Package -ne $identity.Vault -or $pluginApk.Package -ne $identity.Helper -or
    $mainApk.Code -ne $identity.Code -or $pluginApk.Code -ne $identity.Code -or
    $mainApk.Version -ne $identity.Version -or $pluginApk.Version -ne $identity.Version){throw "Incorrect app IDs or version"}
Write-Output "PASS: stable package IDs and matched versions"
if ($mainApk.Signer -ne $pluginApk.Signer) {throw "Different APK signers"}
$vaultTree=& "$Tools/aapt.exe" dump xmltree $vault AndroidManifest.xml
if (!($vaultTree -match 'android.intent.action.PROCESS_TEXT') -or !($vaultTree -match 'android.intent.action.CREATE_NOTE') -or ($vaultTree -match 'com\.hihonor\.notepad')){throw "Check narrowly scoped note access"}
if ($LASTEXITCODE -or !($vaultTree -match 'android:icon.*=@0x') -or !($vaultTree -match 'android.intent.action.SEND') -or ($vaultTree -match 'android:debuggable.*0xffffffff')){throw "Incorrect launcher or text sharing manifest"}
$badge=& "$Tools/aapt.exe" dump badging $vault
$expectedLabel=-join ([char[]]@(0x5b89,0x5fc3,0x5323))
if ($LASTEXITCODE -or !($badge -contains "application-label:'$expectedLabel'")) {throw "Incorrect app name"}
Write-Output "PASS: vault launcher icon, label and text sharing"
$manifest=& "$Tools/aapt.exe" dump permissions $vault
if ($LASTEXITCODE -or ($manifest -match 'INTERNET|ACCESS_NETWORK_STATE|QUERY_ALL_PACKAGES|MANAGE_EXTERNAL_STORAGE|READ_EXTERNAL_STORAGE') -or !($manifest -match 'REQUEST_INSTALL_PACKAGES')) {throw "Incorrect vault permissions"}
$other=& "$Tools/aapt.exe" dump permissions $helper
if ($LASTEXITCODE -or !($other -match 'INTERNET') -or !($other -match 'READ_SNAPSHOT')) {throw "Incorrect helper permissions"}
if (!($other -match 'android\.permission\.POST_NOTIFICATIONS') -or !($other -match 'android\.permission\.RECEIVE_BOOT_COMPLETED')) {throw "Missing check-in reminder permissions"}
if (!($other -match 'android\.permission\.USE_BIOMETRIC')) {throw "Missing helper check-in permission"}
$permission=[regex]::Escape($identity.Vault + ".READ_SNAPSHOT")
if (!($manifest -match $permission) -or !($other -match $permission)) {throw "Incorrect snapshot permission"}
$tree=& "$Tools/aapt.exe" dump xmltree $helper AndroidManifest.xml
if ($LASTEXITCODE -or !($tree -match 'courier.*\.recovered') -or !($tree -match '\.Recovery"')) {throw "Missing native restore entry points"}
if (!($tree -match '\.CheckinReminder"') -or !($tree -match 'android.intent.action.TIMEZONE_CHANGED')) {throw "Missing check-in reminder receiver"}
$vaultSource=[IO.File]::ReadAllText("$PSScriptRoot/vault/Vault.java")
$launch=[regex]::Match($vaultSource,'(?s)void plugin\(String section\).*?@JavascriptInterface')
if(!$launch.Success -or $launch.Value -match 'lockVault|\block\('){throw "Opening the helper must use the normal background lock"}
$archive=[IO.Compression.ZipFile]::OpenRead($vault)
try {
 foreach($asset in @("ocr.js","chi_sim.gz","eng.gz")){if($archive.GetEntry("assets/$asset").Length -lt 1000000){throw "Missing OCR asset $asset"}}
 Write-Output "PASS: local OCR runtime and language files"
 $reader=[IO.StreamReader]::new($archive.GetEntry("assets/index.html").Open(),[Text.Encoding]::UTF8)
 try {$page=$reader.ReadToEnd()} finally {$reader.Dispose()}
 $entryLabel=-join ([char[]]@(0x4e00,0x952e,0x4fe1,0x606f,0x65b0,0x589e))
 if(!$page.Contains($entryLabel) -or !$page.Contains('openLocalNotes') -or $page.Contains('openHonorNotes')){throw "Missing quick add or generic notes entry"}
 $profileLabels=@('9996,9875,5206,7C7B','8D44,6599,6A21,677F','8BC6,522B,522B,540D','5B89,5168,4E0E,63D0,9192')
 foreach($codes in $profileLabels){
   $caption=-join ($codes.Split(',')|ForEach-Object {[char][Convert]::ToInt32($_,16)})
   if(!$page.Contains($caption)){throw "Missing preference entry $codes"}
 }
 if(!$page.Contains('resumeVault') -or !$page.Contains('elapsedTime')){throw "Missing foreground lock refresh"}
 $tab=-join ([char[]]@(0x52a9,0x624b))
 $profile=-join ([char[]]@(0x6211,0x7684))
 if($page.Contains(('"' + $tab + '","' + $profile + '"')) -or !$page.Contains('plugin("backup")') -or !$page.Contains('plugin("family")')){
   throw "Expected backup and family under profile without a duplicate helper tab"
 }
 Write-Output "PASS: helper navigation, reminder receiver and independent lock refresh"
 $modules=[regex]::Matches($page,'(?s)<script type="module">(.+?)</script>')
 if($modules.Count -ne 1 -or $page -match '<script[^>]*\bsrc\s*=|<link[^>]*\bhref\s*=' -or
    !$page.Contains("connect-src 'none'") -or !$page.Contains('<style>') -or !$page.Contains('pageReady')){
   throw "Offline WebView must start with one self-contained document"
 }
 $hash=[Security.Cryptography.SHA256]::Create()
 try {
   $digest=[Convert]::ToBase64String($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($modules[0].Groups[1].Value)))
   if(!$page.Contains("script-src 'sha256-$digest'")){throw "Inline script blocked by content security policy"}
 } finally {$hash.Dispose()}
 Write-Output "PASS: self-contained WebView entry and matching script digest"
 $stream=$archive.GetEntry("assets/helper.apk").Open()
 try {
   if ((Get-FileHash -InputStream $stream).Hash -ne (Get-FileHash -LiteralPath $helper).Hash){throw "Embedded plugin differs"}
 } finally {$stream.Dispose()}
} finally {$archive.Dispose()}
Write-Output "PASS: same signer, embedded helper bytes, no network permission on vault"
if ($Tag -eq 'test'){
 & "$PSScriptRoot/tests/UpdateGuardTest.ps1" -Tools $Tools -OutputDirectory $OutputDirectory
}
if ($CheckHelper -and !$Emulator) {throw "CheckHelper requires -Emulator"}
if ($Emulator) {
 [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
 if ($Tag -ne 'test' -or (& $Adb -s $Emulator shell getprop ro.kernel.qemu) -ne '1') {
   throw "Startup smoke test requires a disposable Android emulator with the trial APK installed"
 }
 $package=$identity.Vault
 $status=& $Adb -s $Emulator shell am start -W -n "$package/.Vault"
 if ($LASTEXITCODE -or !($status -match 'Status: ok')) {throw "Vault did not launch"}
 # An empty WebView can also return Status: ok. Check the rendered form without logging its contents.
 $rendered=$false
 for ($attempt=0; $attempt -lt 5; $attempt++){
   Start-Sleep -Milliseconds 700
   $ui=(& $Adb -s $Emulator exec-out uiautomator dump /dev/tty 2>$null) -join ""
   if ($ui.Contains('package="' + $package + '"') -and
       $ui.Contains('class="android.widget.EditText"') -and
       $ui.Contains('class="android.widget.Button"') -and $ui.Contains('password="true"')){
     $rendered=$true
     break
   }
 }
 if (!$rendered){throw "Vault form did not render. Start on the create or unlock screen."}
 Write-Output "PASS: Android WebView rendered the offline vault form"
 if ($CheckHelper) {
   # Open through the vault so the signature permission is exercised. No credentials, no requests.
   [xml]$tree=$ui.Substring(0,$ui.IndexOf('</hierarchy>')+12)
   $entry=$tree.SelectSingleNode('//node[@text="从云端恢复"]')
   if (!$entry -or $entry.bounds -notmatch '^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$'){
     throw "Install the paired helper and start on the vault's first-run or lock screen"
   }
   $x=[int](([int]$Matches[1]+[int]$Matches[3])/2)
   $y=[int](([int]$Matches[2]+[int]$Matches[4])/2)
   & $Adb -s $Emulator shell input tap $x $y
   Start-Sleep -Milliseconds 900
   $ui=(& $Adb -s $Emulator exec-out uiautomator dump /dev/tty) -join ""
   if (!$ui.Contains('package="' + $identity.Helper + '"') -or !$ui.Contains('text="查看备份版本"') -or
       !$ui.Contains('text="取消"') -or !$ui.Contains('password="true"')){
     throw "Helper recovery form did not render"
   }
   & $Adb -s $Emulator shell input keyevent 4
   Start-Sleep -Milliseconds 800
   $ui=(& $Adb -s $Emulator exec-out uiautomator dump /dev/tty) -join ""
   if (!$ui.Contains('package="' + $package + '"') -or !$ui.Contains('password="true"')){
     throw "Helper did not return to the vault form"
   }
   Write-Output "PASS: paired helper rendered recovery and returned to vault"
 }
}
$classes=New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ("ax-timing-"+[guid]::NewGuid()))
try {
 & javac.exe -encoding UTF-8 -d $classes.FullName "$PSScriptRoot/vault/BiometricAttempts.java" "$PSScriptRoot/tests/BiometricAttemptsTest.java" "$PSScriptRoot/vault/BackgroundLock.java" "$PSScriptRoot/tests/BackgroundLockTest.java" "$PSScriptRoot/vault/ClipboardLease.java" "$PSScriptRoot/tests/ClipboardLeaseTest.java" "$PSScriptRoot/helper/Timing.java" "$PSScriptRoot/tests/TimingTest.java" "$PSScriptRoot/helper/RecoveryClient.java" "$PSScriptRoot/tests/RecoveryTest.java"
 if ($LASTEXITCODE){throw "Compilation failed"}
 & java.exe -cp $classes.FullName cn.anxin.local.BiometricAttemptsTest
 if ($LASTEXITCODE){throw "Biometric fallback check failed"}
 & java.exe -cp $classes.FullName cn.anxin.local.BackgroundLockTest
 if ($LASTEXITCODE){throw "Background lock check failed"}
 & java.exe -cp $classes.FullName cn.anxin.local.ClipboardLeaseTest
 if ($LASTEXITCODE){throw "Clipboard lease check failed"}
 & java.exe -cp $classes.FullName cn.anxin.courier.TimingTest
 if ($LASTEXITCODE){throw "Schedule verification failed"}
 & java.exe -cp $classes.FullName cn.anxin.courier.RecoveryTest
 if ($LASTEXITCODE){throw "Recovery verification failed"}
} finally {
 $absolute=(Resolve-Path -LiteralPath $classes.FullName).Path
 if ((Split-Path $absolute -Parent) -eq ([IO.Path]::GetTempPath().TrimEnd('\')) -and (Split-Path $absolute -Leaf) -match '^ax-timing-[0-9a-f-]{36}$'){
  Remove-Item -LiteralPath $absolute -Recurse -Force
 }
}
