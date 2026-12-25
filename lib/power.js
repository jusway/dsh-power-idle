/**
 * Windows power actions, hibernation availability, and the last-input probe.
 *
 * `execFile` is injected so the controller tests can prove that no real
 * shutdown/rundll32 process is ever started. Everything in this module only
 * reads or executes; the decision to act belongs to controller.js.
 */

import { execFile as nodeExecFile } from 'node:child_process'
import { join } from 'node:path'

/** Power actions and the Windows command that performs each one. */
export const POWER_COMMANDS = {
  hibernate: { file: 'shutdown.exe', args: ['/h'] },
  // With hibernation enabled Windows converts this sleep request to hibernate.
  sleep: { file: 'rundll32.exe', args: ['powrprof.dll,SetSuspendState', '0,1,0'] },
  shutdown: { file: 'shutdown.exe', args: ['/s', '/t', '0'] },
  lock: { file: 'rundll32.exe', args: ['user32.dll,LockWorkStation'] },
}

/** Reported by PowerShell as milliseconds since the last keyboard or mouse input. */
const LAST_INPUT_PROBE = [
  "Add-Type @'",
  'using System;',
  'using System.Runtime.InteropServices;',
  'public static class DshPowerIdleProbe',
  '{',
  '  [StructLayout(LayoutKind.Sequential)]',
  '  private struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }',
  '  [DllImport("user32.dll")]',
  '  private static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);',
  '  public static long IdleMilliseconds()',
  '  {',
  '    LASTINPUTINFO info = new LASTINPUTINFO();',
  '    info.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));',
  '    if (!GetLastInputInfo(ref info)) return -1;',
  '    return (long)((uint)Environment.TickCount - info.dwTime);',
  '  }',
  '}',
  "'@",
  '[DshPowerIdleProbe]::IdleMilliseconds()',
]

/**
 * `null` when the registry value cannot be read or parsed, so the caller can
 * treat it as "unknown" and let shutdown.exe decide.
 */
export function parseHibernateEnabled(output) {
  if (typeof output !== 'string') return null
  const match = /HibernateEnabled(?:Default)?\s+REG_DWORD\s+0x([0-9a-fA-F]+)/.exec(output)
  return match ? Number.parseInt(match[1], 16) !== 0 : null
}

export function createPowerTools({
  execFile = nodeExecFile,
  platform = process.platform,
  env = process.env,
} = {}) {
  let hibernationCache = null

  function commandFor(action) {
    return POWER_COMMANDS[action]
  }

  /** Run a command once and report its outcome to the controller. */
  function run(action, done) {
    const command = POWER_COMMANDS[action]
    if (!command) {
      done({ error: new Error('not a power action: ' + action), stderr: '' })
      return
    }
    execFile(command.file, command.args, { windowsHide: true, timeout: 20000 }, (error, _stdout, stderr) => {
      done({ error: error || null, stderr: String(stderr || '') })
    })
  }

  async function hibernationEnabled() {
    if (hibernationCache === true) return true
    const enabled = await new Promise((resolve) => {
      execFile(
        'reg.exe',
        ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Power'],
        { windowsHide: true, timeout: 10000 },
        (error, stdout) => {
          if (error) return resolve(null)
          resolve(parseHibernateEnabled(stdout))
        },
      )
    })
    if (enabled === false) return false
    // `null` means we could not tell: let shutdown.exe decide and cache that
    // decision for the rest of this plugin instance.
    hibernationCache = true
    return true
  }

  /** Resolve to `{ value, error }`; value is milliseconds or null when unknown. */
  async function userAwayMs() {
    if (platform !== 'win32') return { value: null, error: null }
    return await new Promise((resolve) => {
      execFile(
        powershellPath(env),
        ['-NoProfile', '-NonInteractive', '-Command', LAST_INPUT_PROBE.join('\n')],
        { windowsHide: true, timeout: 20000, maxBuffer: 64 * 1024 },
        (error, stdout) => {
          if (error) return resolve({ value: null, error })
          const value = Number.parseInt(String(stdout || '').trim(), 10)
          resolve({ value: Number.isFinite(value) ? value : null, error: null })
        },
      )
    })
  }

  return {
    platform,
    commandFor,
    run,
    hibernationEnabled,
    userAwayMs,
  }
}

function powershellPath(env) {
  const root = env.SystemRoot || env.windir || 'C:\\Windows'
  return join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}
