import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  FILM_BROWSER_INSTALL_BUDGET_MS,
  FILM_BROWSER_SHELL_BUDGET_MS,
  devFilmBrowsersDir,
  ensureFilmBrowsersNow,
  missingFilmBrowsers,
  resolveFilmBrowsersDir,
  runtimeFilmBrowsersDir,
  stagedFilmBrowsersDir,
} from '../src/tintin/film-browsers.ts'

const roots: string[] = []

function scenario(): { root: string; home: string } {
  const root = mkdtempSync(join(tmpdir(), 'tintin-film-browsers-'))
  roots.push(root)
  const home = join(root, 'home')
  mkdirSync(home, { recursive: true })
  return { root, home }
}

/** 在 root 下造一个 dev staging 布局(root/a/b/c/fake.ts → root/tintin-resources/…)。 */
function seedDevStaging(root: string, files: readonly string[] = ['chromium-1228']): void {
  const moduleDir = join(root, 'a', 'b', 'c')
  mkdirSync(moduleDir, { recursive: true })
  writeFileSync(join(moduleDir, 'fake.ts'), 'export {}')
  const dir = devFilmBrowsersDir(join(moduleDir, 'fake.ts'))
  mkdirSync(dir, { recursive: true })
  for (const file of files) writeFileSync(join(dir, file), 'x')
  return undefined
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    /* 被测代码本应整树停掉假安装进程;用例失败时也别让它的占位孙进程留在这台机器上 */
    const pidFile = join(root, 'pw', 'grandchild.pid')
    if (existsSync(pidFile)) {
      try { process.kill(Number(readFileSync(pidFile, 'utf8')), 'SIGKILL') } catch { /* 已不在 */ }
    }
    rmSync(root, { recursive: true, force: true })
  }
})

describe('film browsers directory resolution', () => {
  it('prefers the packaged staging copy while it is non-empty', () => {
    const { root, home } = scenario()
    const staged = stagedFilmBrowsersDir(join(root, 'resources'))
    mkdirSync(staged, { recursive: true })
    writeFileSync(join(staged, 'chromium-1228'), 'x')
    expect(resolveFilmBrowsersDir({ resourcesPath: join(root, 'resources'), moduleUrl: join(root, 'a', 'b', 'c', 'fake.ts'), homeDirectory: home }))
      .toBe(staged)
  })

  it('ignores an empty staging copy and falls back to the dev staging copy', () => {
    const { root, home } = scenario()
    const staged = stagedFilmBrowsersDir(join(root, 'resources'))
    mkdirSync(staged, { recursive: true })
    seedDevStaging(root)
    const resolved = resolveFilmBrowsersDir({ resourcesPath: join(root, 'resources'), moduleUrl: join(root, 'a', 'b', 'c', 'fake.ts'), homeDirectory: home })
    expect(resolved).toBe(devFilmBrowsersDir(join(root, 'a', 'b', 'c', 'fake.ts')))
  })

  it('resolves the channel-home runtime directory when no staging exists anywhere', () => {
    const { root, home } = scenario()
    const resolved = resolveFilmBrowsersDir({ resourcesPath: join(root, 'resources'), moduleUrl: join(root, 'a', 'b', 'c', 'fake.ts'), homeDirectory: home })
    expect(resolved).toBe(runtimeFilmBrowsersDir({ homeDirectory: home }))
    expect(resolved.endsWith('playwright-browsers')).toBe(true)
  })

  it('keeps the runtime download target stable for repeated resolutions', () => {
    const { root, home } = scenario()
    const first = resolveFilmBrowsersDir({ resourcesPath: join(root, 'resources'), moduleUrl: join(root, 'a', 'b', 'c', 'fake.ts'), homeDirectory: home })
    const second = resolveFilmBrowsersDir({ resourcesPath: join(root, 'resources'), moduleUrl: join(root, 'a', 'b', 'c', 'fake.ts'), homeDirectory: home })
    expect(first).toBe(second)
  })
})

/** 在 root/pw 下造一份 playwright-core 的包布局(cli.mjs 与 browsers.json 同在包根),清单要 7 号 chromium。 */
function seedPlaywright(root: string, manifest = '{"browsers":[{"name":"chromium","revision":"7"},{"name":"chromium-headless-shell","revision":"7"},{"name":"chromium","revision":"8"},{"name":"firefox","revision":"99"}]}'): string {
  mkdirSync(join(root, 'pw'), { recursive: true })
  writeFileSync(join(root, 'pw', 'browsers.json'), manifest)
  writeFileSync(join(root, 'pw', 'cli.mjs'), 'export {}')
  return join(root, 'pw', 'cli.mjs')
}

/** 一个装完的浏览器目录(playwright 装完会留的标记)。 */
function installed(directory: string, name: string): void {
  mkdirSync(join(directory, name), { recursive: true })
  writeFileSync(join(directory, name, 'INSTALLATION_COMPLETE'), '')
}

describe('browser revision check (OpenFilm 0.4.0→0.5.5 moved the required Chromium)', () => {
  it('an upgraded machine keeps the previous build only: every required browser is missing', () => {
    const { root } = scenario()
    const cli = seedPlaywright(root)
    const directory = join(root, 'browsers')
    for (const name of ['chromium-1228', 'chromium_headless_shell-1228', 'ffmpeg-1011', 'winldd-1007']) installed(directory, name)
    expect(missingFilmBrowsers(directory, cli)).toEqual(['chromium-7', 'chromium_headless_shell-7', 'chromium-8'])
  })

  it('a complete build of the current revision has nothing missing; the old build beside it is no obstacle', () => {
    const { root } = scenario()
    const cli = seedPlaywright(root)
    const directory = join(root, 'browsers')
    for (const name of ['chromium-1228', 'chromium-7', 'chromium-8', 'chromium_headless_shell-7']) installed(directory, name)
    expect(missingFilmBrowsers(directory, cli)).toEqual([])
  })

  it('a folder without the completion marker (a download stopped while extracting) still counts as missing', () => {
    const { root } = scenario()
    const cli = seedPlaywright(root)
    const directory = join(root, 'browsers')
    mkdirSync(join(directory, 'chromium-7', 'chrome-win'), { recursive: true })
    writeFileSync(join(directory, 'chromium-7', 'chrome-win', 'chrome.exe'), 'half')
    expect(missingFilmBrowsers(directory, cli)).toEqual(['chromium-7', 'chromium_headless_shell-7', 'chromium-8'])
  })

  it('asks for nothing when the manifest cannot be read (the older rule stands: non-empty means present)', () => {
    const { root } = scenario()
    expect(missingFilmBrowsers(join(root, 'browsers'), join(root, 'no', 'cli.js'))).toEqual([])
  })
})

/* 假的 playwright-core `install`:每次调用取 plan.json 的下一步(hang = 一直下到被停,hang-ok = 留一个 detached
 * 孙进程 1.2 秒后落盘就位标记,ok = 按清单落盘,其余 = 退出码 3),并把 `<目标>@<下载源>` 追加进 calls.log。 */
const FAKE_CLI = `
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const here = dirname(fileURLToPath(import.meta.url))
const directory = process.env.PLAYWRIGHT_BROWSERS_PATH
const target = process.argv[3]
const land = (name) => { mkdirSync(join(directory, name), { recursive: true }); writeFileSync(join(directory, name, 'INSTALLATION_COMPLETE'), '') }
const log = join(here, 'calls.log')
appendFileSync(log, target + '@' + (process.env.PLAYWRIGHT_DOWNLOAD_HOST ?? 'primary') + '\\n')
const call = readFileSync(log, 'utf8').trim().split('\\n').length
const step = (JSON.parse(readFileSync(join(here, 'plan.json'), 'utf8')))[call - 1] ?? 'fail'
if (step === 'hang' || step === 'hang-ok') {
  /* 下载在孙进程里做,和 playwright 一样;detached 让它不随父进程的 Job 结束——只杀直接子进程时它会活下来
     (2026-12-12 实测),这样这条用例在 Windows 上也真的考到整树停 */
  const late = step === 'hang-ok' ? \`, setTimeout(() => { const fs = require('node:fs'); const dir = require('node:path').join(process.env.PLAYWRIGHT_BROWSERS_PATH, 'chromium_headless_shell-7'); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(require('node:path').join(dir, 'INSTALLATION_COMPLETE'), '') }, 1200)\` : ''
  const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)' + late], { stdio: 'ignore', detached: true })
  writeFileSync(join(here, 'grandchild.pid'), String(grandchild.pid))
  setInterval(() => {}, 1000)
} else if (step === 'ok') {
  for (const name of ({ 'chromium-headless-shell': ['chromium_headless_shell-7'], chromium: ['chromium-7', 'chromium-8'] })[target] ?? []) land(name)
} else process.exitCode = 3
`

const SHELL = 'chromium_headless_shell-7'
const MIRROR = 'https://cdn.npmmirror.com/binaries/playwright'

function provisioning(): { root: string; cli: string; directory: string; plan: (steps: string[]) => void; calls: () => string[] } {
  const { root } = scenario()
  const cli = seedPlaywright(root)
  writeFileSync(cli, FAKE_CLI)
  const directory = join(root, 'browsers')
  return {
    root,
    cli,
    directory,
    plan: (steps) => writeFileSync(join(root, 'pw', 'plan.json'), JSON.stringify(steps)),
    calls: () => (existsSync(join(root, 'pw', 'calls.log')) ? readFileSync(join(root, 'pw', 'calls.log'), 'utf8').trim().split('\n') : []),
  }
}

describe('browser provisioning attempts', () => {
  it('the upgraded machine with the current build already there downloads nothing', async () => {
    const test = provisioning()
    for (const name of ['chromium-1228', 'chromium_headless_shell-1228', 'chromium-7', 'chromium-8', SHELL]) installed(test.directory, name)
    await expect(ensureFilmBrowsersNow({ directory: test.directory, cli: test.cli, command: process.execPath })).resolves.toBe(true)
    expect(test.calls()).toEqual([])
  })

  it('a primary host that only crawls loses the headless shell to the mirror at its budget; the full chromium then goes straight to the mirror', async () => {
    const test = provisioning()
    test.plan(['hang', 'ok', 'ok'])
    installed(test.directory, 'chromium-1228')
    const startedAt = Date.now()
    await expect(ensureFilmBrowsersNow({ directory: test.directory, cli: test.cli, command: process.execPath, shellBudgetMs: 400 })).resolves.toBe(true)
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(350)
    expect(test.calls()).toEqual([`chromium-headless-shell@primary`, `chromium-headless-shell@${MIRROR}`, `chromium@${MIRROR}`])
    expect(missingFilmBrowsers(test.directory, test.cli)).toEqual([])
    /* 缺哪版补哪版:上一个版本的浏览器原样留着 */
    expect(existsSync(join(test.directory, 'chromium-1228', 'INSTALLATION_COMPLETE'))).toBe(true)
  })

  it('a primary host that is fast enough needs no mirror: the headless shell, then the full chromium', async () => {
    const test = provisioning()
    test.plan(['ok', 'ok', 'fail'])
    await expect(ensureFilmBrowsersNow({ directory: test.directory, cli: test.cli, command: process.execPath, shellBudgetMs: 400 })).resolves.toBe(true)
    expect(test.calls()).toEqual(['chromium-headless-shell@primary', 'chromium@primary'])
  })

  it('a headless shell left by an earlier run still counts: only the full chromium is fetched', async () => {
    const test = provisioning()
    test.plan(['ok', 'fail'])
    installed(test.directory, SHELL)
    await expect(ensureFilmBrowsersNow({ directory: test.directory, cli: test.cli, command: process.execPath })).resolves.toBe(true)
    expect(test.calls()).toEqual(['chromium@primary'])
  })

  it('when the mirror fails too, the primary host gets one more try without a budget, and the background step follows it', async () => {
    const test = provisioning()
    test.plan(['hang', 'fail', 'ok', 'ok'])
    await expect(ensureFilmBrowsersNow({ directory: test.directory, cli: test.cli, command: process.execPath, shellBudgetMs: 400 })).resolves.toBe(true)
    expect(test.calls()).toEqual([`chromium-headless-shell@primary`, `chromium-headless-shell@${MIRROR}`, 'chromium-headless-shell@primary', 'chromium@primary'])
  })

  it('when the background step goes to the mirror first and the mirror fails, the primary gets a budgeted turn and then an unbudgeted one', async () => {
    const test = provisioning()
    test.plan(['hang', 'ok', 'fail', 'hang', 'ok'])
    const startedAt = Date.now()
    await expect(ensureFilmBrowsersNow({ directory: test.directory, cli: test.cli, command: process.execPath, shellBudgetMs: 300, budgetMs: 300 })).resolves.toBe(true)
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(550)
    expect(test.calls()).toEqual([`chromium-headless-shell@primary`, `chromium-headless-shell@${MIRROR}`, `chromium@${MIRROR}`, 'chromium@primary', 'chromium@primary'])
  })

  it('a primary host that fails on its own is not tried a third time when the mirror fails, and the full chromium is not started', async () => {
    const test = provisioning()
    test.plan(['fail', 'fail', 'ok'])
    await expect(ensureFilmBrowsersNow({ directory: test.directory, cli: test.cli, command: process.execPath, shellBudgetMs: 5000 })).resolves.toBe(false)
    expect(test.calls()).toEqual([`chromium-headless-shell@primary`, `chromium-headless-shell@${MIRROR}`])
  })

  it('the headless shell is what the click on 视频剪辑 waits for: it stays put when the full chromium cannot be fetched', async () => {
    const test = provisioning()
    test.plan(['hang', 'ok', 'fail', 'fail', 'ok'])
    await expect(ensureFilmBrowsersNow({ directory: test.directory, cli: test.cli, command: process.execPath, shellBudgetMs: 400 })).resolves.toBe(false)
    expect(test.calls()).toEqual([`chromium-headless-shell@primary`, `chromium-headless-shell@${MIRROR}`, `chromium@${MIRROR}`, 'chromium@primary'])
    expect(existsSync(join(test.directory, SHELL, 'INSTALLATION_COMPLETE'))).toBe(true)
    expect(missingFilmBrowsers(test.directory, test.cli)).toEqual(['chromium-7', 'chromium-8'])
  })

  it('stopping at the budget takes the whole process tree: a download left in a grandchild lands nothing afterwards', async () => {
    const test = provisioning()
    test.plan(['hang-ok'])
    const startedAt = Date.now()
    await expect(ensureFilmBrowsersNow({ directory: test.directory, cli: test.cli, command: process.execPath, shellBudgetMs: 400 })).resolves.toBe(false)
    const grandchild = Number(readFileSync(join(test.root, 'pw', 'grandchild.pid'), 'utf8'))
    await new Promise(done => setTimeout(done, Math.max(0, 1700 - (Date.now() - startedAt))))
    expect(existsSync(join(test.directory, SHELL, 'INSTALLATION_COMPLETE'))).toBe(false)
    let alive = true
    for (let attempt = 0; attempt < 20 && alive; attempt += 1) {
      try { process.kill(grandchild, 0) } catch { alive = false }
      if (alive) await new Promise(done => setTimeout(done, 100))
    }
    expect(alive).toBe(false)
  })

  it('the budgets are the node.exe precedent for the background step and half a minute for the headless shell', () => {
    expect(FILM_BROWSER_INSTALL_BUDGET_MS).toBe(300_000)
    expect(FILM_BROWSER_SHELL_BUDGET_MS).toBe(30_000)
  })

  it('boot provisioning starts only once the boot sweep is over (the sweep ends every openfilm\\bin\\node.exe, the installer included)', () => {
    const source = readFileSync(new URL('../src/tintin/main-hook.ts', import.meta.url), 'utf8')
    expect(source).toContain('staleRuntimeSwept.then(() => ensureFilmBrowsersAsync())')
    expect(source).not.toMatch(/\bvoid ensureFilmBrowsersAsync\(/)
  })
})
