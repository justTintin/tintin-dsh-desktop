// tests/tintin-package.spec.ts — TinTin 打包入口的纯函数面(版本戳 / lite 剔除 / 旧产物预清理 / 瞬态锁重试 / SHA-256 旁挂)
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LITE_MARKER } from '../scripts/tintin-after-pack.ts'
import { applyLiteStaging, LITE_STAGING, packageTinTin, removeStaleUnpackedOutput, SETUP_NAME, sweepUnpackedSelfHealHolders, tinTinBuildVersion, writeSetupDigest } from '../scripts/tintin-package.ts'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); vi.restoreAllMocks() })
const temporary = (prefix: string) => { const root = mkdtempSync(join(tmpdir(), prefix)); roots.push(root); return root }
const fakeRun = (stdout = '') => () => ({ stdout })

describe('version stamp', () => {
  const now = new Date(2026, 11, 11, 22, 17)
  it('is the manifest version plus the stamp the Release Builder sends', () => {
    expect(tinTinBuildVersion({ DSH_VERSION_STAMP: '20261211-2217' }, '0.2.2-rc.5', now)).toBe('0.2.2-rc.5-20261211-2217')
    // No stamp sent: the build time, zero-padded.
    expect(tinTinBuildVersion({}, '0.2.2-rc.5', now)).toBe('0.2.2-rc.5-20261211.2217')
    expect(tinTinBuildVersion({ DSH_VERSION_STAMP: 'off' }, '0.2.2-rc.5', now)).toBeUndefined()
  })
})

describe('lite staging', () => {
  it('removes the media binaries and the OpenFilm runtime from the staging copy only', () => {
    const root = temporary('tintin-lite-')
    for (const relative of [...LITE_STAGING.files, 'mcp/server.exe', 'openfilm/bin/node.exe']) {
      mkdirSync(join(root, 'tintin-resources', relative, '..'), { recursive: true })
      writeFileSync(join(root, 'tintin-resources', relative), 'x')
    }
    const removed = applyLiteStaging(root)
    expect(removed).toEqual([...LITE_STAGING.files, 'openfilm'])
    // What a lite package keeps is untouched.
    expect(readFileSync(join(root, 'tintin-resources', 'mcp', 'server.exe'), 'utf8')).toBe('x')
    // An already-thin staging copy is not an error.
    expect(applyLiteStaging(root)).toEqual([])
  })
})

describe('sweepUnpackedSelfHealHolders', () => {
  it('parses self-heal holder pids from CIM output', () => {
    expect(sweepUnpackedSelfHealHolders({ run: fakeRun('123,456') })).toEqual([123, 456])
    expect(sweepUnpackedSelfHealHolders({ run: fakeRun('  ') })).toEqual([])
    expect(sweepUnpackedSelfHealHolders({ run: fakeRun('1,,x,7') })).toEqual([1, 7])
  })
  it('swallows CIM failures and returns no holders', () => {
    expect(sweepUnpackedSelfHealHolders({ run: () => { throw new Error('boom') } })).toEqual([])
  })
})

describe('removeStaleUnpackedOutput', () => {
  it('does nothing when no previous product exists', () => {
    expect(removeStaleUnpackedOutput({ unpackedPath: join(tmpdir(), 'tintin-not-here-xyz') })).toBe(false)
  })
  it('deletes the previous product once, sweeping the holders before each attempt', () => {
    const dir = temporary('tintin-preclean-')
    writeFileSync(join(dir, 'download-binaries.ps1'), '# stale\n')
    const sweep = vi.fn(() => [42])
    expect(removeStaleUnpackedOutput({ unpackedPath: dir, sweep })).toBe(true)
    expect(sweep).toHaveBeenCalledOnce()
    expect(removeStaleUnpackedOutput({ unpackedPath: dir })).toBe(false)
  })
  it('retries the removal and then fails with guidance while a holder keeps the tree locked', () => {
    const dir = temporary('tintin-locked-')
    writeFileSync(join(dir, 'download-binaries.ps1'), '# held\n')
    const sleep = vi.fn()
    const remove = vi.fn(() => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }) })
    expect(() => removeStaleUnpackedOutput({ unpackedPath: dir, attempts: 3, waitMs: 1, sweep: () => [], sleep, remove })).toThrow(/被占用,打包前无法清理\(EBUSY\)/)
    expect(remove).toHaveBeenCalledTimes(3)
    expect(sleep).toHaveBeenCalledTimes(2)
  })
  it('is wired at the CLI entry only, never inside the exported functions', () => {
    const source = readFileSync(new URL('../scripts/tintin-package.ts', import.meta.url), 'utf8')
    const entry = source.slice(source.indexOf('const invokedPath'))
    expect(entry).toMatch(/removeStaleUnpackedOutput\(\)\n\s+const startedAt = Date\.now\(\)\n\s+process\.exitCode = await packageTinTin/)
    const body = source.slice(0, source.indexOf('const invokedPath'))
    expect(body.match(/removeStaleUnpackedOutput\(/g)?.length).toBe(1)
  })
})

describe('packageTinTin', () => {
  it('returns the status of a build that ends without a transient lock', async () => {
    const run = vi.fn(async () => ({ status: 0, output: '' }))
    expect(await packageTinTin('dir', {}, { run })).toBe(0)
    expect(run).toHaveBeenCalledOnce()
    const failing = vi.fn(async () => ({ status: 7, output: 'Next payload audit failed' }))
    expect(await packageTinTin('dir', {}, { run: failing })).toBe(7)
    expect(failing).toHaveBeenCalledOnce()
  })
  it('repeats a build that died on a file lock, once, after three seconds', async () => {
    const run = vi.fn()
      .mockResolvedValueOnce({ status: 1, output: 'Error: EBUSY: resource busy or locked, copyfile resources\\download-binaries.ps1' })
      .mockResolvedValueOnce({ status: 0, output: '' })
    const wait = vi.fn()
    expect(await packageTinTin('dir', {}, { run, wait })).toBe(0)
    expect(wait).toHaveBeenCalledExactlyOnceWith(3000)
    expect(run).toHaveBeenCalledTimes(2)
  })
  it('surfaces a build that fails again after the retry', async () => {
    const run = vi.fn(async () => ({ status: 7, output: 'EPERM' }))
    const wait = vi.fn()
    await expect(packageTinTin('win', {}, { run, wait })).rejects.toThrow(/exited with 7 \(重试后仍失败\)/)
  })
  it('never retries a process that could not be spawned', async () => {
    const run = vi.fn(async () => ({ status: null, error: new Error('spawn node ENOENT'), output: '' }))
    const wait = vi.fn()
    await expect(packageTinTin('dir', {}, { run, wait })).rejects.toThrow(/ENOENT/u)
    expect(run).toHaveBeenCalledOnce()
    expect(wait).not.toHaveBeenCalled()
  })
})

describe('SHA-256 sidecar (2026-11-14 用户裁决：只要产出安装包就有检验文件)', () => {
  const SETUP = 'TinTin-0.2.2-rc.5-20261211.2055-x64-Setup.exe'
  it('is written beside the installer this build produced, in sha256sum format', async () => {
    const dist = temporary('tintin-dist-')
    writeFileSync(join(dist, SETUP), 'installer bytes')
    // Neighbours that are not the installer never count.
    writeFileSync(join(dist, `${SETUP}.sha256`), 'stale\n')
    writeFileSync(join(dist, 'TinTin-0.2.2-rc.5-20261211.2055-x64-Portable.exe'), 'portable')
    writeFileSync(join(dist, 'latest.yml'), 'releaseDate: today\n')
    const since = Date.now() - 60_000
    const sidecar = await writeSetupDigest(dist, since)
    expect(sidecar).toBe(join(dist, `${SETUP}.sha256`))
    expect(readFileSync(sidecar, 'utf8')).toBe(`${createHash('sha256').update('installer bytes').digest('hex')}  ${SETUP}\n`)
    // The newest installer of this build wins when an earlier one was rebuilt under another stamp.
    const rebuilt = 'TinTin-0.2.2-rc.5-20261211.2102-x64-Setup.exe'
    const earlier = new Date(Date.now() - 30_000)
    utimesSync(join(dist, SETUP), earlier, earlier)
    writeFileSync(join(dist, rebuilt), 'rebuilt bytes')
    expect(await writeSetupDigest(dist, since)).toBe(join(dist, `${rebuilt}.sha256`))
  })
  it('does not pass an earlier build\'s installer off as this build\'s', async () => {
    const dist = temporary('tintin-dist-')
    const setup = join(dist, SETUP)
    writeFileSync(setup, 'old installer')
    const earlier = new Date(Date.now() - 3_600_000)
    utimesSync(setup, earlier, earlier)
    await expect(writeSetupDigest(dist, Date.now())).rejects.toThrow(/产物异常/u)
  })
  it('recognizes the installer name and no other artifact', () => {
    expect(SETUP_NAME.test(SETUP)).toBe(true)
    expect(SETUP_NAME.test('TinTin-0.2.2-rc.5-x64-Setup.exe')).toBe(true)
    for (const name of ['TinTin-0.2.2-rc.5-x64-Setup-lite.exe', 'TinTin-0.2.2-rc.5-x64-Portable.exe', 'TinTin-0.2.2-rc.5-x64-Setup.exe.sha256', 'DSH-Desktop-Beta-0.2.2-rc.5-x64-Setup.exe']) {
      expect(SETUP_NAME.test(name)).toBe(false)
    }
  })
  it('is written after a successful installer build only, at the CLI entry', () => {
    const source = readFileSync(new URL('../scripts/tintin-package.ts', import.meta.url), 'utf8')
    const entry = source.slice(source.indexOf('const invokedPath'))
    expect(entry).toMatch(/process\.exitCode = await packageTinTin\(mode, env\)\n\s+if \(process\.exitCode === 0 && mode === 'win'\) \{\n\s+const sidecar = await writeSetupDigest\(join\(packageRoot, 'dist'\), startedAt\)/)
  })
})

describe('the packaging entry the channel adds to Beta\'s (scripts/package.ts)', () => {
  const source = readFileSync(new URL('../scripts/package.ts', import.meta.url), 'utf8')
  it('hands the build version to electron-builder in the directory flow too', () => {
    // 2026-12-11 冒烟实证：dir 流不经 run 直接调 electron-builder，载荷封印 x.y.z-<戳> 而打包清单是 x.y.z，
    // afterPack 报 "bundled x.y.z-<戳> is not the expected x.y.z"。TinTin 每个包都带戳，目录包必踩。
    const directory = source.slice(source.indexOf("if (mode === 'dir')"), source.indexOf("} else if (mode === 'mac')"))
    expect(directory).toContain('`--config.extraMetadata.version=${TEST_BUILD_VERSION}`')
    expect(directory).toContain('`--config.buildVersion=${TEST_BUILD_VERSION}`')
    expect(directory).toMatch(/packageDirectory\(\{[^\n]*run: versionedRun \}\)/u)
  })
  it('runs the package gate of this channel before its Windows installer, not Stable\'s', () => {
    const channelRun = source.slice(source.indexOf('const channelRun ='), source.indexOf('const listCodeSigningIdentities'))
    expect(channelRun).toContain("'workspace dsh-plugin-desktop-tintin check:'")
    for (const mode of ['win', 'win-portable']) {
      const flow = source.slice(source.indexOf(`} else if (mode === '${mode}')`))
      expect(flow.slice(0, flow.indexOf('run: channelRun, prepareRuntime'))).not.toContain('workspaceRoot, run, prepareRuntime')
      expect(flow).toContain('run: channelRun, prepareRuntime')
    }
  })
})

describe('scripts/package-nsis-local.mjs (the installer entry the Release Builder calls)', () => {
  it('forwards its flags to the packaging entry and nothing else', () => {
    const source = readFileSync(new URL('../scripts/package-nsis-local.mjs', import.meta.url), 'utf8')
    expect(source).toContain("spawn(process.execPath, [entry, 'win', ...process.argv.slice(2)], { stdio: 'inherit' })")
    expect(source).toContain("new URL('./tintin-package.ts', import.meta.url)")
    expect(source).not.toMatch(/electron-builder|tintin-resources/u)
  })
})

describe('build/installer.nsh (the channel overlay on Beta\'s installer script)', () => {
  const script = readFileSync(new URL('../build/installer.nsh', import.meta.url), 'utf8')
  const at = (needle: string): number => {
    const index = script.indexOf(needle)
    expect(index, `installer.nsh lost: ${needle}`).toBeGreaterThan(-1)
    return index
  }
  it('runs the lite post-install download before the in-app update relaunch, gated on the marker afterPack writes', () => {
    // 2026-11-16 用户裁决：最小包装后联网补齐。安装器按目录事务整体替换安装目录，上次装后下载的
    // 大件随旧目录一起没了——所以这一段必须排在上游「更新后自动重启」之前。
    const gate = at(`IfFileExists "$INSTDIR\\resources\\${LITE_MARKER}" 0 dsh_lite_skip`)
    const download = at('nsExec::ExecToLog \'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\\resources\\download-binaries.ps1"\'')
    const skip = at('dsh_lite_skip:')
    const relaunch = script.indexOf('${if} ${isUpdated}', skip)
    expect(gate).toBeLessThan(download)
    expect(download).toBeLessThan(skip)
    expect(relaunch).toBeGreaterThan(skip)
  })
  it('offers deleting the channel\'s own user data on uninstall, off by default, and never the official DSH home', () => {
    // 2026-10-12 用户裁决：卸载可选删除用户数据，默认不勾选。
    const section = script.slice(script.indexOf('!macro customUnInstallSection'))
    expect(section).toMatch(/Section \/o "同时删除用户数据/u)
    const removed = [...section.matchAll(/RMDir \/r ("[^"]*"|\$R0)/gu)].map(match => match[1])
    expect(removed).toEqual(['"$PROFILE\\.dsh-tintin"', '"$APPDATA\\TinTin"', '"$APPDATA\\tintin"', '"$R0"'])
    expect(section).toContain('ReadEnvStr $R0 "DSH_DESKTOP_NEXT_HOME"')
  })
})

describe('a real holder on Windows', { skip: process.platform !== 'win32' }, () => {
  it('is reported with guidance while it keeps a file of the previous product locked', async () => {
    // Cleaned up below, once the holder is gone: the shared afterEach would race the killed process.
    const dir = mkdtempSync(join(tmpdir(), 'tintin-holder-'))
    const locked = join(dir, 'download-binaries.ps1')
    writeFileSync(locked, '# held open with no sharing\n')
    const escaped = locked.replaceAll("'", "''")
    const holder = spawn('powershell.exe', ['-NoProfile', '-Command',
      `$fs=[IO.File]::Open('${escaped}','Open','ReadWrite','None'); Start-Sleep 20`], { stdio: 'ignore' })
    try {
      // Wait until PowerShell holds the exclusive handle: every other open fails meanwhile.
      let held = false
      for (const deadline = Date.now() + 10_000; Date.now() < deadline && !held;) {
        try { closeSync(openSync(locked, 'r')); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200) } catch { held = true }
      }
      expect(held).toBe(true)
      expect(() => removeStaleUnpackedOutput({ unpackedPath: dir, attempts: 2, waitMs: 200 })).toThrow(/被占用/u)
    } finally {
      holder.kill()
      await new Promise<void>(resolve => { holder.once('exit', () => { resolve() }); setTimeout(resolve, 5000) })
      rmSync(dir, { recursive: true, force: true, maxRetries: 25, retryDelay: 200 })
    }
  }, 30_000)
})
