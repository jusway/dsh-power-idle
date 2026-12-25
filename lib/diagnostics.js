/**
 * Where the plugin keeps its diagnostics.
 *
 * `DSH_PROFILE_DIR` is set by a profile-launched Host; tests point it at a
 * throwaway directory. Without it, use the conventional user-level DSH home.
 */

import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function resolveDataDir(env = process.env, home = homedir()) {
  const base = env.DSH_PROFILE_DIR
    ? join(env.DSH_PROFILE_DIR, 'plugin-data')
    : join(home, '.dsh', 'plugin-data')
  return join(base, 'dsh-power-idle')
}

/**
 * Best-effort writers. A read-only profile must never break the power path,
 * and a failed diagnostic write is therefore swallowed.
 */
export function createDiagnostics(dataDir) {
  try {
    mkdirSync(dataDir, { recursive: true })
  } catch {
    // Keep the plugin working without on-disk diagnostics.
  }

  return {
    dataDir,

    log(level, message, detail) {
      const record = { time: new Date().toISOString(), level, message }
      if (detail && typeof detail === 'object') record.detail = detail
      try {
        appendFileSync(join(dataDir, 'events.ndjson'), JSON.stringify(record) + '\n')
      } catch {
        // Diagnostics are best-effort; never let them break the power path.
      }
    },

    writeStatus(snapshot) {
      try {
        writeFileSync(join(dataDir, 'status.json'), JSON.stringify(snapshot, null, 2) + '\n')
      } catch {
        // See log().
      }
    },
  }
}
