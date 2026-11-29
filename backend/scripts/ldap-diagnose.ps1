[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('student', 'employee')]
    [string] $AccountType,
    [switch] $ShowValues,
    [string] $LdapUrl = 'ldap://ldap.technikum-wien.at',
    [string] $BaseDN = 'ou=people,dc=technikum-wien,dc=at'
)

$ErrorActionPreference = 'Stop'
$process = $null
$processStarted = $false
$usernameSecure = $null
$passwordSecure = $null
$usernamePointer = [IntPtr]::Zero
$passwordPointer = [IntPtr]::Zero
$usernamePlain = $null
$passwordPlain = $null
$payload = $null
$inputBytes = $null
$exitCode = 1

try {
    $node = (Get-Command node -CommandType Application -ErrorAction Stop).Source
    $script = Join-Path $PSScriptRoot 'ldap-diagnose.js'
    if (-not (Test-Path -LiteralPath $script -PathType Leaf)) { throw 'missing_script' }

    # Both inputs are masked and never passed in command-line arguments,
    # environment variables or files. AccountType is only a comparison label.
    $usernameSecure = Read-Host 'Eigene FH-Kennung (uid, ohne @Domain)' -AsSecureString
    $passwordSecure = Read-Host 'Eigenes LDAP-Passwort' -AsSecureString
    $usernamePointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($usernameSecure)
    $passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($passwordSecure)
    $usernamePlain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($usernamePointer)
    $passwordPlain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
    $payload = @{
        username = $usernamePlain
        password = $passwordPlain
        accountType = $AccountType
        ldapUrl = $LdapUrl
        baseDN = $BaseDN
        showValues = [bool] $ShowValues
    } | ConvertTo-Json -Compress

    $start = New-Object System.Diagnostics.ProcessStartInfo
    $start.FileName = $node
    $start.Arguments = '"' + $script + '"'
    $start.UseShellExecute = $false
    $start.RedirectStandardInput = $true
    $process = New-Object System.Diagnostics.Process
    $process.StartInfo = $start
    $null = $process.Start()
    $processStarted = $true
    # Write UTF-8 bytes directly: StandardInputEncoding is unavailable in the
    # .NET Framework used by Windows PowerShell 5.1.
    $inputBytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
    $process.StandardInput.BaseStream.Write($inputBytes, 0, $inputBytes.Length)
    $process.StandardInput.BaseStream.Close()
    [Array]::Clear($inputBytes, 0, $inputBytes.Length)
    $inputBytes = $null
    $payload = $null
    $usernamePlain = $null
    $passwordPlain = $null
    $process.WaitForExit()
    $exitCode = $process.ExitCode
} catch {
    # Exception text can contain connection/identity details; use fixed text.
    [Console]::Error.WriteLine('LDAP-Diagnose konnte nicht ausgefuehrt werden. Node.js, backend-Abhaengigkeiten und Parameter pruefen.')
} finally {
    $payload = $null
    $usernamePlain = $null
    $passwordPlain = $null
    if ($null -ne $inputBytes) { [Array]::Clear($inputBytes, 0, $inputBytes.Length) }
    if ($usernamePointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($usernamePointer) }
    if ($passwordPointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer) }
    if ($null -ne $usernameSecure) { $usernameSecure.Dispose() }
    if ($null -ne $passwordSecure) { $passwordSecure.Dispose() }
    if ($null -ne $process) {
        if ($processStarted -and -not $process.HasExited) { $process.Kill() }
        $process.Dispose()
    }
}

exit $exitCode
