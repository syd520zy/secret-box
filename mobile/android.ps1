# Stable application IDs. Only the manifests' versionCode and versionName change per release.
function Get-AnxinBuild([string]$Tag) {
    [xml]$vault=Get-Content -Raw -Encoding UTF8 -LiteralPath "$PSScriptRoot/vault/AndroidManifest.xml"
    [xml]$helper=Get-Content -Raw -Encoding UTF8 -LiteralPath "$PSScriptRoot/helper/AndroidManifest.xml"
    $version=$vault.manifest.versionName
    if ($version -notmatch '^\d+\.\d+\.\d+$' -or $helper.manifest.versionName -ne $version -or
        $vault.manifest.versionCode -ne $helper.manifest.versionCode) {throw "Mismatched Android versions"}
    $suffix=if ($Tag -eq 'test') {'.trial'} else {''}
    [pscustomobject]@{
        Vault="cn.anxin.local$suffix"; Helper="cn.anxin.courier$suffix"
        Version=$version; Code=[int]$vault.manifest.versionCode
        Output="$PSScriptRoot/out/$version"
    }
}
function Get-AnxinApk([string]$Path,[string]$Tools) {
    $lines=& java.exe -jar "$Tools/lib/apksigner.jar" verify --print-certs $Path
    if ($LASTEXITCODE) {throw "Invalid APK signature"}
    $signer=@($lines | Where-Object {$_ -match 'certificate SHA-256 digest:'})
    if ($signer.Count -ne 1 -or $signer[0] -notmatch 'digest: ([0-9a-f]{64})$') {throw "Expected one signer"}
    $fingerprint=$Matches[1]
    $badge=& "$Tools/aapt.exe" dump badging $Path
    if ($LASTEXITCODE -or $badge[0] -notmatch "^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'"){
        throw "Could not read APK identity"
    }
    [pscustomobject]@{Package=$Matches[1]; Code=[int]$Matches[2]; Version=$Matches[3]; Signer=$fingerprint}
}
