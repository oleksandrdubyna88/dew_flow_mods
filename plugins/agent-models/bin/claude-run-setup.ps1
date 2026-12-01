# claude-run-setup.ps1 (agent-models 1.15.0): adds the restart starter to a PowerShell profile, so `claude` starts through
# claude-run.ps1. The PowerShell twin of claude-run-setup.sh.
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File claude-run-setup.ps1 <profile> <claude-run.ps1 path>
# The `restart` list runs it on `set up`, and `copy the PowerShell line` copies the same call as one line.
# It prints one word: `added`, `updated` (an old block with another path was replaced) or `already`.
# Exit codes: 0 done; 1 a check failed (nothing changed); 2 wrong arguments; 3 a marked block has no end line (fix it by hand);
# 4 the execution policy would stop the profile from running (nothing written).
# Safe by design: every check comes before any change. A new block is appended; an old block is replaced by writing the whole
# new text to a temp file beside the profile and moving it into place. The first backup (<profile>.agent-models-backup, the file
# before any setup) is kept; later runs never write over it. The profile is written as UTF-8 with a BOM: Windows PowerShell 5.1
# reads a file with no BOM as the ANSI code page, which breaks a path with a non-ASCII letter.
# The effective policy (the Process scope is left out: this script itself runs with -ExecutionPolicy Bypass) is read before any
# write. AGENT_MODELS_SETUP_POLICY replaces it for tests only: `Restricted`, or `MachinePolicy=AllSigned` for a Group Policy.

if ($args.Count -ne 2) {
  [Console]::Error.WriteLine('usage: claude-run-setup.ps1 <profile> <claude-run.ps1 path>')
  exit 2
}
$rc = [string]$args[0]
$script = [string]$args[1]

function Fail([string]$text, [int]$code) {
  [Console]::Error.WriteLine("claude-run-setup: $text")
  exit $code
}

if (-not (Test-Path -LiteralPath $script -PathType Leaf)) { Fail "no starter at $script" 1 }
$script = (Resolve-Path -LiteralPath $script).ProviderPath

$BEGIN = '# >>> agent-models claude-run (the restart button) >>>'
$END = '# <<< agent-models claude-run <<<'

# A PowerShell word in single quotes, any character safe: PowerShell reads ' and the curly quotes U+2018, U+2019, U+201A and
# U+201B as single quotes, and each one inside the word is doubled.
function Quote([string]$s) {
  $q = New-Object Text.StringBuilder
  foreach ($c in $s.ToCharArray()) {
    [void]$q.Append($c)
    if ($c -eq [char]39 -or $c -eq [char]0x2018 -or $c -eq [char]0x2019 -or $c -eq [char]0x201A -or $c -eq [char]0x201B) { [void]$q.Append($c) }
  }
  return "'" + $q.ToString() + "'"
}

$blockLines = @(
  $BEGIN,
  ('function claude { & ' + (Quote $script) + ' @args }'),
  ('function claude-run { & ' + (Quote $script) + ' @args }'),
  $END
)
$block = $blockLines -join "`n"

$rc = [IO.Path]::GetFullPath($(if ([IO.Path]::IsPathRooted($rc)) { $rc } else { Join-Path (Get-Location).ProviderPath $rc }))
$backupPath = "$rc.agent-models-backup"

# Can a file be made in this folder? (the probe is removed at once)
function Test-FolderWritable([string]$folder) {
  $probe = Join-Path $folder (".agent-models-probe-" + [Guid]::NewGuid().ToString('N'))
  try {
    [IO.File]::Create($probe).Dispose()
    Remove-Item -LiteralPath $probe -Force
    return $true
  } catch {
    return $false
  }
}

$exists = Test-Path -LiteralPath $rc
if ($exists) {
  if (-not (Test-Path -LiteralPath $rc -PathType Leaf)) { Fail "$rc is not a regular file" 1 }
  try {
    $fs = New-Object IO.FileStream($rc, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::ReadWrite)
    $fs.Dispose()
  } catch {
    Fail "$rc cannot be read and written; nothing changed" 1
  }
}
$folder = Split-Path -Parent $rc
$near = $folder
while ($near -and -not (Test-Path -LiteralPath $near -PathType Container)) { $near = Split-Path -Parent $near }
if (-not $near -or -not (Test-FolderWritable $near)) {
  if ($exists) { Fail "$rc cannot be replaced (its folder is not writable); nothing changed" 1 }
  Fail "cannot create $rc; nothing changed" 1
}

# The text. A byte order mark decides: UTF-16LE (FF FE) and UTF-16BE (FE FF) are what Windows PowerShell 5.1 writes with > and
# Out-File, UTF-8 (EF BB BF) what 5.1 and 7 write with a BOM; the BOM is dropped. No BOM: strict UTF-8, and a file that is not
# valid UTF-8 is read as the ANSI code page. The profile is written back as UTF-8 with a BOM.
function Read-Profile([string]$path) {
  $bytes = [IO.File]::ReadAllBytes($path)
  $utf16 = $bytes.Length -ge 2 -and (($bytes[0] -eq 0xFF -and $bytes[1] -eq 0xFE) -or ($bytes[0] -eq 0xFE -and $bytes[1] -eq 0xFF))
  $utf8bom = $bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF
  if ($utf16 -or $utf8bom) {
    $ms = New-Object IO.MemoryStream(, $bytes)
    $reader = New-Object IO.StreamReader($ms, (New-Object Text.UTF8Encoding($false)), $true)
    try { return $reader.ReadToEnd() } finally { $reader.Dispose() }
  }
  try {
    return (New-Object Text.UTF8Encoding($false, $true)).GetString($bytes)
  } catch {
    try {
      $enc = [Text.Encoding]::GetEncoding([Globalization.CultureInfo]::CurrentCulture.TextInfo.ANSICodePage)
    } catch {
      $enc = [Text.Encoding]::GetEncoding(28591)
    }
    return $enc.GetString($bytes)
  }
}

# The blocks in the file (a trailing CR is ignored, for a file with CRLF ends): the text of the last one, the lines outside
# the blocks, and whether every begin line has its end line after it.
$text = ''
if ($exists) { $text = Read-Profile $rc }
$open = $false
$count = 0
$last = ''
$blk = @()
$outside = New-Object 'System.Collections.Generic.List[string]'
foreach ($raw in $text.Split([char]10)) {
  $l = $raw -replace '\r$', ''
  if ($l -ceq $BEGIN) {
    if ($open) { Fail "$rc has '$BEGIN' with no '$END' after it; fix it by hand; nothing changed" 3 }
    $open = $true
    $count++
    $blk = @($l)
  } elseif ($open -and $l -ceq $END) {
    $open = $false
    $blk += $l
    $last = $blk -join "`n"
  } elseif ($open) {
    $blk += $l
  } else {
    $outside.Add($raw)
  }
}
if ($open) { Fail "$rc has '$BEGIN' with no '$END' after it; fix it by hand; nothing changed" 3 }

# The execution policy: a profile does not run under Restricted or AllSigned, so writing the block would do nothing.
function Get-ProfilePolicy {
  $ov = $env:AGENT_MODELS_SETUP_POLICY
  if (-not [string]::IsNullOrEmpty($ov)) {
    if ($ov -match '^([A-Za-z]+)=([A-Za-z]+)$') { return @($Matches[1], $Matches[2]) }
    return @('Test', $ov)
  }
  $list = @(Get-ExecutionPolicy -List)
  foreach ($scope in 'MachinePolicy', 'UserPolicy', 'CurrentUser', 'LocalMachine') {
    $e = $list | Where-Object { [string]$_.Scope -eq $scope } | Select-Object -First 1
    if ($e -and [string]$e.ExecutionPolicy -ne 'Undefined') { return @($scope, [string]$e.ExecutionPolicy) }
  }
  # Undefined everywhere: PowerShell 7 and Windows Server default to RemoteSigned, Windows PowerShell on a client to Restricted.
  if ($PSVersionTable.PSEdition -eq 'Core') { return @('Default', 'RemoteSigned') }
  try {
    $type = (Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction Stop).ProductType
    if ($type -ne 1) { return @('Default', 'RemoteSigned') }
  } catch {
    # not known: the strict answer
  }
  return @('Default', 'Restricted')
}
$policy = Get-ProfilePolicy
if ($policy[1] -eq 'Restricted' -or $policy[1] -eq 'AllSigned') {
  if ($policy[0] -eq 'MachinePolicy' -or $policy[0] -eq 'UserPolicy') {
    Fail "the execution policy is set by Group Policy ($($policy[0])=$($policy[1])): profiles cannot run; nothing changed" 4
  }
  Fail "PowerShell scripts are off ($($policy[1])): run  Set-ExecutionPolicy -Scope CurrentUser RemoteSigned  then press set up again; nothing changed" 4
}

if ($count -gt 0 -and $last -ceq $block) {
  Write-Output 'already'
  exit 0
}

$nl = if ($text -eq '' -or $text.Contains("`r`n")) { "`r`n" } else { "`n" }
$base = $outside -join "`n"
if ($base -ne '' -and -not $base.EndsWith("`n")) { $base += $nl }
$new = $base + (($blockLines -join $nl) + $nl)
$bom = New-Object Text.UTF8Encoding($true)

# The first backup only: the file before any setup.
if ($exists -and -not (Test-Path -LiteralPath $backupPath)) {
  try { Copy-Item -LiteralPath $rc -Destination $backupPath -ErrorAction Stop } catch { Fail "cannot write the backup $backupPath; nothing changed" 1 }
}

if ($count -eq 0) {
  # A new block: the profile is written in place (a missing profile folder is made first).
  try {
    if (-not (Test-Path -LiteralPath $folder -PathType Container)) { New-Item -ItemType Directory -Force -Path $folder -ErrorAction Stop | Out-Null }
    [IO.File]::WriteAllText($rc, $new, $bom)
  } catch {
    Fail "cannot write $rc ($($_.Exception.Message))" 1
  }
  Write-Output 'added'
} else {
  $tmp = "$rc.agent-models." + [Guid]::NewGuid().ToString('N').Substring(0, 8)
  try {
    [IO.File]::WriteAllText($tmp, $new, $bom)
    Move-Item -LiteralPath $tmp -Destination $rc -Force -ErrorAction Stop
  } catch {
    Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
    Fail "cannot replace $rc ($($_.Exception.Message))" 1
  }
  Write-Output 'updated'
}
