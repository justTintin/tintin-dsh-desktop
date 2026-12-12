// 影片智能体 Playwright 浏览器——首跑按需下载(2026-11-13 用户裁决方案 A 瘦包):
// 安装包不再内置 690MB 浏览器(chromium + headless shell),升级下载体积直接减半。
// 解析顺序:旧安装包的 resources 副本(升级机器零下载) → 仓库 tintin-resources 副本
// (开发机,fetch:openfilm 已装) → 通道 home 首跑下载(playwright-core CLI,幂等,
// 缺哪版补哪版)。环境变量解析方(main-hook)只认 PLAYWRIGHT_BROWSERS_PATH,
// studio-runtime 等子进程的兜底仅在 env 未设时生效——这里设了就全链生效。
//
// 2026-12-12 随 OpenFilm 0.4.0→0.5.5 升级:「目录非空」不再等于「浏览器已就位」。运行时换版会换
// Chromium 版本(0.4 的 playwright-core 1.61.1 要 1248 之前的 1228,0.5.5 的 1.64.1 要 1248),升级机器
// 的通道 home 里留着旧版——旧判断直接判「已就位」不补齐;而 0.5.5 的 `openfilm open` 找不到浏览器会在
// 启动过程里自己下载(走主源),45 秒的 Studio 启动超时每次都把它掐断。打包实机复现(2026-12-12):模拟
// 老用户升级,点「视频剪辑」恒为「Studio 启动超时(45s)」。修=对着 playwright-core 自带的 browsers.json
// 校验版本,缺哪版补哪版(playwright install 本就幂等);主源一次下载限时,到点换镜像。
//
// 分两步补(2026-12-12,源码实读 playwright-core 1.64.1):`install chromium` 先装完整 chromium、后装无头壳,
// 而 0.5.5 运行时画页面只用无头壳——所以先补无头壳(用户正点着「视频剪辑」等它,主源只给 30s),再在
// 后台补完整 chromium。到点停的是整棵进程树:macOS/Linux 上孙进程会活下来继续往同一个目录里解压;
// Windows 上普通子进程随父进程结束(libuv 的 Job 句柄,2026-12-12 实测),整树停是三平台统一的写法。
// 点击路径(dsh-tintin-bundle 的 studio-runtime.js ensureStudioBrowser)在拉起运行时前先等无头壳就位,
// 不再让运行时在 45 秒的启动超时里自己走主源下载。补齐本身排在 main-hook 的开机清场之后:清场结束所有
// openfilm\bin\node.exe,安装子进程正是用它起的(打包实测:清场前起,4 秒后被它以 -1 结束)。

import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { diagnosticLog } from '../developer-logging.ts'
import type { LogFields } from '../diagnostic-record.ts'
import { DESKTOP_PRODUCT_IDENTITY, type DesktopProductIdentity } from '../product-identity.ts'
import { resolveDesktopChannelHome } from '../desktop-channel-home.ts'

/** npmmirror 的 playwright 二进制镜像(1012/1015 阻断先例:主源失败时回退)。 */
const PLAYWRIGHT_FALLBACK_DOWNLOAD_HOST = 'https://cdn.npmmirror.com/binaries/playwright'

/** 后台补完整 chromium 时主源一次安装的时长上限:与 fetch-openfilm-runtime.mjs 取 node.exe 的 300s 同一
 *  先例(2026-11-20 报障「被限速的连接不会失败、只会龟速爬」)。到点即停、换镜像。 */
export const FILM_BROWSER_INSTALL_BUDGET_MS = 300_000

/** 先补的无头壳(118MB)是用户点「视频剪辑」正等着的:主源只给 30s——4MiB/s 才来得及,更慢的链路直接换
 *  镜像。30s 的来由(2026-12-12 实测,本机):主源 cdn.playwright.dev 约 0.5MiB/s(10% 要 21 秒),npmmirror 9 秒
 *  下完;而正在等锁的那一份要等锁陈旧(10 秒)再加它自己的退避(等了 60 秒时一次要睡二十多秒)才接得手——
 *  限时越长,点击「视频剪辑」等得越久,且多等的全是龟速。 */
export const FILM_BROWSER_SHELL_BUDGET_MS = 30_000

/** `playwright install chromium` 装的浏览器(目录名里名字的 - 是 _);清单里的其它浏览器(firefox 等)不要求。 */
const CHROMIUM_FAMILY = ['chromium', 'chromium-headless-shell', 'ffmpeg', 'winldd']
const SHELL_PREFIX = 'chromium_headless_shell-'

/** 旧安装包内置位置(方案 A 之前的安装里存在;新安装包不再带)。 */
export function stagedFilmBrowsersDir(resourcesPath: string = process.resourcesPath ?? ''): string {
  return join(resourcesPath, 'playwright-browsers')
}

/** 开发机 staging(fetch:openfilm 产出的 tintin-resources 副本)。 */
export function devFilmBrowsersDir(moduleUrl: string | URL = import.meta.url): string {
  // 调用方传 import.meta.url(file:// URL)或测试注入的普通路径,两者都收。
  const modulePath = moduleUrl instanceof URL
    ? fileURLToPath(moduleUrl)
    : /^file:\/\//iu.test(moduleUrl)
      ? fileURLToPath(new URL(moduleUrl))
      : moduleUrl
  return resolve(dirname(modulePath), '../../../tintin-resources/playwright-browsers')
}

/** 首跑下载目标(通道 home,与影片智能体数据同盘;升级/卸载不清,装一次管所有版本)。 */
export function runtimeFilmBrowsersDir(
  options: { identity?: DesktopProductIdentity; environment?: NodeJS.ProcessEnv; homeDirectory?: string } = {},
): string {
  return join(
    resolveDesktopChannelHome({
      identity: options.identity ?? DESKTOP_PRODUCT_IDENTITY,
      environment: options.environment ?? process.env,
      homeDirectory: options.homeDirectory ?? homedir(),
    }).homeDir,
    'playwright-browsers',
  )
}

/** 目录非空:有过一次下载或一份拷贝;版本对不对得上另算(见 missingFilmBrowsers)。 */
function hasBrowsers(directory: string): boolean {
  try {
    return existsSync(directory) && readdirSync(directory).length > 0
  } catch {
    return false
  }
}

/** 解析生效的浏览器目录:staged 优先,否则通道 home(首跑下载落点)。 */
export function resolveFilmBrowsersDir(
  paths: { resourcesPath?: string; moduleUrl?: string | URL; homeDirectory?: string } = {},
): string {
  const staged = stagedFilmBrowsersDir(paths.resourcesPath ?? process.resourcesPath ?? '')
  if (hasBrowsers(staged)) return staged
  const dev = devFilmBrowsersDir(paths.moduleUrl ?? import.meta.url)
  if (hasBrowsers(dev)) return dev
  return runtimeFilmBrowsersDir(paths.homeDirectory === undefined ? {} : { homeDirectory: paths.homeDirectory })
}

/** 打包态 CLI(vendored openfilm 里的 playwright-core)与 dev 态 CLI(仓库 staging)。 */
function cliCandidates(): string[] {
  const candidates = [
    join(process.resourcesPath ?? '', 'openfilm', 'node_modules', 'playwright-core', 'cli.js'),
    resolve(dirname(fileURLToPath(import.meta.url)), '../../../tintin-resources/openfilm/node_modules/playwright-core/cli.js'),
  ]
  return candidates.filter(candidate => existsSync(candidate))
}

/** 运行 node:优先 vendored openfilm node.exe,退回 Electron 本体(RUN_AS_NODE)。 */
function nodeCommand(): { command: string; runAsNode: boolean } {
  const vendored = join(process.resourcesPath ?? '', 'openfilm', 'bin', 'node.exe')
  if (existsSync(vendored)) return { command: vendored, runAsNode: false }
  return { command: process.execPath, runAsNode: true }
}

function log(event: string, fields: LogFields = {}, level: 'info' | 'error' = 'info'): void {
  diagnosticLog({ source: 'tintin-film-browsers', event, level, developer: false, fields })
}

/** 当前 playwright-core 清单要求的浏览器目录(browsers.json 与 cli.js 同在包根)。 */
function requiredBrowserDirs(cli: string): string[] {
  try {
    const manifest = JSON.parse(readFileSync(join(dirname(cli), 'browsers.json'), 'utf8')) as { browsers?: Array<{ name?: unknown; revision?: unknown }> }
    return (manifest.browsers ?? []).flatMap(browser =>
      typeof browser.name === 'string' && typeof browser.revision === 'string' && CHROMIUM_FAMILY.includes(browser.name)
        ? [`${browser.name.replace(/-/g, '_')}-${browser.revision}`]
        : [],
    )
  } catch {
    return []
  }
}

/**
 * 生效目录里还缺的浏览器,以当前 playwright-core 的版本为准:装完的目录带 INSTALLATION_COMPLETE,
 * 半截解压的不算。清单读不到=不校验,保持「非空即有」的旧口径。
 */
export function missingFilmBrowsers(directory: string, cli: string): string[] {
  return requiredBrowserDirs(cli).filter(dir => !existsSync(join(directory, dir, 'INSTALLATION_COMPLETE')))
}

/** ensureFilmBrowsersNow 的可注入项;缺省取本机打包态的真实值(测试注入假的 CLI 与目录)。 */
export interface FilmBrowserEnsureOptions {
  directory?: string
  cli?: string
  command?: string
  runAsNode?: boolean
  /** 后台补完整 chromium 时主源一次安装的时长上限;缺省 FILM_BROWSER_INSTALL_BUDGET_MS。 */
  budgetMs?: number
  /** 先补无头壳时主源一次安装的时长上限;缺省 FILM_BROWSER_SHELL_BUDGET_MS。 */
  shellBudgetMs?: number
}

let ensureTask: Promise<boolean> | undefined

/**
 * 启动期单飞:确保生效目录里有当前 playwright-core 要的那版浏览器。版本齐了(旧安装/上次下载/开发
 * staging)立即返回;否则跑 CLI 下载(幂等,缺哪版补哪版)。调用方须等开机清场结束再调(main-hook):
 * 清场按路径结束所有 openfilm\bin\node.exe,而这里的安装子进程正是用它起的。应用退出不专门收安装子进程
 * (Windows 上它随主进程一起结束);playwright 的下载本就不续传,下次启动从头补。
 */
export function ensureFilmBrowsersAsync(): Promise<boolean> {
  ensureTask ??= ensureFilmBrowsersNow().catch(cause => {
    log('ensure-failed', { error: cause instanceof Error ? cause.message : String(cause) }, 'error')
    ensureTask = undefined
    return false
  })
  return ensureTask
}

type ProvisionStep = 'shell' | 'family'
interface InstallAttempt { name: string; env: Record<string, string>; budgetMs?: number }

/**
 * 做一次补齐(不缓存),分两步:先无头壳(点「视频剪辑」等的就是它),再在后台补完整 chromium——后者先走
 * 前一步走通的那一档(主源连 118MB 都没在限时内送到,就没必要再让它爬一遍)。每一档被时钟停掉后,若其余
 * 的档也都没成,它再得到一次不限时的机会(那种网络里它慢但下得完,不能因为限时而永远补不上)。
 * 齐没齐以目录里的 INSTALLATION_COMPLETE 为准。
 */
export async function ensureFilmBrowsersNow(options: FilmBrowserEnsureOptions = {}): Promise<boolean> {
  const directory = options.directory ?? resolveFilmBrowsersDir()
  const cli = options.cli ?? cliCandidates()[0]
  if (cli === undefined) {
    if (hasBrowsers(directory)) {
      log('browsers-present', { directory })
      return true
    }
    log('cli-missing', { resourcesPath: process.resourcesPath }, 'error')
    return false
  }
  /** 这一步还差的目录;清单读不到时回到「非空即有」的旧口径。 */
  const outstanding = (step: ProvisionStep): string[] => {
    const required = requiredBrowserDirs(cli)
    if (required.length === 0) return hasBrowsers(directory) ? [] : ['(revision unknown)']
    return required.filter(dir => !existsSync(join(directory, dir, 'INSTALLATION_COMPLETE')) && (step === 'family' || dir.startsWith(SHELL_PREFIX)))
  }
  if (outstanding('family').length === 0) {
    log('browsers-present', { directory })
    return true
  }
  const { command, runAsNode } = options.command === undefined
    ? nodeCommand()
    : { command: options.command, runAsNode: options.runAsNode === true }
  mkdirSync(directory, { recursive: true })
  const startedAt = Date.now()
  log('download-start', { directory, cli, missing: outstanding('family').join(','), shellFirst: outstanding('shell').length > 0 })
  /** 把这一步补齐;返回走通的那一档的环境(下一步沿用),都没走通返回 null。 */
  const install = async (target: string, step: ProvisionStep, attempts: InstallAttempt[]): Promise<Record<string, string> | null> => {
    let stoppedByClock: InstallAttempt | undefined
    for (let index = 0; index < attempts.length; index += 1) {
      const attempt = attempts[index]!
      const outcome = await runInstall(command, cli, directory, runAsNode, target, attempt.env, attempt.budgetMs)
      if (outstanding(step).length === 0) {
        log('download-done', { step, attempt: attempt.name, seconds: Math.round((Date.now() - startedAt) / 1000), directory })
        return attempt.env
      }
      log('download-attempt-failed', { step, attempt: attempt.name, exitCode: outcome.exitCode, stoppedByBudget: outcome.stoppedByBudget, directory }, 'error')
      if (outcome.stoppedByBudget) stoppedByClock = attempt
      if (index === attempts.length - 1 && stoppedByClock) {
        attempts.push({ name: `${stoppedByClock.name}-unbudgeted`, env: stoppedByClock.env })
        stoppedByClock = undefined
      }
    }
    return null
  }
  const primary = (budgetMs: number): InstallAttempt => ({ name: 'primary', env: {}, budgetMs })
  const mirror: InstallAttempt = { name: 'mirror', env: { PLAYWRIGHT_DOWNLOAD_HOST: PLAYWRIGHT_FALLBACK_DOWNLOAD_HOST } }
  let via: Record<string, string> = {}
  if (outstanding('shell').length > 0) {
    const shellVia = await install('chromium-headless-shell', 'shell', [primary(options.shellBudgetMs ?? FILM_BROWSER_SHELL_BUDGET_MS), mirror])
    if (shellVia === null) return false
    via = shellVia
  }
  const family = [primary(options.budgetMs ?? FILM_BROWSER_INSTALL_BUDGET_MS), mirror]
  const worked = family.findIndex((attempt) => JSON.stringify(attempt.env) === JSON.stringify(via))
  if (worked > 0) family.unshift(...family.splice(worked, 1))
  return await install('chromium', 'family', family) !== null
}

function runInstall(
  command: string,
  cli: string,
  directory: string,
  runAsNode: boolean,
  target: string,
  extraEnv: Record<string, string>,
  budgetMs?: number,
): Promise<{ exitCode: number | null; stoppedByBudget: boolean }> {
  return new Promise((resolvePromise) => {
    let tail = ''
    let stoppedByBudget = false
    let timer: NodeJS.Timeout | undefined
    try {
      const child = spawn(command, [cli, 'install', target], {
        cwd: dirname(directory),
        env: {
          ...process.env,
          ...(runAsNode ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
          PLAYWRIGHT_BROWSERS_PATH: directory,
          ...extraEnv,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32', /* 自成进程组,才停得掉整棵树 */
        windowsHide: true,
      })
      const capture = (chunk: Buffer): void => { tail = (tail + String(chunk)).slice(-8_000) }
      child.stdout?.on('data', capture)
      child.stderr?.on('data', capture)
      if (budgetMs !== undefined) {
        timer = setTimeout(() => {
          /* 被限速的主源不会失败、只会龟速爬:到点整树停掉,交给下一档(镜像) */
          stoppedByBudget = true
          log('install-budget-spent', { target, budgetMs })
          killTree(child)
        }, budgetMs)
      }
      child.once('error', cause => {
        clearTimeout(timer)
        log('install-spawn-error', { error: cause instanceof Error ? cause.message : String(cause) }, 'error')
        resolvePromise({ exitCode: -1, stoppedByBudget })
      })
      child.once('exit', code => {
        clearTimeout(timer)
        if (code !== 0 && !stoppedByBudget) log('install-output-tail', { tail: tail.slice(-1_500) }, 'error')
        resolvePromise({ exitCode: code ?? -1, stoppedByBudget })
      })
    } catch (cause) {
      clearTimeout(timer)
      log('install-throw', { error: cause instanceof Error ? cause.message : String(cause) }, 'error')
      resolvePromise({ exitCode: -1, stoppedByBudget })
    }
  })
}

/** 整树停(同 film-studio-stop.ts 的写法):只停直接子进程时,detached 的或别的平台上的子孙会活下来。 */
function killTree(child: ChildProcess): void {
  if (child.pid === undefined) return
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    return
  }
  try {
    process.kill(-child.pid, 'SIGKILL')
  } catch {
    child.kill('SIGKILL')
  }
}
