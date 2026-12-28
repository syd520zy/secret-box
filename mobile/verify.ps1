param(
 [string]$Tools="$env:ANDROID_HOME/build-tools/35.0.0",
 [string]$OutputDirectory="$PSScriptRoot/out/0.3",
 [ValidateSet("test","release")][string]$Tag="test"
)
$ErrorActionPreference="Stop"
Add-Type -AssemblyName System.IO.Compression.FileSystem
function Get-VerifiedSigner([string]$path){
 $lines=& java.exe -jar "$Tools/lib/apksigner.jar" verify --print-certs $path
 if ($LASTEXITCODE) {throw "Invalid APK signature"}
 $info=@($lines | Where-Object {$_ -match 'certificate SHA-256 digest:'})
 if ($info.Count -ne 1) {throw "Expected one signer"}
 return $info[0]
}
$vault="$OutputDirectory/anxin-vault-$Tag.apk"
$helper="$OutputDirectory/anxin-helper-$Tag.apk"
if ((Get-VerifiedSigner $vault) -ne (Get-VerifiedSigner $helper)) {throw "Different APK signers"}
$manifest=& "$Tools/aapt.exe" dump permissions $vault
if ($LASTEXITCODE -or ($manifest -match 'INTERNET|ACCESS_NETWORK_STATE') -or !($manifest -match 'REQUEST_INSTALL_PACKAGES')) {throw "Incorrect vault permissions"}
$other=& "$Tools/aapt.exe" dump permissions $helper
if ($LASTEXITCODE -or !($other -match 'INTERNET') -or !($other -match 'READ_SNAPSHOT')) {throw "Incorrect helper permissions"}
if (!($other -match 'android\.permission\.USE_BIOMETRIC')) {throw "Missing helper check-in permission"}
if ($Tag -eq 'test' -and (!($manifest -match 'cn\.anxin\.local\.trial03\.READ_SNAPSHOT') -or !($other -match 'cn\.anxin\.local\.trial03\.READ_SNAPSHOT'))) {throw "Trial conflicts with previous release"}
$tree=& "$Tools/aapt.exe" dump xmltree $helper AndroidManifest.xml
if ($LASTEXITCODE -or !($tree -match 'courier.*\.recovered') -or !($tree -match '\.Recovery"')) {throw "Missing native restore entry points"}
$archive=[IO.Compression.ZipFile]::OpenRead($vault)
try {
 $stream=$archive.GetEntry("assets/helper.apk").Open()
 try {
   if ((Get-FileHash -InputStream $stream).Hash -ne (Get-FileHash -LiteralPath $helper).Hash){throw "Embedded plugin differs"}
 } finally {$stream.Dispose()}
} finally {$archive.Dispose()}
Write-Output "PASS: same signer, embedded helper bytes, no network permission on vault"
$classes=New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ("ax-timing-"+[guid]::NewGuid()))
try {
 & javac.exe -encoding UTF-8 -d $classes.FullName "$PSScriptRoot/helper/Timing.java" "$PSScriptRoot/tests/TimingTest.java" "$PSScriptRoot/helper/RecoveryClient.java" "$PSScriptRoot/tests/RecoveryTest.java"
 if ($LASTEXITCODE){throw "Compilation failed"}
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
