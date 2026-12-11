/**
 * Run the TinTin channel's unit tests: its own specs and the upstream specs its overlays can change.
 *
 * The channel is Beta's derivation with declared overlays (scripts/tintin-channel.mjs), and Beta's own
 * suite already covers every file the channel takes from it unchanged. Each overlay module, each
 * channel-only module and each channel spec goes to `vitest related`, which runs the specs that are
 * channel-specific themselves or import such a module. The channel is verified against its overlays
 * first, so a file that drifted from the declaration fails here rather than half-way through a run.
 */
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tintinChannelModules, TINTIN_OVERLAYS, TINTIN_PACKAGE, TINTIN_TESTS, verifyTinTinChannel } from './tintin-channel.mjs'
import { vitestEntry } from './vitest-entry.mjs'

const MODULE_PATH = /^(?:src|scripts|tests)\/.+\.(?:[cm]?[jt]sx?)$/u

/**
 * Keep the files Vitest can place in its module graph.
 * @param {readonly string[]} files - Package-relative POSIX paths.
 * @returns {string[]} Source, script and test modules in input order.
 */
export function relatedTestTargets(files) {
  return files.filter(file => MODULE_PATH.test(file))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Throws with every violation when a file drifted from the declaration.
  verifyTinTinChannel()
  const targets = relatedTestTargets([...TINTIN_OVERLAYS, ...tintinChannelModules(), ...TINTIN_TESTS])
  if (targets.length === 0) throw new Error('test-tintin-channel: found no channel-specific module')
  process.stdout.write(`test-tintin-channel: running the specs related to ${String(targets.length)} channel-specific modules\n`)
  const channelRoot = resolve(import.meta.dirname, '..', TINTIN_PACKAGE)
  const result = spawnSync(process.execPath, [vitestEntry(channelRoot), 'related', '--run', ...process.argv.slice(2), ...targets], {
    cwd: channelRoot,
    stdio: 'inherit',
  })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
}
