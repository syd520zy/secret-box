param(
 [string]$Platform = "$env:ANDROID_HOME/platforms/android-35",
 [string]$Tools = "$env:ANDROID_HOME/build-tools/35.0.0",
 [ValidateSet("vault","helper","all")][string]$Target = "all",
 [string]$OutputDirectory,
 [switch]$InitializeSigning,
 [string]$DefaultRelay = "",
 [string]$Keystore,
 [string]$KeyAlias = "anxin"
)
$ErrorActionPreference = "Stop"
# Persist the public endpoint only for personal trial builds. Never read any credentials.
$trialRelay = Join-Path $env:LOCALAPPDATA "AnxinVault/AndroidTrial/relay.txt"
if(!$Keystore -and !$PSBoundParameters.ContainsKey("DefaultRelay") -and (Test-Path -LiteralPath $trialRelay)){
 $DefaultRelay = [IO.File]::ReadAllText($trialRelay).Trim()
 if(!$DefaultRelay){throw "Missing personal relay URL"}
}
$DefaultRelay = $DefaultRelay.TrimEnd('/')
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
. "$PSScriptRoot/android.ps1"
$tag=if($Keystore){"release"}else{"test"}
$identity=Get-AnxinBuild $tag
if(!$OutputDirectory){$OutputDirectory=$identity.Output}
$out = (New-Item -ItemType Directory -Force $OutputDirectory).FullName
$work = (New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ("anxin-build-"+[guid]::NewGuid()))).FullName
try {
 if (!$Keystore) {
   # This key never enters the build tree. Losing either file must not silently change signers.
   $signingRoot=Join-Path $env:LOCALAPPDATA "AnxinVault\AndroidTrial"
   $Keystore=Join-Path $signingRoot "signing.p12"
   $protected=Join-Path $signingRoot "password.dpapi"
   $keyPass="AX_TRIAL_SIGN_PASS"
   if($InitializeSigning){
     if(!(Test-Path -LiteralPath $signingRoot)){New-Item -ItemType Directory -Path $signingRoot | Out-Null}
     if(Get-ChildItem -LiteralPath $signingRoot -Force){throw "Signing directory not empty. Refusing to replace a key."}
     $env:AX_TRIAL_SIGN_PASS=[guid]::NewGuid().ToString('N')+[guid]::NewGuid().ToString('N')
     ConvertTo-SecureString $env:AX_TRIAL_SIGN_PASS -AsPlainText -Force | ConvertFrom-SecureString |
       Out-File -LiteralPath $protected -Encoding ASCII -NoClobber
     Invoke-BuildTool keytool.exe -genkeypair -alias $KeyAlias -keyalg RSA -keysize 3072 -storetype PKCS12 -keystore $Keystore '-storepass:env' $keyPass -dname "CN=Anxin Android Trial" -validity 10950
     Remove-Item Env:AX_TRIAL_SIGN_PASS
   } else {
     if(!(Test-Path -LiteralPath $Keystore) -or !(Test-Path -LiteralPath $protected)){
       throw "Missing persistent signing files. Restore the original key. -InitializeSigning is only for a first build."
     }
   }
 } else {
   if($InitializeSigning){throw "Cannot initialize with a supplied release key"}
   $keyPass="AX_SIGNING_PASSWORD"
 }
 foreach ($module in @("helper","vault")){
   if ($Target -eq "helper" -and $module -eq "vault") {continue}
   $src="$PSScriptRoot/$module"
   $tmp=(New-Item -ItemType Directory "$work/$module").FullName
   $generated=(New-Item -ItemType Directory "$tmp/src").FullName
   foreach ($inputFile in (Get-ChildItem -Path "$src/*.java","$src/AndroidManifest.xml")) {
     $sourceText=[IO.File]::ReadAllText($inputFile.FullName)
     if($tag -eq 'test'){
       $sourceText=$sourceText.Replace('cn.anxin.local',$identity.Vault).Replace('cn.anxin.courier',$identity.Helper)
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
     $modules="$PSScriptRoot/../frontend/node_modules"
     Copy-Item -LiteralPath "$modules/tesseract.js-core/tesseract-core-lstm.wasm.js" -Destination "$tmp/assets/ocr.js"
     Copy-Item -LiteralPath "$modules/tesseract.js-core/LICENSE" -Destination "$tmp/assets/Tesseract-LICENSE.txt"
     foreach($lang in @("chi_sim","eng")){
       Copy-Item -LiteralPath "$modules/@tesseract.js-data/$lang/4.0.0_best_int/$lang.traineddata.gz" -Destination "$tmp/assets/$lang.gz"
     }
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
   # Expose the password only to apksigner, never npm or other build tools.
   if($tag -eq "test"){
     $secret=Get-Content -LiteralPath $protected | ConvertTo-SecureString
     try {$env:AX_TRIAL_SIGN_PASS=[System.Net.NetworkCredential]::new('', $secret).Password}
     finally {$secret.Dispose()}
   }
   try {
     Invoke-BuildTool java.exe -jar "$Tools/lib/apksigner.jar" sign --ks $Keystore --ks-key-alias $KeyAlias --ks-pass "env:$keyPass" --out $apk "$tmp/aligned.apk"
   } finally {
     if($tag -eq "test"){Remove-Item Env:AX_TRIAL_SIGN_PASS -ErrorAction SilentlyContinue}
   }
   $built=Get-AnxinApk $apk $Tools
   if($built.Package -ne $identity.$module -or $built.Code -ne $identity.Code -or $built.Version -ne $identity.Version){throw "APK identity mismatch"}
   $permissions = & "$Tools/aapt.exe" dump permissions $apk
   if ($LASTEXITCODE -or ($module -eq 'vault' -and ($permissions -match 'INTERNET'))) {throw "APK permission check failed"}
   Write-Output $permissions
   Get-FileHash $apk
 }
} finally {
 if($tag -eq "test"){Remove-Item Env:AX_TRIAL_SIGN_PASS -ErrorAction SilentlyContinue}
 $absolute = (Resolve-Path -LiteralPath $work).Path
 if ((Split-Path $absolute -Parent) -eq ([IO.Path]::GetTempPath().TrimEnd('\')) -and (Split-Path $absolute -Leaf) -match '^anxin-build-[0-9a-f-]{36}$') {
   Remove-Item -LiteralPath $absolute -Recurse -Force
 }
}
