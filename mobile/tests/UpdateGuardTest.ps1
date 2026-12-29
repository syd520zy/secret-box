# Device-free regression for update.ps1. Reject all unexpected adb calls, especially writes.
param([Parameter(Mandatory)][string]$Tools,[Parameter(Mandatory)][string]$OutputDirectory)
$ErrorActionPreference='Stop'
. "$PSScriptRoot/../android.ps1"
$target=Get-AnxinBuild test
function Invoke-UpgradeFixture {
    $global:LASTEXITCODE=0
    if($args[0] -ne '-s' -or $args[1] -ne 'fixture'){throw 'Unexpected device'}
    switch -Wildcard ($args[2..($args.Length-1)] -join ' ') {
        'shell am get-current-user' {return '0'}
        'shell pm list packages *' {
            if($scenario -eq 'legacy'){return 'package:cn.anxin.local.trial0316'}
            "package:$($target.Vault)"
            if($scenario -ne 'offline'){"package:$($target.Helper)"}
            break
        }
        'shell pm path *' {return "package:/data/app/$($args[-1])/base.apk"}
        'pull *' {
            $kind=if($args[3].Contains($target.Helper) -and $scenario -ne 'wrongHelper'){'helper'}else{'vault'}
            Copy-Item -LiteralPath "$OutputDirectory/anxin-$kind-test.apk" -Destination $args[-1]
            break
        }
        default {throw "Disallowed device operation during $scenario"}
    }
}
foreach($scenario in 'legacy','wrongHelper','offline','current'){
    $failure=$null
    try {
        $lines=& "$PSScriptRoot/../update.ps1" -Serial fixture -Adb Invoke-UpgradeFixture -Tools $Tools -OutputDirectory $OutputDirectory
    }catch{$failure=$_.Exception.Message}
    if($scenario -eq 'legacy' -and $failure -like 'No compatible vault*'){continue}
    if($scenario -eq 'wrongHelper' -and $failure -like 'Incompatible signer*'){continue}
    if($failure){throw $failure}
    if($scenario -in 'legacy','wrongHelper'){throw "Expected update rejection: $scenario"}
    if($scenario -eq 'offline' -and !($lines -match 'Optional helper not installed')){throw "Helper should remain absent"}
    if($scenario -eq 'current' -and @($lines -match 'already current').Count -ne 2){throw "Expected two unchanged APKs"}
}
Write-Output 'PASS: update guard (legacy, mismatched helper, absent helper, already current)'
