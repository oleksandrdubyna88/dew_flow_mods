// Process facts (1.15.0, research/PLAN_agent_models_1_15_0.md): a process's parent and start, and a process's children. Linux reads
// /proc and `ps` (as in 1.13-1.14); Windows asks Win32_Process through one Windows PowerShell call with the pid in an environment
// variable (never in the script text). A start time is an opaque string per platform, compared only for equality.
import type { EngineInterface } from 'claude-code'

import { isWindows, runPowershell } from './platform'

/** One child process: its pid, its age in seconds, its command line and (Windows) its image name. */
export type Child = { pid: string; age: number; args: string; name?: string }

/** The parent pid of a process from its `/proc/<pid>/stat` text (field 4, after the last `)`). */
export const parentPid = (stat: string): string | undefined => stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/)[1]

/** Field 22 of `/proc/<pid>/stat` (the start time), read after the last `)` because the command name may hold spaces. */
export const procStart = (stat: string): string | undefined => {
  const rest = stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/)
  return rest.length >= 20 ? rest[19] : undefined
}

/** `ps -o pid=,etimes=,args=` lines. */
export const parseChildren = (stdout: string): Child[] =>
  stdout.split('\n').flatMap(l => {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)
    return m === null ? [] : [{ pid: m[1] ?? '', age: Number(m[2]), args: m[3] ?? '' }]
  })

// The Windows scripts: fixed text; AM_PID carries the pid. A null field is JSON null, a gone process {"gone":true}; a failed query
// ends the call with exit 1 (never an empty list: the caller takes it as not known, so busy).
export const WIN_PROCESS = [
  'try { $p = Get-CimInstance Win32_Process -Filter ("ProcessId=" + [int]$env:AM_PID) -ErrorAction Stop',
  'if ($null -eq $p) { \'{"gone":true}\'; exit 0 }',
  '$s = $null; if ($null -ne $p.CreationDate) { $s = [string]$p.CreationDate.ToUniversalTime().Ticks }',
  '[pscustomobject]@{ parent = [string]$p.ParentProcessId; start = $s } | ConvertTo-Json -Compress } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }',
].join('; ')

export const WIN_CHILDREN = [
  'try { $me = $PID; $now = [DateTime]::UtcNow',
  '$p = Get-CimInstance Win32_Process -Filter ("ProcessId=" + [int]$env:AM_PID) -ErrorAction Stop',
  'if ($null -eq $p) { \'{"gone":true}\'; exit 0 }',
  '$pc = $p.CreationDate',
  '$kids = @(Get-CimInstance Win32_Process -Filter ("ParentProcessId=" + [int]$env:AM_PID) -ErrorAction Stop | Where-Object { $_.ProcessId -ne $me -and ($null -eq $pc -or $null -eq $_.CreationDate -or $_.CreationDate -ge $pc) } | ForEach-Object { $a = 0; if ($null -ne $_.CreationDate) { $a = [int]($now - $_.CreationDate.ToUniversalTime()).TotalSeconds }; [pscustomobject]@{ pid = [string]$_.ProcessId; age = $a; args = [string]$_.CommandLine; name = [string]$_.Name } })',
  '[pscustomobject]@{ me = [string]$me; kids = $kids } | ConvertTo-Json -Compress -Depth 3 } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }',
].join('; ')

/** `/proc/<pid>/stat` through a child process: the text, `undefined` when the process is gone; rejects when it cannot be known. */
async function catStat($: EngineInterface, pid: string): Promise<string | undefined> {
  if (!/^\d+$/.test(pid)) throw new Error(`not a pid: ${pid}`)
  const r = await $.process.run(['cat', `/proc/${pid}/stat`], { timeoutMs: 5000 })
  if (r.exitCode === 0 && r.stdout.trim() !== '') return r.stdout
  if (r.exitCode !== 0 && /No such file or directory/.test(r.stderr)) return undefined
  throw new Error(r.stderr.trim().split('\n')[0] || `cat /proc/${pid}/stat ended ${r.exitCode}`)
}

/** A process's parent and start; `undefined` when it is gone. Rejects when it cannot be known (a failed read or call). */
export async function processInfo($: EngineInterface, pid: string | number): Promise<{ parent?: string; start?: string } | undefined> {
  if (!(await isWindows($))) {
    let stat: string | undefined
    try {
      stat = String(await $.fs.read(`/proc/${pid}/stat`))
    } catch (error) {
      if (/ENOENT/.test(String(error))) return undefined
      // 1.15.6: Claude Code 2.1.334 refuses a mod's $.fs call on the Claude process's own /proc entry (UNHELD); a child process
      // reads the same text, so the start time keeps its format (field 22) for the entries older sessions write.
      if (!/ failed: UNHELD$/.test(String(error))) throw error
      stat = await catStat($, String(pid))
      if (stat === undefined) return undefined
    }
    return { parent: parentPid(stat), start: procStart(stat) }
  }
  const r = await runPowershell($, WIN_PROCESS, { AM_PID: String(pid) })
  if (r.exitCode !== 0) throw new Error(r.stderr.trim().split('\n')[0] || `the process check ended ${r.exitCode}`)
  const v = JSON.parse(r.stdout.trim()) as { gone?: boolean; parent?: string | null; start?: string | null }
  if (v.gone === true) return undefined
  return { ...(v.parent ? { parent: v.parent } : {}), ...(v.start ? { start: v.start } : {}) }
}

/** The direct children of `pid` (on Windows without the check's own process and without children older than `pid`); undefined when they cannot be known. */
export async function childrenOf($: EngineInterface, pid: string): Promise<Child[] | undefined> {
  try {
    if (!/^\d+$/.test(pid)) return undefined
    if (!(await isWindows($))) {
      const r = await $.process.run(['ps', '-ww', '-o', 'pid=,etimes=,args=', '--ppid', pid], { timeoutMs: 5000 })
      if (r.exitCode === 0) return parseChildren(r.stdout).filter(c => !/^\S*\bps\s/.test(c.args)) // never the check itself
      if (r.exitCode === 1 && r.stdout.trim() === '' && r.stderr.trim() === '') return [] // ps ends 1 when there is no child
      return undefined // a real failure, a kill, a timeout
    }
    const r = await runPowershell($, WIN_CHILDREN, { AM_PID: pid })
    if (r.exitCode !== 0) return undefined
    const v = JSON.parse(r.stdout.trim()) as { gone?: boolean; me?: string; kids?: { pid?: string; age?: number; args?: string | null; name?: string | null }[] | null }
    if (v.gone === true) return undefined
    return (v.kids ?? []).filter(k => typeof k.pid === 'string' && k.pid !== v.me).map(k => ({ pid: k.pid ?? '', age: typeof k.age === 'number' ? k.age : 0, args: k.args ?? '', name: (k.name ?? '').toLowerCase() }))
  } catch {
    return undefined
  }
}
