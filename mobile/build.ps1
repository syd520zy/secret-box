param(
 [string]$Platform = "$env:ANDROID_HOME/platforms/android-35",
 [string]$Tools = "$env:ANDROID_HOME/build-tools/35.0.0",
 [ValidateSet("vault","helper","all")][string]$Target = "all",
 [string]$OutputDirectory = "$PSScriptRoot/out/0.3.10",
 [string]$DefaultRelay = "",
 [string]$Keystore,
 [string]$KeyAlias = "anxin"
)
$ErrorActionPreference = "Stop"
if($DefaultRelay -and $DefaultRelay -cnotmatch '\Ahttps://[a-zA-Z0-9.-]+(:[0-9]{1,5})?(/[a-zA-Z0-9_-]+)*/?\z'){
 throw "DefaultRelay must be an HTTPS base URL without credentials or query"
}
function Invoke-BuildTool {
  $exe,$arguments=$args
  & $exe @arguments
  if ($LASTEXITCODE -ne 0) {throw "$exe failed with exit code $LASTEXITCODE"}
}
$platformJar = (Resolve-Path "$Platform/android.jar").Path
$Tools = (Resolve-Path $Tools).Path
$out = (New-Item -ItemType Directory -Force $OutputDirectory).FullName
$work = (New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ("anxin-build-"+[guid]::NewGuid()))).FullName
try {
 if (!$Keystore) {
   $Keystore = "$work/test.p12"
   $env:AX_TEST_PASS = [guid]::NewGuid().ToString()
   $keyPass = "AX_TEST_PASS"
   Invoke-BuildTool keytool.exe -genkeypair -alias $KeyAlias -keyalg RSA -keysize 3072 -keystore $Keystore '-storepass:env' $keyPass -dname "CN=Anxin Local Test" -validity 365
   $tag="test"
 } else {
   $keyPass="AX_SIGNING_PASSWORD"
   $tag="release"
 }
 foreach ($module in @("helper","vault")){
   if ($Target -eq "helper" -and $module -eq "vault") {continue}
   $src="$PSScriptRoot/$module"
   $tmp=(New-Item -ItemType Directory "$work/$module").FullName
   # Keep this trial's storage, providers and signature permissions separate from previous test builds.
   $generated=(New-Item -ItemType Directory "$tmp/src").FullName
   foreach ($inputFile in (Get-ChildItem -Path "$src/*.java","$src/AndroidManifest.xml")) {
     $sourceText=[IO.File]::ReadAllText($inputFile.FullName)
     if($tag -eq 'test'){
       $sourceText=$sourceText.Replace('cn.anxin.local','cn.anxin.local.trial0310').Replace('cn.anxin.courier','cn.anxin.courier.trial0310')
       if($module -eq "helper"){$sourceText=$sourceText -replace '(android:label="[^"]+)"','$1 0.3.10"'}
     }
     $sourceText=$sourceText.Replace('String DEFAULT_BASE = "";',('String DEFAULT_BASE = "'+$DefaultRelay+'";'))
     [IO.File]::WriteAllText((Join-Path $generated $inputFile.Name),$sourceText,[Text.UTF8Encoding]::new($false))
   }
   $src=$generated
   New-Item -ItemType Directory "$tmp/classes" | Out-Null
   $extra=@()
   if($module -eq "vault"){
     Push-Location "$PSScriptRoot/../frontend"
     try {Invoke-BuildTool npm.cmd run build:offline}
     finally {Pop-Location}
     New-Item -ItemType Directory "$tmp/assets" | Out-Null
     Invoke-BuildTool node.exe "$PSScriptRoot/../frontend/offline/android-page.cjs" "$tmp/assets/index.html"
     Copy-Item -LiteralPath "$PSScriptRoot/../frontend/node_modules/@phosphor-icons/web/LICENSE" -Destination "$tmp/assets/Phosphor-LICENSE.txt"
     Copy-Item -LiteralPath "$PSScriptRoot/../frontend/node_modules/lunar-typescript/LICENSE" -Destination "$tmp/assets/Lunar-LICENSE.txt"
     Copy-Item -LiteralPath "$out/anxin-helper-$tag.apk" -Destination "$tmp/assets/helper.apk"
     $extra=@("-A","$tmp/assets")
   }
   Invoke-BuildTool "$Tools/aapt2.exe" compile --dir "$PSScriptRoot/vault/res" -o "$tmp/res.zip"
   Invoke-BuildTool "$Tools/aapt2.exe" link -o "$tmp/app.apk" --manifest "$src/AndroidManifest.xml" -I $platformJar @extra "$tmp/res.zip"
   $sources=@(Get-ChildItem "$src/*.java" | ForEach-Object FullName)
   Invoke-BuildTool javac.exe -source 8 -target 8 -encoding UTF-8 -bootclasspath "$Tools/core-lambda-stubs.jar;$platformJar" -d "$tmp/classes" @sources
   Invoke-BuildTool jar.exe cf "$tmp/code.jar" -C "$tmp/classes" .
   Invoke-BuildTool java.exe -cp "$Tools/lib/d8.jar" com.android.tools.r8.D8 --lib $platformJar --min-api 30 --output $tmp "$tmp/code.jar"
   Invoke-BuildTool jar.exe uf "$tmp/app.apk" -C $tmp classes.dex
   Invoke-BuildTool "$Tools/zipalign.exe" -f 4 "$tmp/app.apk" "$tmp/aligned.apk"
   $apk="$out/anxin-$module-$tag.apk"
   Invoke-BuildTool java.exe -jar "$Tools/lib/apksigner.jar" sign --ks $Keystore --ks-key-alias $KeyAlias --ks-pass "env:$keyPass" --out $apk "$tmp/aligned.apk"
   Invoke-BuildTool java.exe -jar "$Tools/lib/apksigner.jar" verify --verbose $apk
   $permissions = & "$Tools/aapt.exe" dump permissions $apk
   if ($LASTEXITCODE -or ($module -eq 'vault' -and ($permissions -match 'INTERNET'))) {throw "APK permission check failed"}
   Write-Output $permissions
   Get-FileHash $apk
 }
} finally {
 Remove-Item Env:AX_TEST_PASS -ErrorAction SilentlyContinue
 $absolute = (Resolve-Path -LiteralPath $work).Path
 if ((Split-Path $absolute -Parent) -eq ([IO.Path]::GetTempPath().TrimEnd('\')) -and (Split-Path $absolute -Leaf) -match '^anxin-build-[0-9a-f-]{36}$') {
   Remove-Item -LiteralPath $absolute -Recurse -Force
 }
}
