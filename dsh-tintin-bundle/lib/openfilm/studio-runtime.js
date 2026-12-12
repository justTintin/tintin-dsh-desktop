// OpenFilm Studio launcher (host side). The Studio server is a detached local
// process started by the OpenFilm CLI (`openfilm open`); this module finds the
// vendored runtime, starts/attaches to Studio without opening the system
// browser (OPENFILM_NO_BROWSER=1 — the desktop shell owns the window), and
// returns the address the shell should load.
// 实例所有权(2026-10-23 用户裁决, 见 .agents/notes/proposed/architecture/
// 2026-10-23-tintin-studio-service-lifecycle-ownership.zh.md):附着前做指纹对账——
// run.json 存在但指纹不符(旧构建/官方 app 启动的服务)时,结束陈旧实例并以当前
// 资源重启。指纹 = openfilm 包版本 + editor dist(index.html + 资产名)摘要,落
// 在本模块,main-hook 不再自行解释 run.json。
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** The Studio address line the CLI prints: `Studio   http://127.0.0.1:4747/open?key=…`. */
export function parseStudioAddress(text) {
  const match = String(text || '').match(/https?:\/\/[^\s"'<>]+/)
  if (!match) return null
  try {
    const url = new URL(match[0])
    if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(url.hostname)) return null
    return url.toString().replace(/\/$/, '')
  } catch {
    return null
  }
}

/** The project path the CLI prints (`project  D:\films\launch-video`), for the chat to work in. */
export function parseStudioProject(text) {
  const match = String(text || '').match(/^\s*project\s+(.+?)\s*$/mu)
  return match ? match[1] : null
}

/** ~/.openfilm/run.json — what the running Studio wrote once it listened. */
export function readStudioRun(homeDir) {
  try {
    const raw = JSON.parse(readFileSync(join(String(homeDir || ''), '.openfilm', 'run.json'), 'utf8'))
    if (typeof raw?.origin !== 'string' || typeof raw?.key !== 'string') return null
    return { origin: raw.origin.replace(/\/+$/, ''), key: String(raw.key), pid: Number(raw.pid) || 0 }
  } catch {
    return null
  }
}

/**
 * This channel's own OpenFilm home (settings, keys, run.json). The official
 * OpenFilm desktop app shares `~/.openfilm` and its usual port 4747: attaching
 * to that Studio serves its native page, which needs that app's Electron
 * preload and paints black inside this shell, and its open log file blocks a
 * second Studio from starting. Use `OPENFILM_HOME` when set, else a sibling of
 * the harness home; the project library (`OPENFILM_LIBRARY`) stays shared.
 * @param {Record<string, string | undefined>} [env]
 * @returns {string}
 */
export function tintinStudioHome(env = process.env) {
  const explicit = String(env.OPENFILM_HOME || '').trim()
  if (explicit) return explicit
  const harnessHome = String(env.DSH_HOME || '').trim()
  return join(harnessHome !== '' ? harnessHome : homedir(), 'openfilm-studio')
}

/** run.json inside a Studio home (not the person's home). */
export function readStudioRunAt(studioHome) {
  try {
    const raw = JSON.parse(readFileSync(join(String(studioHome || ''), 'run.json'), 'utf8'))
    if (typeof raw?.origin !== 'string' || typeof raw?.key !== 'string') return null
    return { origin: raw.origin.replace(/\/+$/, ''), key: String(raw.key), pid: Number(raw.pid) || 0, supervisor: Number(raw.supervisor) || 0 }
  } catch {
    return null
  }
}

/** The vendored openfilm package dir for a runtime root (editor dist lives inside it). */
const openfilmPackageDir = (runtime) => join(runtime.root, 'openfilm', 'node_modules', 'openfilm')

/**
 * DSH 侧的实例指纹:openfilm 包版本 + editor dist 摘要(index.html 全文 + 资产清单)。
 * shell overlay 换 dist、升级 openfilm 包都会改变指纹 —— 附着时对账的依据。
 * 无法计算(运行时缺文件)时返回 '',此时跳过对账(保持旧行为,不误杀)。
 * @param {NonNullable<ReturnType<typeof resolveOpenfilmRuntime>>} runtime
 * @returns {string}
 */
export function editorFingerprint(runtime) {
  try {
    const pkg = JSON.parse(readFileSync(join(openfilmPackageDir(runtime), 'package.json'), 'utf8'))
    const dist = join(openfilmPackageDir(runtime), 'studio', 'ui', 'dist')
    const index = readFileSync(join(dist, 'index.html'))
    const assets = readdirSync(join(dist, 'assets')).sort().join('\n')
    const hash = createHash('sha256').update(index).update(assets).digest('hex').slice(0, 16)
    return `${String(pkg.version ?? '0')}-${hash}`
  } catch {
    return ''
  }
}

/** DSH 侧账本:记录「当前这个服务进程是我们以哪个指纹启动的」。与 run.json 同目录。 */
const sidecarPath = (studioHome) => join(String(studioHome || ''), 'run.tintin.json')

function readSidecar(studioHome) {
  try {
    const raw = JSON.parse(readFileSync(sidecarPath(studioHome), 'utf8'))
    return typeof raw?.fingerprint === 'string' ? raw : null
  } catch {
    return null
  }
}

function writeSidecar(studioHome, fingerprint) {
  try {
    writeFileSync(sidecarPath(studioHome), `${JSON.stringify({ fingerprint, at: new Date().toISOString() }, null, 2)}\n`, 'utf8')
  } catch { /* 账本写不进只影响下次对账(按无账本=陈旧处理),不阻断启动 */ }
}

/**
 * 运行中服务实际伺服的编辑器,是否就是自有 dist(2026-10-23 补课):fetch 服务页面,
 * 比对 index.html 里的主资产名。账本可能被毒化(supervisor 复活旧服务后 CLI 附着,
 * 旧账被新指纹覆盖),所以指纹相符不够,要验服务本身。identity 为空 → 视为相符
 * (算不出自有身份时宁可不杀,见 editorFingerprint 同一口径)。
 * @param {string} origin
 * @param {string} key
 * @param {string} identityHtml 自有 dist 的 index.html 全文
 * @returns {Promise<boolean>}
 */
export async function serverServesOwnedEditor(origin, key, identityHtml) {
  const ownedAsset = /assets\/index-[^"']+\.js/.exec(String(identityHtml || ''))?.[0] ?? ''
  if (!ownedAsset) return true
  try {
    const res = await fetch(`${origin}/open?key=${encodeURIComponent(key)}`)
    const body = await res.text()
    return body.includes(ownedAsset)
  } catch {
    return false /* 服务不应答:按陈旧处理(对账会清场冷启) */
  }
}

/**
 * 附着前的对账:已有服务但账本缺失、指纹不符、或服务实际伺服的不是自有编辑器
 * → 结束陈旧实例(pid + supervisor),清 run.json 与账本,让本次 spawn 以当前
 * 资源起新服务。返回是否清理过。
 * @param {string} studioHome
 * @param {string} fingerprint
 * @param {{ verify?: () => Promise<boolean> }} [options]
 *   verify:指纹之外的服务实测(账本可被 supervisor 复活竞态毒化,见
 *   serverServesOwnedEditor);缺省只按账本判 —— 有实测时应传入。
 * @returns {Promise<boolean>}
 */
export async function reconcileStudioInstance(studioHome, fingerprint, { verify } = {}) {
  const run = readStudioRunAt(studioHome)
  if (!run) return false
  if (fingerprint === '') return false /* 算不出指纹:不误杀(见 editorFingerprint) */
  const side = readSidecar(studioHome)
  if (side && side.fingerprint === fingerprint) {
    if (verify === undefined || (await verify())) return false /* 版本相符且实测相符:附着即可 */
    /* 账本相符但实测不符:账本被毒化,按陈旧清场 */
  } else if (!side && verify !== undefined && (await verify())) {
    /* 2026-11-19 报障(视频剪辑升级后无法打开):账本缺失 ≠ 陈旧。双击竞态或相邻
       实例退出清账(openfilm 服务退出时会顺手删 run.json)都会让 sidecar 短暂缺失,
       此时按「无账本=杀」会把同版本活服务打死再冷启第二个——4788 被占后回落随机
       端口,客户端还拿着被杀实例的地址 → 403「another Studio launch」/黑屏。
       实测伺服自有编辑器 → 附着并补账,后续对账走快路径。 */
    writeSidecar(studioHome, fingerprint)
    return false
  }
  /* 先杀 supervisor 再杀服务:顺序反了会被 supervisor 立即拉起新实例 */
  for (const pid of [run.supervisor, run.pid]) {
    if (typeof pid === 'number' && pid > 0) {
      try { process.kill(pid) } catch { /* 已退出 */ }
    }
  }
  try { rmSync(join(String(studioHome || ''), 'run.json'), { force: true }) } catch { /* 无文件 */ }
  try { rmSync(sidecarPath(studioHome), { force: true }) } catch { /* 无文件 */ }
  return true
}

/** The project a Studio home last opened (`studio.json` recent[0]), when its folder still exists. */
export function lastStudioProject(studioHome) {
  try {
    const raw = JSON.parse(readFileSync(join(String(studioHome || ''), 'studio.json'), 'utf8'))
    const path = raw?.recent?.[0]?.path
    return typeof path === 'string' && path && existsSync(path) ? path : null
  } catch {
    return null
  }
}

/**
 * Seed the isolated Studio's recent list from the shared OpenFilm home the first
 * time (the user's existing projects show up in the embedded Studio). Never
 * overwrites a non-empty recent list.
 * @param {{ studioHome: string, sourceHome: string, log?: (message: string) => void }} options
 */
export function seedStudioRecents({ studioHome, sourceHome, log = () => {} }) {
  try {
    const target = join(String(studioHome || ''), 'studio.json')
    const current = JSON.parse(readFileSync(target, 'utf8'))
    if (Array.isArray(current?.recent) && current.recent.length > 0) return { status: 'kept' }
  } catch { /* absent or broken: seed below */ }
  try {
    const source = JSON.parse(readFileSync(join(String(sourceHome || ''), 'studio.json'), 'utf8'))
    const recent = Array.isArray(source?.recent)
      ? source.recent.filter((item) => item && typeof item.path === 'string' && existsSync(item.path))
      : []
    if (!recent.length) return { status: 'empty' }
    const target = join(String(studioHome || ''), 'studio.json')
    let current = {}
    try { current = JSON.parse(readFileSync(target, 'utf8')) } catch { /* new file */ }
    mkdirSync(String(studioHome || ''), { recursive: true })
    writeFileSync(target, `${JSON.stringify({ ...(current && typeof current === 'object' ? current : {}), recent }, null, 2)}\n`)
    log(`seeded ${recent.length} recent project(s)`)
    return { status: 'seeded', count: recent.length }
  } catch {
    return { status: 'empty' }
  }
}

/** The page address for a Studio run (the key authorizes the page). */
export const studioPageUrl = (run) => (run ? `${run.origin}/open?key=${encodeURIComponent(run.key)}` : '')

/**
 * The words of a render on the vendored CLI, after `openfilm`: `film render` (0.5.5, 2026-12-12: a render is the
 * film library's action — `openfilm film render`; the top-level `openfilm render` of 0.4 is gone, and answers
 * "Unknown option" with exit code 2). The output path is `--out`: the positional argument is a stretch of the film
 * (`a-b`), as it was in 0.4. film_tools' film_render and the host's openfilm:renderProject both spawn it.
 * @param {{ out?: unknown, fps?: unknown }} [options]
 * @returns {string[]}
 */
export function renderArgs({ out, fps } = {}) {
  const args = ['film', 'render']
  if (out) args.push('--out', String(out))
  if (fps) args.push('--fps', String(fps))
  return args
}

/**
 * Locate the vendored OpenFilm runtime ({ root, node, cli, browsers, source }).
 * 运行时归属校验(2026-10-23 实障:陈旧 env 指向旧拷贝,伺服旧 shell 构建,页面桥
 * 失配黑屏)——候选顺序以 app 自有资源为先:TINTIN_BIN_DIR(桌面主进程只从自身
 * resources/bin 设置,可信)、开发工位 tintin-resources(bundleDir 同源);外部
 * TINTIN_OPENFILM_RUNTIME 降为最后兜底,且只在自有运行时缺失时才被采用。
 * source 记录命中来源,便于诊断「伺服的不是自己的 dist」。
 * null when nothing usable is present — the caller reports the setup gap.
 * @param {{ env?: Record<string, string | undefined>, bundleDir?: string }} [options]
 */
export function resolveOpenfilmRuntime({ env = process.env, bundleDir } = {}) {
  const candidates = []
  const binDir = String(env.TINTIN_BIN_DIR || '').trim()
  if (binDir) candidates.push({ root: dirname(binDir), source: 'bin' })
  if (bundleDir) candidates.push({ root: join(dirname(bundleDir), 'dsh-plugin-desktop-tintin', 'tintin-resources'), source: 'dev' })
  const explicit = String(env.TINTIN_OPENFILM_RUNTIME || '').trim()
  if (explicit) candidates.push({ root: explicit, source: 'env' })
  for (const { root, source } of candidates) {
    const node = join(root, 'openfilm', 'bin', process.platform === 'win32' ? 'node.exe' : 'node')
    const cli = join(root, 'openfilm', 'node_modules', 'openfilm', 'bin', 'openfilm.mjs')
    if (!existsSync(node) || !existsSync(cli)) continue
    const browsers = join(root, 'playwright-browsers')
    return { root, node, cli, browsers: existsSync(browsers) ? browsers : null, source }
  }
  return null
}

/**
 * Environment for a Studio child: no browser hand-off, its own Studio home and
 * port (so the official OpenFilm desktop app on ~/.openfilm + port 4747 is
 * never adopted), and the vendored Chromium when present. With
 * `openaiCompatUrl` the OpenAI provider is pointed at the TinTin server's
 * OpenAI-compatible /v1 surface with a placeholder key, so Studio's built-in
 * features (make subtitles…) call the server directly instead of falling back
 * to agent tool round trips. Skipped when this process already carries an
 * OpenAI key or URL of its own, or when the person pasted their own openai key
 * into the isolated Studio home — a file key outranks the env one, and it must
 * reach api.openai.com, never the server.
 * @param {{ browsers?: string | null } | null | undefined} runtime
 * @param {Record<string, string | undefined>} [env]
 * @param {{ openaiCompatUrl?: string | null }} [compat]
 * @returns {Record<string, string | undefined>}
 */
export function studioEnv(runtime, env = process.env, { openaiCompatUrl } = {}) {
  const next = { ...env, OPENFILM_NO_BROWSER: '1' }
  if (String(next.OPENFILM_HOME || '').trim() === '') next.OPENFILM_HOME = tintinStudioHome(env)
  if (String(next.OPENFILM_STUDIO_PORT || '').trim() === '') next.OPENFILM_STUDIO_PORT = '4788'
  if (runtime?.browsers && !next.PLAYWRIGHT_BROWSERS_PATH) next.PLAYWRIGHT_BROWSERS_PATH = runtime.browsers
  /* TinTin 服务端=一等 provider（2026-11-09 用户裁决：不再借 OpenAI 兼容外皮）：
     把服务端地址交给内置 tintin provider（providers/tintin.mjs，ready 以此判连接）。 */
  const compat = String(openaiCompatUrl || '').trim().replace(/\/+$/, '')
  if (compat && String(next.TINTIN_SERVER_URL || '').trim() === '') next.TINTIN_SERVER_URL = compat
  return next
}

/** npmmirror 的 playwright 二进制镜像(与桌面主进程 src/tintin/film-browsers.ts 同一个兜底源)。 */
const PLAYWRIGHT_MIRROR = 'https://cdn.npmmirror.com/binaries/playwright'

/**
 * The headless shell Studio draws pages in (0.5.5 draws with it by default, `src/browser.mjs`):
 * the build the vendored playwright-core asks for, in the directory the Studio child is told to
 * use. `ready` says its INSTALLATION_COMPLETE is there. It is also `true` when nothing can be
 * told (no manifest, no directory): then the runtime's own first-run download stands.
 * @param {{ cli: string }} runtime
 * @param {Record<string, string | undefined>} childEnvironment what the Studio child gets (studioEnv)
 * @returns {{ ready: boolean, marker?: string, cli?: string }}
 */
export function studioBrowser(runtime, childEnvironment) {
  try {
    const playwright = join(dirname(runtime.cli), '..', '..', 'playwright-core')
    const shell = (JSON.parse(readFileSync(join(playwright, 'browsers.json'), 'utf8')).browsers ?? [])
      .find((browser) => browser.name === 'chromium-headless-shell')
    const directory = String(childEnvironment.PLAYWRIGHT_BROWSERS_PATH || '').trim()
    if (typeof shell?.revision !== 'string' || directory === '') return { ready: true }
    const marker = join(directory, `chromium_headless_shell-${shell.revision}`, 'INSTALLATION_COMPLETE')
    return { ready: existsSync(marker), marker, cli: join(playwright, 'cli.js') }
  } catch {
    return { ready: true }
  }
}

/** 整树停(同 external-child-reaper.js 的写法):只停直接子进程时,detached 的或别的平台上的子孙会活下来。 */
function killTree(child) {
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

/**
 * Have the headless shell before Studio is started, and never let `openfilm open` fetch it
 * itself: its own download goes to the primary host, and inside the 45s Studio start timeout a
 * throttled link gets only a fraction of the 118MB before it is cut (measured 2026-12-12:
 * 0.5MiB/s on the primary host, 9s for the whole shell on npmmirror).
 *
 * The desktop main process provisions the browsers at boot, headless shell first
 * (src/tintin/film-browsers.ts). This waits for that, looking every 500ms, and runs the same
 * `install` from the mirror itself meanwhile — it is idempotent, and playwright's own registry
 * lock makes one wait for the other — so a click also recovers a machine whose boot-time
 * download failed. Resolved when the shell is there, or `timeoutMs` later; an installer still
 * running is then stopped with its whole tree.
 * @param {{ node: string, cli: string, browsers?: string | null } | null | undefined} runtime
 * @param {Record<string, string | undefined>} [env]
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<{ ready: boolean, waitedMs: number }>}
 */
export function ensureStudioBrowser(runtime, env = process.env, { timeoutMs = 150_000 } = {}) {
  const childEnvironment = studioEnv(runtime, env)
  const state = studioBrowser(runtime, childEnvironment)
  if (state.ready || state.cli === undefined) return Promise.resolve({ ready: state.ready, waitedMs: 0 })
  const startedAt = Date.now()
  return new Promise((resolvePromise) => {
    let installer = null
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      clearInterval(poll)
      clearTimeout(timer)
      clearTimeout(grace)
      if (installer && installer.pid !== undefined && installer.exitCode === null) killTree(installer)
      resolvePromise({ ready: existsSync(state.marker), waitedMs: Date.now() - startedAt })
    }
    /* 主进程的启动期补齐可能正下着同一个目录:它先装好就不等自己这一份 */
    const poll = setInterval(() => { if (existsSync(state.marker)) finish() }, 500)
    const timer = setTimeout(finish, timeoutMs)
    /* 自己这一份先退了(镜像不通等):再给主进程那一份 2s,然后照实报未就位 */
    let grace
    try {
      installer = spawn(runtime.node, [state.cli, 'install', 'chromium-headless-shell'], {
        env: { ...childEnvironment, PLAYWRIGHT_DOWNLOAD_HOST: PLAYWRIGHT_MIRROR },
        stdio: 'ignore',
        detached: process.platform !== 'win32', /* 自成进程组,才停得掉整棵树 */
        windowsHide: true,
      })
      installer.once('error', () => { grace = setTimeout(finish, 2000) })
      installer.once('exit', () => { grace = setTimeout(finish, existsSync(state.marker) ? 0 : 2000) })
    } catch {
      grace = setTimeout(finish, 2000)
    }
  })
}

/**
 * adopt 前的地址活性探针(2026-11-19 报障):GET /open 判「是否属于当前实例」。
 * 403 = 服务器明确说这把钥匙不属于自己(启动竞态顶掉)→ false;网络层失败(服务
 * 忙/探针超时)→ true 不作杀判,交给既有自愈链;其余状态(2xx/3xx/4xx 其它)→ true。
 * @param {string} url 带 key 的 /open 地址
 * @returns {Promise<boolean>}
 */
export async function adoptedUrlLiveness(url) {
  try {
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(4000) })
    return res.status !== 403
  } catch {
    return true /* 不应答不误杀:黑屏比误报可恢复性差,宁可交给视图自愈 */
  }
}

/**
 * Start (or attach to) Studio for `folder` and resolve with `{ url, origin, key, pid }`.
 * The CLI detaches the Studio server and exits; we read the address it prints,
 * falling back to run.json. Throws a sentence the UI can show on failure.
 * @param {{ folder?: string | null, runtime: NonNullable<ReturnType<typeof resolveOpenfilmRuntime>>,
 *   homeDir: string, timeoutMs?: number, env?: Record<string, string | undefined>,
 *   openaiCompatUrl?: string | null }} options
 */
export function startStudio({ folder, runtime, homeDir, timeoutMs = 45_000, env = process.env, openaiCompatUrl }) {
  return new Promise((resolve, reject) => {
    const args = [runtime.cli, 'open', ...(folder ? [String(folder)] : [])]
    const childEnvironment = studioEnv(runtime, env, { openaiCompatUrl })
    const fingerprint = editorFingerprint(runtime)
    // 自有编辑器身份:服务的实测比对基准(账本可能被 supervisor 复活竞态毒化)。
    let identity = ''
    try { identity = readFileSync(join(openfilmPackageDir(runtime), 'studio', 'ui', 'dist', 'index.html'), 'utf8') } catch { /* 空:只按账本对账 */ }
    const studioHome = childEnvironment.OPENFILM_HOME
    const prePid = readStudioRunAt(studioHome)?.pid ?? 0
    let output = ''
    let settled = false
    const finish = (error, value) => {
      if (settled) return
      settled = true
      if (error) reject(error)
      else resolve(value)
    }
    const adopt = () => {
      const printed = parseStudioAddress(output)
      // The isolated home is authoritative; fall back to the legacy shared one
      // so a Studio started by an older build still answers.
      const run = readStudioRunAt(childEnvironment.OPENFILM_HOME) ?? readStudioRun(homeDir)
      const url = printed || studioPageUrl(run)
      if (!url) return finish(new Error(`Studio 未返回地址：${output.trim().split('\n').slice(-3).join(' / ') || '无输出'}`))
      // 记账仅限「确认是我们的孩子冷启」:spawn 前记下旧 pid,adopt 时 run.json 的
      // pid 变了才是新服务。附着到既有服务时不覆盖账本 —— 覆盖会把 owned 指纹记到
      // 实际伺服旧 dist 的服务上,毒化对账(CLI 打印地址在附着模式也可能发生,不作判据)。
      if (fingerprint !== '' && (run?.pid ?? 0) > 0 && run?.pid !== prePid) writeSidecar(childEnvironment.OPENFILM_HOME, fingerprint)
      // 2026-11-19 报障(视频剪辑升级后无法打开):adopt 前探一次地址本身。
      // /open 403 =「another Studio launch」——启动竞态下打印地址的服务可能已被
      // 后续实例顶掉,把这种地址交给视图只会黑屏(403 JSON 落在暗底上)。403 是
      // 确凿错配 → 显式报错让 UI 呈现可重试文案;不应答/其它状态不作杀判(避免
      // 探针超时把好地址误杀,既有自愈链(did-fail-load 强制重载)兜底)。
      void adoptedUrlLiveness(url).then((alive) => {
        if (!alive) return finish(new Error('Studio 地址已被另一实例接管（启动竞态），请重试打开视频剪辑'))
        finish(null, {
          url,
          origin: new URL(url).origin,
          key: run?.key ?? '',
          pid: run?.pid ?? 0,
          project: parseStudioProject(output) || lastStudioProject(childEnvironment.OPENFILM_HOME),
        })
      })
    }
    // 实例对账(2026-10-23 用户裁决):spawn 前结束陈旧实例(旧构建/官方 app 启动的
    // 服务),本次 CLI 以当前资源冷启 —— 版本漂移不再依赖 has-shell 探测兜底。
    // 指纹之外再做服务实测:账本相符但页面不是自有编辑器,同样清场(毒化对账)。
    reconcileStudioInstance(studioHome, fingerprint, {
      verify: async () => {
        const run = readStudioRunAt(studioHome)
        return run ? serverServesOwnedEditor(run.origin, run.key, identity) : true
      },
    }).then(() => {
      const child = spawn(runtime.node, args, { env: childEnvironment, windowsHide: true })
      child.stdout?.on('data', (chunk) => {
        output = (output + String(chunk)).slice(-64 * 1024)
        if (parseStudioAddress(output)) adopt()
      })
      child.stderr?.on('data', (chunk) => { output = (output + String(chunk)).slice(-64 * 1024) })
      child.on('error', (error) => finish(new Error(`OpenFilm CLI 启动失败：${error.message}`)))
      child.on('exit', (code) => {
        if (code === 2) return finish(new Error('未找到 OpenFilm 项目：请让 agent 先在会话工作区创建影片'))
        if (code !== 0 && !parseStudioAddress(output)) return finish(new Error(`OpenFilm CLI 退出码 ${code}：${output.trim().slice(-500)}`))
        adopt()
      })
      const timer = setTimeout(() => {
        if (parseStudioAddress(output)) adopt()
        else {
          try { child.kill() } catch { /* 已退出 */ }
          finish(new Error(`Studio 启动超时（${Math.round(timeoutMs / 1000)}s）`))
        }
      }, timeoutMs)
      timer.unref?.()
      child.once('exit', () => clearTimeout(timer))
    })
  })
}
