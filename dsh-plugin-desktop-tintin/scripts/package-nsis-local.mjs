/**
 * NSIS installer entry, kept for the scripts that call it by name — the Release Builder, the root
 * package:tintin:dir:lite and scripts/release-tintin.mjs:
 *
 *   node scripts/package-nsis-local.mjs [--lite]
 *
 * Since upstream v2.0.24-next the installer flow is scripts/tintin-package.ts (`win`): the package
 * gate, the prepared runtime, the sealed payload, then Beta's unsigned NSIS build and the SHA-256
 * sidecar. This file forwards the flags and the exit status and adds nothing of its own.
 */
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const entry = fileURLToPath(new URL('./tintin-package.ts', import.meta.url))
const child = spawn(process.execPath, [entry, 'win', ...process.argv.slice(2)], { stdio: 'inherit' })
child.on('error', error => { console.error(error); process.exitCode = 1 })
child.on('close', status => { process.exitCode = status ?? 1 })
