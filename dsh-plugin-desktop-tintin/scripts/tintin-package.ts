/**
 * The TinTin packaging entry: the channel's own steps, then Beta's packaging entry unchanged.
 *
 *   node scripts/tintin-package.ts <dir|win|win-portable|…> [--lite]
 *
 * - Version. A TinTin release is the manifest version plus a build stamp — the one the Release
 *   Builder sends as DSH_VERSION_STAMP, else the build time; `off` packages the manifest version.
 *   It travels in DSH_TINTIN_BUILD_VERSION, which scripts/package.ts, the payload and every
 *   verifier already read, so the sealed payload, the packaged package.json and the artifact name
 *   agree.
 * - Lite (`--lite`, or DSH_PACKAGE_LITE=1). The large optional parts leave the staging copy before
 *   the package is built (2026-11-16 用户裁决：最小包装后联网补齐)； download-binaries.ps1 brings
 *   them back after install. Staging is an input, not a product: fetch again before a full build.
 * - The previous dist/win-unpacked is removed before a build writes it again (2026-11-18 EBUSY 事故).
 * - One retry when a build dies on a transient file lock (2026-11-19 12:55 轮实证：杀软对刚落地的
 *   extraResources 文件即时扫描会短暂持锁，electron-builder 的 copyfile 无重试).
 * - SHA-256 sidecar. `win` is the NSIS installer; whatever entry reached it, the installer it leaves
 *   gets its checksum file (2026-11-14 用户裁决：不管走哪个入口，只要产出安装包就有检验文件).
 */
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = fileURLToPath(new URL('..', import.meta.url))

const pad = (value: number): string => String(value).padStart(2, '0')

/**
 * The version the package carries, or undefined for the manifest version.
 * @param environment - `DSH_VERSION_STAMP` names the stamp; `off` switches it off.
 * @param manifestVersion - The channel package's own version.
 * @param now - Build time, the default stamp.
 */
export function tinTinBuildVersion(environment: NodeJS.ProcessEnv, manifestVersion: string, now = new Date()): string | undefined {
  const stamp = environment.DSH_VERSION_STAMP
  if (stamp === 'off') return undefined
  const resolved = stamp ?? `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}.${pad(now.getHours())}${pad(now.getMinutes())}`
  return `${manifestVersion}-${resolved}`
}

/** The staging files and directories a lite package leaves out, below tintin-resources/. */
export const LITE_STAGING = Object.freeze({
  files: ['bin/ffmpeg.exe', 'bin/ffprobe.exe', 'bin/yt-dlp.exe'],
  directories: ['openfilm'],
})

/**
 * Remove the large optional parts from the staging copy. The lite marker itself is written into the
 * product by scripts/tintin-after-pack.ts.
 * @param root - The channel package directory.
 * @returns What was removed, for the build log.
 */
export function applyLiteStaging(root: string = packageRoot): string[] {
  const staging = join(root, 'tintin-resources')
  const removed: string[] = []
  for (const relative of LITE_STAGING.files) {
    const file = join(staging, relative)
    if (existsSync(file)) { rmSync(file, { force: true }); removed.push(relative) }
  }
  for (const relative of LITE_STAGING.directories) {
    const directory = join(staging, relative)
    if (existsSync(directory)) { rmSync(directory, { recursive: true, force: true }); removed.push(relative) }
  }
  return removed
}

/**
 * Stop the self-heal PowerShell processes that hold the previous product (2026-11-18 EBUSY 事故).
 * The lite post-install download runs download-binaries.ps1 from this package's dist\win-unpacked\resources\
 * as a detached PowerShell for minutes, and the file stays locked meanwhile; electron-builder fails
 * with EBUSY when it overwrites that name in place. Only powershell/pwsh whose command line names
 * this package, win-unpacked and download-binaries.ps1 are stopped.
 * @param options - `run` and `packagePath` are injected by the tests.
 * @returns The process ids that were stopped; none on other platforms or when the query fails.
 */
export function sweepUnpackedSelfHealHolders(options: {
  /** The process runner; a test answers with a prepared stdout. */
  run?: (command: string, args: readonly string[], options: { encoding: 'utf8' }) => { stdout?: string }
  packagePath?: string
} = {}): number[] {
  if (process.platform !== 'win32') return []
  const run = options.run ?? spawnSync
  const root = options.packagePath ?? packageRoot
  const script = [
    "$root = '" + root.replace(/'/g, "''") + "'",
    '$hits = Get-CimInstance Win32_Process -Filter "Name=\'powershell.exe\' OR Name=\'pwsh.exe\'" |',
    "  Where-Object { $_.CommandLine -and $_.CommandLine -like '*download-binaries.ps1*' -and $_.CommandLine -like '*win-unpacked*' -and $_.CommandLine -like ('*' + $root + '*') }",
    'foreach ($p in $hits) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }',
    '($hits | ForEach-Object { $_.ProcessId }) -join \',\'',
  ].join('\n')
  try {
    const result = run('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8' })
    const out = String(result.stdout ?? '').trim()
    // Number('') === 0: an empty answer is no process, and only numeric segments count.
    return out === '' ? [] : out.split(',').map(value => value.trim()).filter(value => /^\d+$/u.test(value)).map(Number)
  } catch {
    // A failed query does not stop the build; a real holder surfaces when the tree is removed next.
    return []
  }
}

const blockFor = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) }

/**
 * Remove the previous unpacked product before the build writes it again (2026-11-18 用户裁决：
 * 覆写失败类一律先清场). Each attempt is preceded by one sweep of the holders above; when every
 * attempt fails the error names the likely holders, before the build spends its minutes.
 * @param options - Paths, attempt count, wait, the sweep and the removal itself are injected by the tests.
 * @returns Whether a directory was removed.
 */
export function removeStaleUnpackedOutput(options: {
  unpackedPath?: string; attempts?: number; waitMs?: number
  sweep?: (options?: { packagePath?: string }) => number[]; sleep?: (ms: number) => void; remove?: (target: string) => void
} = {}): boolean {
  const target = options.unpackedPath ?? join(packageRoot, 'dist', 'win-unpacked')
  if (!existsSync(target)) return false
  const attempts = options.attempts ?? 5
  const waitMs = options.waitMs ?? 1500
  const sweep = options.sweep ?? sweepUnpackedSelfHealHolders
  const sleep = options.sleep ?? blockFor
  const remove = options.remove ?? ((path: string) => rmSync(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }))
  let lastError: { code?: string; message?: string } | undefined
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const killed = sweep()
    if (killed.length > 0) process.stdout.write(`[dir-preclean] 已收掉占用旧产物的自愈进程: PID ${killed.join(', ')}\n`)
    try {
      remove(target)
      process.stdout.write(`[dir-preclean] 已清理旧产物: ${target}\n`)
      return true
    } catch (error) {
      lastError = error as { code?: string; message?: string }
      if (attempt < attempts) sleep(waitMs)
    }
  }
  const code = lastError?.code ?? String(lastError?.message ?? '')
  throw new Error(
    `旧产物 ${target} 被占用,打包前无法清理(${code})。`
    + '可疑占用方:正在跑 download-binaries.ps1 的 PowerShell(lite 装后补齐自愈)、杀软实时扫描、或正从该目录运行的程序——关闭后重跑。',
  )
}

/** What one run of the packaging entry ended with; `output` is everything it printed. */
export interface PackagingAttempt {
  readonly status: number | null
  readonly error?: Error
  readonly output: string
}

/** Errors of a file another process holds only for a moment; the build is repeated once when one of these is the cause. */
export const TRANSIENT_LOCK = /\b(?:EBUSY|EPERM)\b/u

function runEntry(mode: string, env: NodeJS.ProcessEnv): Promise<PackagingAttempt> {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [join(packageRoot, 'scripts', 'package.ts'), mode], { cwd: packageRoot, env, stdio: ['inherit', 'pipe', 'pipe'] })
    let output = ''
    const forward = (target: NodeJS.WriteStream) => (chunk: Buffer) => { output += chunk.toString('utf8'); target.write(chunk) }
    child.stdout.on('data', forward(process.stdout))
    child.stderr.on('data', forward(process.stderr))
    child.on('error', error => { resolve({ status: null, error, output }) })
    child.on('close', status => { resolve({ status, output }) })
  })
}

/**
 * Run Beta's packaging entry with the environment prepared above. A failure that names a transient
 * lock is repeated once, three seconds later, as the earlier packaging scripts did for `--dir` and
 * the NSIS build; any other failure, and a process that could not be spawned, is final.
 * @param mode - The entry's mode (`dir`, `win`, …), which validates it.
 * @param env - The environment the entry runs with.
 * @param options - `run` and `wait` are injected by the tests.
 * @returns The entry's exit status.
 */
export async function packageTinTin(mode: string, env: NodeJS.ProcessEnv, options: { run?: (mode: string, env: NodeJS.ProcessEnv) => Promise<PackagingAttempt>; wait?: (ms: number) => void } = {}): Promise<number> {
  const run = options.run ?? runEntry
  const wait = options.wait ?? blockFor
  const first = await run(mode, env)
  if (first.error !== undefined) throw first.error
  if (first.status === 0) return 0
  if (!TRANSIENT_LOCK.test(first.output)) return first.status ?? 1
  process.stderr.write('[tintin-package] 打包遇到瞬态文件锁(EBUSY/EPERM),3s 后重试一次\n')
  wait(3000)
  const retry = await run(mode, env)
  if (retry.error !== undefined) throw retry.error
  if (retry.status !== 0) throw new Error(`scripts/package.ts ${mode} exited with ${String(retry.status)} (重试后仍失败)`)
  return 0
}

/** The installer a Windows build leaves in dist/, named by `build.nsis.artifactName`. */
export const SETUP_NAME = /^TinTin-.+-x64-Setup\.exe$/u

/**
 * Write the SHA-256 file beside the installer a Windows build just produced (2026-11-14 用户裁决：
 * 不管走哪个入口，只要产出安装包就有检验文件). The content is sha256sum's — the digest, two spaces,
 * the file name, a newline — the same bytes publish-github-release.mjs writes, so a failed publish
 * leaves a file that can be uploaded by hand. Only an installer written since the build started
 * counts: a build that reports success without one is not a package.
 * @param distDir - The channel package's dist directory.
 * @param since - When the build started; an installer older than this belongs to an earlier build.
 * @returns The sidecar that was written.
 */
export async function writeSetupDigest(distDir: string, since: number): Promise<string> {
  const setups = readdirSync(distDir, { withFileTypes: true })
    .filter(entry => entry.isFile() && SETUP_NAME.test(entry.name))
    .map(entry => ({ name: entry.name, mtimeMs: statSync(join(distDir, entry.name)).mtimeMs }))
    .filter(setup => setup.mtimeMs >= since)
    .sort((left, right) => right.mtimeMs - left.mtimeMs)
  const setup = setups[0]?.name
  if (setup === undefined) throw new Error('NSIS 打包成功但 dist/ 下没有本次产出的 TinTin-*-x64-Setup.exe——产物异常，中止')
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(join(distDir, setup))) digest.update(chunk)
  const sidecar = join(distDir, `${setup}.sha256`)
  writeFileSync(sidecar, `${digest.digest('hex')}  ${setup}\n`, 'utf8')
  return sidecar
}

const invokedPath = process.argv[1]
if (invokedPath !== undefined && fileURLToPath(new URL(import.meta.url)) === invokedPath) {
  const [mode, ...flags] = process.argv.slice(2)
  if (mode === undefined) throw new Error('Usage: node scripts/tintin-package.ts <dir|win|win-portable|…> [--lite]')
  const env: NodeJS.ProcessEnv = { ...process.env }
  const version = (JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as { version: string }).version
  const buildVersion = tinTinBuildVersion(env, version)
  if (buildVersion !== undefined) {
    env.DSH_TINTIN_BUILD_VERSION = buildVersion
    console.log(`[tintin-package] version ${buildVersion}`)
  }
  if (flags.includes('--lite') || env.DSH_PACKAGE_LITE === '1') {
    env.DSH_PACKAGE_LITE = '1'
    const removed = applyLiteStaging()
    console.log(`[lite] staging 剔除: ${removed.join(', ') || '(已缺)'}（标记由 afterPack 写入产物 resources/）`)
  }
  // Only here, before the entry runs: the exported functions stay free of it, so a test that calls
  // them never deletes a real product.
  if (mode === 'dir' || mode === 'win') removeStaleUnpackedOutput()
  const startedAt = Date.now()
  process.exitCode = await packageTinTin(mode, env)
  if (process.exitCode === 0 && mode === 'win') {
    const sidecar = await writeSetupDigest(join(packageRoot, 'dist'), startedAt)
    console.log(`[tintin-package] 已生成 SHA-256 旁挂：dist/${basename(sidecar)}`)
  }
}
