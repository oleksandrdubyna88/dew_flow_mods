# claude-keys-sync.ps1 (agent-models 1.15.0): fills the keys.json of the personal folder (%USERPROFILE%\.config\claude-tokens)
# from the CredsForDevs vault entry "claude long tokens" (kind config: entries with `label`, `account`, `token`, anywhere in its
# JSON). The PowerShell twin of claude-keys-sync.sh; it needs no jq (ConvertFrom-Json does the work).
#
# Needs `creds` on PATH, and the entry's code-access key in the file `key` of the personal folder (VS Code: right-click the
# entry, "Enable Code Access...") and VS Code open with the vault unlocked: `creds config -` asks that window. The key goes to
# creds on stdin, the tokens never reach a command line or the output, and the file is written as a temp file plus a replace, so a
# session reading it never sees half a file. A failed read leaves the old file as it was. The output names the labels only.
# CLAUDE_TOKENS_DIR replaces the personal folder; CLAUDE_KEYS_OUT is the folder the keys file goes to (the shared folder).
#
# Run by the mod's /keys-sync, or by hand: powershell.exe -NoProfile -ExecutionPolicy Bypass -File claude-keys-sync.ps1

function Fail([string]$text) {
  [Console]::Error.WriteLine("claude-keys-sync: $text")
  exit 2
}

$userHome = $env:USERPROFILE
if ([string]::IsNullOrEmpty($userHome)) { $userHome = $env:HOME }
$dir = $env:CLAUDE_TOKENS_DIR
if ([string]::IsNullOrEmpty($dir)) { $dir = Join-Path (Join-Path $userHome '.config') 'claude-tokens' }
$keyfile = Join-Path $dir 'key' # the vault key stays personal, also when the keys file goes to the shared folder
$out = $env:CLAUDE_KEYS_OUT
if ([string]::IsNullOrEmpty($out)) { $out = $dir } # the folder in use (the shared C:\ProgramData\claude-keys)

$creds = Get-Command creds -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $creds) { Fail "creds is not installed: copy keys.json by hand into $out" }
if (-not (Test-Path -LiteralPath $keyfile -PathType Leaf)) {
  Fail "no vault key in $keyfile. In VS Code: right-click 'claude long tokens', Enable Code Access..., and save the key there."
}
try {
  $key = ([IO.File]::ReadAllText($keyfile, (New-Object Text.UTF8Encoding($false)))).Trim()
} catch {
  Fail "cannot read the vault key in $keyfile"
}

# creds speaks UTF-8; the console of Windows PowerShell 5.1 decodes native output with the OEM code page. In a console that is
# already in UTF-8 it also puts a byte order mark before the key it pipes, unless the input encoding is set to one without it.
$oldEnc = $null
$oldIn = $null
try {
  $oldEnc = [Console]::OutputEncoding
  [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
  $oldIn = [Console]::InputEncoding
  [Console]::InputEncoding = New-Object Text.UTF8Encoding($false)
} catch {
  # no console to set: the defaults stay
}
$lines = $null
$exit = 1
try {
  $lines = @($key | & $creds.Source config -)
  $exit = $LASTEXITCODE
} catch {
  $exit = 1
} finally {
  if ($null -ne $oldEnc) { try { [Console]::OutputEncoding = $oldEnc } catch { } }
  if ($null -ne $oldIn) { try { [Console]::InputEncoding = $oldIn } catch { } }
  $key = $null
}
if ($exit -ne 0) { Fail 'creds could not read the entry. Is VS Code open with the vault unlocked?' }
$config = ($lines | ForEach-Object { [string]$_ }) -join "`n"
$lines = $null

# PowerShell 7.5 turns a date-like string into a date unless told not to: a label is always text.
$from = @{}
if ((Get-Command ConvertFrom-Json).Parameters.ContainsKey('DateKind')) { $from['DateKind'] = 'String' }
try {
  $root = @($config | ConvertFrom-Json @from -ErrorAction Stop)
} catch {
  Fail 'the entry is not JSON'
}
$config = $null

# Every object with a string `label` and a string `token`, at any depth (the same walk as jq's `..`).
$found = New-Object 'System.Collections.Generic.List[object]'
function Find-Keys($node) {
  if ($null -eq $node) { return }
  if ($node -is [string] -or $node -is [ValueType]) { return }
  if ($node -is [System.Collections.IEnumerable]) {
    foreach ($item in $node) { Find-Keys $item }
    return
  }
  $props = @($node.PSObject.Properties)
  $label = $props | Where-Object { $_.Name -ceq 'label' } | Select-Object -First 1
  $token = $props | Where-Object { $_.Name -ceq 'token' } | Select-Object -First 1
  if ($label -and $token -and $label.Value -is [string] -and $token.Value -is [string]) {
    $acct = $props | Where-Object { $_.Name -ceq 'account' } | Select-Object -First 1
    $account = ''
    if ($acct -and $null -ne $acct.Value) { $account = [string]$acct.Value }
    $l = $label.Value.Trim()
    $t = $token.Value.Trim()
    if ($l -ne '' -and $t -ne '') {
      $found.Add([ordered]@{ label = $l; account = $account; token = $t })
    }
  }
  foreach ($p in $props) { Find-Keys $p.Value }
}
foreach ($r in $root) { Find-Keys $r }
if ($found.Count -eq 0) { Fail 'the entry holds no key (no object with a label and a token)' }
$json = ConvertTo-Json -InputObject ($found.ToArray()) -Depth 4 -Compress

if ($out -eq $dir) {
  try {
    New-Item -ItemType Directory -Force -Path $out -ErrorAction Stop | Out-Null
  } catch {
    Fail "cannot create $out"
  }
} else {
  $probe = Join-Path $out ('.keys-probe-' + [Guid]::NewGuid().ToString('N'))
  $writable = $false
  if (Test-Path -LiteralPath $out -PathType Container) {
    try {
      [IO.File]::Create($probe).Dispose()
      Remove-Item -LiteralPath $probe -Force
      $writable = $true
    } catch {
      $writable = $false
    }
  }
  if (-not $writable) { Fail "cannot write $out (the shared keys folder: ask its owner for the group's write right)" }
}

# A temp file in the same folder (it takes the folder's inherited rights), then one replace.
$target = Join-Path $out 'keys.json'
$tmp = Join-Path $out ('.keys.json.' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
try {
  [IO.File]::WriteAllText($tmp, $json + "`n", (New-Object Text.UTF8Encoding($false)))
  if (Test-Path -LiteralPath $target -PathType Leaf) {
    [IO.File]::Replace($tmp, $target, [NullString]::Value) # no backup file ($null becomes "" in Windows PowerShell 5.1: an illegal path)
  } else {
    [IO.File]::Move($tmp, $target)
  }
} catch {
  Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
  Fail "cannot write $target ($($_.Exception.Message))"
}

$labels = ($found | ForEach-Object { $_['label'] }) -join ', '
Write-Output "synced $($found.Count) keys into ${out}: $labels"
