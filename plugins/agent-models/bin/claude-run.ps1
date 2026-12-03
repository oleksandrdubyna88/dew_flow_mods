# claude-run.ps1 (agent-models 1.15.0): starts Claude Code, and when the agent-models `restart` button asks for it, starts it
# again resumed on the same session. The PowerShell twin of claude-run.sh, for Windows PowerShell 5.1 and PowerShell 7.
# Make `claude` a function of it once (the `restart` list does this for you): the profile holds
#   function claude { & '<plugin>\bin\claude-run.ps1' @args }
# `claude-run claude-as <label> [args]` runs the long-lived-key starter instead of plain `claude`.
# 1.15.3: `claude-run -Key <label> [args]` (also --key <label>, --key=<label>) starts on that key as the login; a marker's `login`
# restarts on that key (its token from the marker's keysFile), and its `goOn` passes AGENT_MODELS_GO_ON=1 to that start only.
# The token is only in the environment the child inherits (never an argument, never printed); AGENT_MODELS_SHARED_DIR replaces
# the shared keys folder (for tests only).
#
# It passes AGENT_MODELS_RUN (a random id for this launch) and AGENT_MODELS_RUN_PID (its own pid) to the child, and on a
# resumed launch AGENT_MODELS_RESUMED (the session id it resumes), and on any restart AGENT_MODELS_PREV_RUN (the run id of the
# launch before). The mod checks that it is this script's direct child. A press on `restart` writes
# %LOCALAPPDATA%\agent-models\restart\<run id>.json ({ sessionId, cwd, at, turns }) and ends the session; this script then
# resumes that session in that folder. No marker, a broken one, or one older than 2 minutes: it ends with Claude's code.
#
# There is no param() block on purpose: -p, -r and the other Claude flags stay in $args. The script runs in the person's own
# shell, so the four variables get back the value they had before (or are removed again) and the folder is restored in `finally`.
# Known limit of Windows PowerShell 5.1 (not of this script): it drops an empty argument and does not escape an inner double quote.
# AGENT_MODELS_RESTART_DIR replaces the marker folder (for tests only).

$selfPath = $MyInvocation.MyCommand.Path
$launch = (Get-Location).ProviderPath # relative path arguments are read against this folder, also after a restart moved away

function Write-Err([string]$text) { [Console]::Error.WriteLine($text) }

function Same-Path([string]$a, [string]$b) {
  try {
    return ([IO.Path]::GetFullPath($a) -ieq [IO.Path]::GetFullPath($b))
  } catch {
    return $false
  }
}

$markerDir = $env:AGENT_MODELS_RESTART_DIR
if ([string]::IsNullOrEmpty($markerDir)) { $markerDir = Join-Path (Join-Path $env:LOCALAPPDATA 'agent-models') 'restart' }
try {
  New-Item -ItemType Directory -Force -Path $markerDir -ErrorAction Stop | Out-Null
} catch {
  Write-Err "claude-run: cannot create $markerDir"
  exit 2
}

# The real command: the first claude.exe (or claude-as exe or script) on PATH, never a function or an alias of this shell.
$name = 'claude'
$pre = @()
$rest = @($args)
$startKey = '' # 1.15.3: -Key <label>: start on that key as the login
if ($rest.Count -ge 1 -and ([string]$rest[0] -ceq '--key' -or [string]$rest[0] -ieq '-key')) {
  if ($rest.Count -lt 2) { Write-Err 'claude-run: --key needs a label'; exit 2 }
  $startKey = [string]$rest[1]
  if ($startKey -eq '') { Write-Err 'claude-run: --key needs a label'; exit 2 }
  $rest = if ($rest.Count -gt 2) { @($rest[2..($rest.Count - 1)]) } else { @() }
} elseif ($rest.Count -ge 1 -and ([string]$rest[0]).StartsWith('--key=')) {
  $startKey = ([string]$rest[0]).Substring(6)
  $rest = if ($rest.Count -gt 1) { @($rest[1..($rest.Count - 1)]) } else { @() }
  if ($startKey -eq '') { Write-Err 'claude-run: --key needs a label'; exit 2 }
}
if ($rest.Count -ge 1 -and [string]$rest[0] -ceq 'claude-as') {
  if ($rest.Count -lt 2) { Write-Err 'claude-run: claude-as needs a label'; exit 2 }
  $name = 'claude-as'
  $pre = @([string]$rest[1])
  $rest = if ($rest.Count -gt 2) { @($rest[2..($rest.Count - 1)]) } else { @() }
}

$real = $null
if ($name -eq 'claude') {
  $hit = Get-Command 'claude.exe' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($hit) {
    $real = $hit.Source
  } else {
    $other = Get-Command 'claude' -CommandType Application, ExternalScript -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $other) { Write-Err 'claude-run: claude.exe is not on PATH'; exit 127 }
    if (Same-Path $other.Source $selfPath) {
      Write-Err "claude-run: 'claude' on PATH is this script itself; put the real claude.exe first on PATH"
      exit 2
    }
    Write-Err "claude-run: 'claude' on PATH is $($other.Source), not claude.exe. A .cmd or .ps1 puts another shell between claude-run and Claude, and the restart check then fails. Put the native claude.exe first on PATH."
    exit 2
  }
} else {
  $hit = Get-Command 'claude-as' -CommandType Application, ExternalScript -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $hit) { Write-Err 'claude-run: claude-as is not on PATH'; exit 127 }
  if (Same-Path $hit.Source $selfPath) {
    Write-Err "claude-run: 'claude-as' on PATH is this script itself; put the real claude-as first on PATH"
    exit 2
  }
  if ($hit.Source -match '\.(cmd|bat)$') {
    Write-Err "claude-run: 'claude-as' on PATH is $($hit.Source). A .cmd puts another shell between claude-run and Claude, and the restart check then fails. Use a claude-as.exe or claude-as.ps1."
    exit 2
  }
  $real = $hit.Source
}
if (Same-Path $real $selfPath) {
  Write-Err "claude-run: '$name' on PATH is this script itself; put the real claude first on PATH"
  exit 2
}

# 1.15.3: the token of a key: the first object at any depth whose label is the key's and whose token is a string.
function Find-Token($node, [string]$label) {
  if ($null -eq $node) { return $null }
  if ($node -is [System.Array]) {
    foreach ($x in $node) { $t = Find-Token $x $label; if ($null -ne $t) { return $t } }
    return $null
  }
  if ($node -is [System.Management.Automation.PSCustomObject]) {
    # exact names, as jq and the mod; a plain loop, never a cmdlet (Module Logging records a cmdlet's parameters)
    $l = $null
    $k = $null
    foreach ($p in $node.PSObject.Properties) {
      if ($null -eq $l -and $p.Name -ceq 'label') { $l = $p }
      if ($null -eq $k -and $p.Name -ceq 'token') { $k = $p }
    }
    if ($null -ne $l -and $null -ne $k -and $l.Value -is [string] -and $l.Value -ceq $label -and $k.Value -is [string]) { return $k.Value }
    foreach ($p in $node.PSObject.Properties) { $t = Find-Token $p.Value $label; if ($null -ne $t) { return $t } }
  }
  return $null
}

# The token of `label` in `file`; '' when the file is missing, unreadable or broken, or holds no such key. Never printed.
function Key-Token([string]$label, [string]$file) {
  try {
    if ([string]::IsNullOrEmpty($file) -or -not (Test-Path -LiteralPath $file -PathType Leaf)) { return '' }
    Import-Module Microsoft.PowerShell.Utility -ErrorAction SilentlyContinue # Windows PowerShell 5.1 loads the JSON type with it
    $err = $null
    # a method call, not ConvertFrom-Json: Module Logging would record the whole file (every token) as the cmdlet's input
    $j = [Microsoft.PowerShell.Commands.JsonObject]::ConvertFromJson([IO.File]::ReadAllText($file, (New-Object Text.UTF8Encoding($false))), [ref]$err)
    if ($null -ne $err) { return '' }
    $t = Find-Token $j $label
    if ($t -is [string]) { return $t }
  } catch {
    return ''
  }
  return ''
}

function Can-Read([string]$file) {
  try {
    [IO.File]::OpenRead($file).Dispose()
    return $true
  } catch {
    return $false
  }
}

$labelRx = '^[A-Za-z0-9][A-Za-z0-9._@+-]{0,63}\z' # as the mod's labels (1 to 64 characters; 1.16.1: @ and + for an email)
$loginKey = '' # the key this start is logged in with ('' : the normal login)
$loginToken = ''
$goOn = ''
if ($startKey -ne '') {
  if ($name -eq 'claude-as') {
    Write-Err 'claude-run: started as claude-as: --key is not used'
  } elseif (-not ($startKey -cmatch $labelRx)) {
    Write-Err "claude-run: --key: '$startKey' is not a key label"
    exit 2
  } else {
    $sharedDir = $env:AGENT_MODELS_SHARED_DIR
    if ([string]::IsNullOrEmpty($sharedDir)) {
      $pd = $env:ProgramData
      if ([string]::IsNullOrEmpty($pd)) { $pd = 'C:\ProgramData' }
      $sharedDir = Join-Path $pd 'claude-keys'
    }
    $startFile = Join-Path $sharedDir 'keys.json'
    if (-not (Can-Read $startFile)) { $startFile = Join-Path (Join-Path (Join-Path $env:USERPROFILE '.config') 'claude-tokens') 'keys.json' }
    $loginToken = Key-Token $startKey $startFile
    if ($loginToken -eq '') { Write-Err "claude-run: --key: no token for key '$startKey' in '$startFile'"; exit 2 }
    $loginKey = $startKey
    Write-Err "claude-run: starting on key $startKey"
  }
}

# A path value that is relative gets the launch folder in front; a JSON value ({...}) or an absolute path stays.
function Full-Path([string]$v) {
  if ($v -eq '' -or $v.StartsWith('{')) { return $v }
  try {
    if ([IO.Path]::IsPathRooted($v)) { return $v }
    return (Join-Path $launch $v)
  } catch {
    return $v # characters a path cannot hold (Windows PowerShell 5.1 throws): not a path, keep it as it is
  }
}

# The arguments kept for a restart: the allow-list, with their values. A prompt, -p, -c, -r, --session-id, --fork-session and
# anything else are dropped; an argument it does not know drops them all (a resume with no extra arguments is the safe one).
function Get-SafeArgs([object[]]$in) {
  $out = New-Object 'System.Collections.Generic.List[string]'
  $n = $in.Count
  $i = 0
  while ($i -lt $n) {
    $a = [string]$in[$i]
    $i++
    if ($a -ceq '--model' -or $a -ceq '--permission-mode') {
      if ($i -ge $n) { break } # a flag with no value: keep what came before
      $out.Add($a); $out.Add([string]$in[$i]); $i++
    } elseif ($a -ceq '--add-dir' -or $a -ceq '--plugin-dir' -or $a -ceq '--settings' -or $a -ceq '--mcp-config') {
      if ($i -ge $n) { break }
      $out.Add($a); $out.Add((Full-Path ([string]$in[$i]))); $i++
    } elseif ($a -clike '--model=*' -or $a -clike '--permission-mode=*') {
      $out.Add($a)
    } elseif ($a -clike '--add-dir=*' -or $a -clike '--plugin-dir=*' -or $a -clike '--settings=*' -or $a -clike '--mcp-config=*') {
      $eq = $a.IndexOf('=')
      $out.Add($a.Substring(0, $eq + 1) + (Full-Path $a.Substring($eq + 1)))
    } elseif ($a -ceq '--dangerously-skip-permissions' -or $a -ceq '--verbose' -or $a -ceq '--debug') {
      $out.Add($a)
    } elseif ($a -ceq '-p' -or $a -ceq '--print' -or $a -ceq '-c' -or $a -ceq '--continue' -or $a -ceq '--fork-session') {
      # dropped
    } elseif ($a -clike '--resume=*' -or $a -clike '--session-id=*') {
      # dropped
    } elseif ($a -ceq '-r' -or $a -ceq '--resume' -or $a -ceq '--session-id') {
      if ($i -lt $n -and -not ([string]$in[$i]).StartsWith('-')) { $i++ }
    } elseif ($a.StartsWith('-')) {
      return @() # unknown: keep none
    } else {
      # a prompt
    }
  }
  return $out.ToArray()
}

function Now-Ms {
  return [double](([DateTime]::UtcNow - (New-Object DateTime 1970, 1, 1, 0, 0, 0, ([DateTimeKind]::Utc))).TotalMilliseconds)
}

$vars = 'AGENT_MODELS_RUN', 'AGENT_MODELS_RUN_PID', 'AGENT_MODELS_RESUMED', 'AGENT_MODELS_PREV_RUN', 'AGENT_MODELS_LOGIN_KEY', 'AGENT_MODELS_GO_ON', 'CLAUDE_CODE_OAUTH_TOKEN'
$saved = @{} # the value each one had in the calling shell; $null: it was not set
foreach ($v in $vars) { $saved[$v] = [Environment]::GetEnvironmentVariable($v) }
function Set-Var([string]$k, [string]$v) {
  # 1.15.3: a method call, not Set-Item: Module Logging would record the value (a token) as the cmdlet's parameter
  # a real null removes it: PowerShell turns $null into "" for a .NET string, and PowerShell 7 then keeps an empty variable
  if ([string]::IsNullOrEmpty($v)) { [Environment]::SetEnvironmentVariable($k, [NullString]::Value) } else { [Environment]::SetEnvironmentVariable($k, $v) }
}

$cur = @($rest)
$resumeId = '' # never one from the calling shell
$prevRun = '' # the run id restarted after (the mod's loop guard)
$resumed = $false
$sid = ''
$pushed = $false
$code = 0
try {
  while ($true) {
    $bytes = New-Object byte[] 8
    $rng = New-Object System.Security.Cryptography.RNGCryptoServiceProvider
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $run = ($bytes | ForEach-Object { $_.ToString('x2') }) -join ''
    $started = [Diagnostics.Stopwatch]::StartNew()
    Set-Var 'AGENT_MODELS_RUN' $run
    Set-Var 'AGENT_MODELS_RUN_PID' ([string]$PID)
    Set-Var 'AGENT_MODELS_RESUMED' $resumeId
    Set-Var 'AGENT_MODELS_PREV_RUN' $prevRun
    if ($loginToken -ne '') {
      # 1.15.3: the token only in the environment the child inherits (restored in finally)
      Set-Var 'CLAUDE_CODE_OAUTH_TOKEN' $loginToken
      Set-Var 'AGENT_MODELS_LOGIN_KEY' $loginKey
      Set-Var 'AGENT_MODELS_GO_ON' $goOn
    } else {
      Set-Var 'CLAUDE_CODE_OAUTH_TOKEN' ([string]$saved['CLAUDE_CODE_OAUTH_TOKEN']) # the shell's own, as before
      Set-Var 'AGENT_MODELS_LOGIN_KEY' ''
      Set-Var 'AGENT_MODELS_GO_ON' ''
    }
    $global:LASTEXITCODE = 0
    & $real @pre @cur
    $code = $global:LASTEXITCODE
    if ($null -eq $code) { $code = 0 }
    $marker = Join-Path $markerDir "$run.json"
    if ($resumed -and $code -ne 0 -and $started.Elapsed.TotalSeconds -lt 5) {
      $sidShown = if ($sid) { $sid } else { '?' }
      Write-Err "claude-run: the resume of session $sidShown failed (code $code); start it by hand: claude --resume $sid"
      exit $code
    }
    $text = ''
    if ((Test-Path -LiteralPath $marker -PathType Leaf) -and ((Get-Item -LiteralPath $marker).Length -gt 0)) {
      try { $text = [IO.File]::ReadAllText($marker, (New-Object Text.UTF8Encoding($false))) } catch { $text = '' }
    }
    Remove-Item -LiteralPath $marker -Force -ErrorAction SilentlyContinue
    if ($text -eq '') { exit $code }
    $m = $null
    try { $m = $text | ConvertFrom-Json } catch { $m = $null }
    if ($null -eq $m) { exit $code }
    $sid = ''
    $mcwd = ''
    $at = $null
    $turns = 1
    if ($m.sessionId -is [string] -and $m.sessionId -match '^[A-Za-z0-9-]+\z') { $sid = $m.sessionId }
    if ($m.cwd -is [string]) { $mcwd = $m.cwd }
    if ($null -ne $m.at) { try { $at = [double]$m.at } catch { $at = $null } }
    if ($null -ne $m.turns) { try { $turns = [double]$m.turns } catch { $turns = 1 } }
    if ($sid -eq '' -or $null -eq $at -or ((Now-Ms) - $at) -gt 120000) { exit $code }
    if ($mcwd -ne '') {
      try {
        if ($pushed) { Set-Location -LiteralPath $mcwd -ErrorAction Stop } else { Push-Location -LiteralPath $mcwd -ErrorAction Stop; $pushed = $true }
      } catch {
        Write-Err "claude-run: cannot go to the session folder '$mcwd'; start it by hand there: claude --resume $sid"
        exit $code
      }
    }
    $kept = @(Get-SafeArgs $cur)
    if ($turns -eq 0) {
      $cur = $kept
      $resumeId = ''
    } else {
      $cur = @('--resume', $sid) + $kept
      $resumeId = $sid # the mod tells "session ... restored"
    }
    $resumed = $true
    $prevRun = $run
    Write-Err "claude-run: restarting session $sid"
    # 1.15.3: the marker's key login; a restart without one starts on the normal login again
    $wantLogin = ''
    $keysFile = ''
    if ($m.login -is [string] -and $m.login -cmatch $labelRx) { $wantLogin = $m.login }
    if ($m.keysFile -is [string]) { $keysFile = $m.keysFile }
    $goOn = if ($m.goOn -eq $true) { '1' } else { '' }
    $loginKey = ''
    $loginToken = ''
    if ($wantLogin -ne '' -and $name -eq 'claude-as') {
      Write-Err 'claude-run: started as claude-as: its own key stays the login (no key login over it)'
    } elseif ($wantLogin -ne '') {
      $loginToken = Key-Token $wantLogin $keysFile
      if ($loginToken -ne '') {
        $loginKey = $wantLogin
        Write-Err "claude-run: restarting on key $wantLogin"
      } else {
        Write-Err "claude-run: no token for key '$wantLogin' in '$keysFile': resuming on the normal login (no continue prompt is sent)"
      }
    }
    if ($loginToken -eq '') { $goOn = '' }
  }
} finally {
  foreach ($v in $vars) { Set-Var $v ([string]$saved[$v]) } # the earlier value back, or the variable removed again
  if ($pushed) { Pop-Location }
}
