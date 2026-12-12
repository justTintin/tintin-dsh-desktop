// OpenFilm host wiring (2026-10-18 用户裁决：服务端驱动 + 侧栏内嵌视图): the
// pieces index.js composes — asset/library sync and the Studio channel. Kept
// here so the host entry stays within its locked line baseline (铁律 4:
// 自己功能增长走提取付账).
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'

/** lite 包(2026-11-16 用户裁决): openfilm 运行时缺位时后台拉起装后补齐脚本
 *  (幂等: 已在的跳过; yt-dlp/node/openfilm 包均按清单补)。下次调用即命中。 */
function kickOpenfilmProvision(force = false) {
  try {
    const resourcesDir = process.resourcesPath
    if (!resourcesDir) return
    const ps1 = join(resourcesDir, 'download-binaries.ps1')
    if (!existsSync(ps1)) return
    // 完备判定(2026-11-17 修正): node.exe 在 openfilm/bin/ 下(不在 bin/——CreateProcess
    // 父目录优先会劫持 ffmpeg,见 fetch 脚本头注);旧判定查 bin\node.exe 永不成立 →
    // 每次都空跑 ps1。改为查 openfilm/bin/node.exe + openfilm 包。
    const complete = existsSync(join(resourcesDir, 'openfilm', 'bin', 'node.exe')) &&
        existsSync(join(resourcesDir, 'openfilm', 'node_modules', 'openfilm', 'package.json'))
    if (complete && !force) return
    // 24h 门控(2026-11-17 用户裁决「附件包也要能更新」): force 模式(运行时探测处
    // 低频触发)用于附件包版本核对更新——ps1 内部逐件比对钉版/latest,旧则重下,
    // 新则秒级 [skip];非 force(缺件急补)不受门控,立即执行。
    const gate = join(homedir(), '.dsh-tintin', '.openfilm-provision-check')
    if (force && existsSync(gate)) {
      const age = Date.now() - statSync(gate).mtimeMs
      if (age < 24 * 60 * 60 * 1000) return
    }
    try {
      mkdirSync(dirname(gate), { recursive: true })
      writeFileSync(gate, String(Date.now()))
    } catch { /* 门控写失败=每次都跑,可接受 */ }
    const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1],
      { detached: true, stdio: 'ignore', windowsHide: true })
    child.unref()
  } catch { /* 补齐失败静默 */ }
}
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defaultWorkspaceDir } from '../context-task.js'
import { syncProvidersAt, syncProvidersFile } from './providers-seed.js'
import { ensureStudioBrowser, lastStudioProject, renderArgs, resolveOpenfilmRuntime, seedStudioRecents, startStudio, studioEnv, tintinStudioHome } from './studio-runtime.js'
import { srtToVtt } from './srt-vtt.js'
import { syncOpenfilmLibs } from './libs-sync.js'
import { restoreOpenfilmLibraryPrefs, syncOpenfilmLibrary } from './library-sync.js'

/** This package's root (lib/openfilm/ → ../../). */
const bundleRoot = fileURLToPath(new URL('../../', import.meta.url))
/** 新建影片的默认库：客户端默认目录下的 OpenFilm/Projects（用户裁决 2026-10-18）。 */
const libraryDir = () => join(defaultWorkspaceDir(), 'OpenFilm', 'Projects')

/**
 * One idempotent sync of the bundled artifacts: the `tintin` custom service
 * (into ~/.openfilm/providers.json, current server.url), three.js libs, and
 * the new-projects library (~/.openfilm/prefs.json → the TinTin workspace).
 * (openfilm 技能的通用装位种子已删,2026-11-07 用户裁决:技能归属视频剪辑装位,
 * 默认会话不带该技能——往已退役的 <DSH_HOME>/skills 回种是封面复活的源头。)
 * Never throws — an OpenFilm problem must not take the session bridge down.
 * @param {{ getServerUrl: () => string, logger?: { info: Function, warn: Function }, openaiCompat?: boolean }} options
 */
export function createOpenfilmSync({ getServerUrl, logger = console, openaiCompat = false }) {
  return () => {
    const dshHome = process.env.DSH_HOME
    if (dshHome) {
      const runtime = resolveOpenfilmRuntime({ env: process.env, bundleDir: bundleRoot })
      if (runtime) {
        const libs = syncOpenfilmLibs({ dshHome, runtimeRoot: runtime.root })
        if (libs.status === 'installed') logger.info('tintin-bundle: openfilm libs synced to %s', libs.path)
      }
    }
    const studioHome = tintinStudioHome()
    const seededRecents = seedStudioRecents({ studioHome, sourceHome: join(homedir(), '.openfilm'), log: (message) => logger.info('tintin-bundle: openfilm %s', message) })
    if (seededRecents.status === 'seeded') logger.info('tintin-bundle: openfilm recent projects seeded (%d)', seededRecents.count)
    // The agent's CLI (`openfilm open`, `openfilm media get`) must reach the same isolated Studio
    // the embedded view shows and the client library. Child shells inherit these.
    if (!process.env.OPENFILM_HOME) process.env.OPENFILM_HOME = studioHome
    if (!process.env.OPENFILM_STUDIO_PORT) process.env.OPENFILM_STUDIO_PORT = '4788'
    if (!process.env.OPENFILM_LIBRARY) process.env.OPENFILM_LIBRARY = libraryDir()
    // 隔离 Studio 家照旧播种项目目录;官方 OpenFilm 家(2026-11-19 用户裁决
    // 「prefs 注入撤销」)不再写入——只收回本集成自己注入过的标记键,把官方
    // 程序的项目目录还给 OpenFilm 默认(或用户自选目录,见 restoreOpenfilmLibraryPrefs)。
    const studioLibrary = syncOpenfilmLibrary({ homeDir: studioHome, libraryDir: libraryDir(), prefsPath: join(studioHome, 'prefs.json') })
    if (studioLibrary.status === 'installed') logger.info('tintin-bundle: openfilm projects library → %s', studioLibrary.folder)
    const restored = restoreOpenfilmLibraryPrefs({ homeDir: homedir() })
    if (restored.status !== 'absent') logger.info('tintin-bundle: openfilm prefs injection reverted (%s)', restored.status)
    let serverUrl = ''
    try { serverUrl = getServerUrl() } catch { serverUrl = '' }
    if (!serverUrl) return
    try {
      const seeded = syncProvidersFile({ homeDir: homedir(), serverUrl })
      const isolated = syncProvidersAt({ filePath: join(studioHome, 'providers.json'), serverUrl, openaiCompat })
      if (seeded.changed || isolated.changed) logger.info('tintin-bundle: openfilm service seeded at %s', isolated.path)
    } catch (error) {
      logger.warn('tintin-bundle: openfilm provider seed failed: %s', error?.message ?? error)
    }
  }
}

/**
 * `openfilm:studio` — start (or attach to) Studio and return the address the
 * embedded view loads in its iframe. The CLI detaches Studio and would
 * otherwise open the system browser; startStudio sets OPENFILM_NO_BROWSER=1.
 * OPENFILM_LIBRARY makes a freshly started Studio use the TinTin workspace even
 * before prefs.json is read (the sync above also seeds prefs for a running one).
 * @param {{ sync: () => void }} options
 */

const PROJECT_FILE_EXT = new Set(['.html', '.js', '.mjs', '.css', '.json', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.mp4', '.mov', '.webm', '.mp3', '.wav', '.m4a', '.vtt', '.srt', '.ttf', '.otf'])
/* Studio 在项目里的文件夹(0.5 起 .openfilm, 官方 PROJECT_DIR; .film 是 0.5 之前的, 升级时被服务端并入)——
   2026-12-12 随 OpenFilm 0.5.5。两个都跳过: 旧项目在服务端搬运前还带着 .film。 */
const PROJECT_SKIP = new Set(['.openfilm', '.film', '.git', 'node_modules', '.cache'])

/** The film project a renderer names must actually be one (film.html at its root). */
function requireFilmProject(project) {
  const dir = String(project || '').trim()
  if (!isAbsolute(dir)) throw new Error('项目路径必须是绝对路径')
  if (!existsSync(join(dir, 'film.html'))) throw new Error('不是影片项目（缺少 film.html）')
  return dir
}

/** Relative paths of a film project's files the chat can mention (@), shallow-bounded. */
function listProjectFiles(project, limit = 300) {
  const root = requireFilmProject(project)
  const files = []
  const walk = (dir, depth) => {
    if (files.length >= limit || depth > 4) return
    let entries = []
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (files.length >= limit) return
      if (PROJECT_SKIP.has(entry.name)) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) { walk(full, depth + 1); continue }
      if (!PROJECT_FILE_EXT.has(extname(entry.name).toLowerCase())) continue
      files.push({ path: full.slice(root.length + 1).replace(/\\/g, '/'), size: statSync(full).size })
    }
  }
  walk(root, 0)
  return files
}

/** The film's section pages: root-level .html (官方 @ 菜单的页面类，去后缀展示). */
function listProjectPages(project) {
  const root = requireFilmProject(project)
  const pages = []
  let entries = []
  try { entries = readdirSync(root, { withFileTypes: true }) } catch { entries = [] }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.html')) continue
    pages.push({ path: entry.name, size: statSync(join(root, entry.name)).size })
  }
  return pages
}

/** Copy/import one file into <project>/assets/upload, returning its project-relative path. */
function importProjectFile(project, { sourcePath, base64, name } = {}) {
  const root = requireFilmProject(project)
  const source = String(sourcePath || '').trim()
  const stem = basename(source || String(name || 'upload'))
  const safe = stem.replace(/[\/:*?"<>|\u0000-\u001f]/g, '-').slice(0, 120) || 'upload'
  const dir = join(root, 'assets', 'upload')
  mkdirSync(dir, { recursive: true })
  const ext = extname(safe)
  const base = ext ? safe.slice(0, -ext.length) : safe
  let target = join(dir, safe)
  for (let index = 2; existsSync(target) && index < 1000; index += 1) target = join(dir, `${base}-${index}${ext}`)
  if (source) {
    if (!existsSync(source)) throw new Error('源文件不存在：' + source)
    copyFileSync(source, target)
  } else if (base64) {
    writeFileSync(target, Buffer.from(String(base64), 'base64'))
  } else {
    throw new Error('缺少 sourcePath 或 base64')
  }
  return 'assets/upload/' + basename(target)
}

/** Frontmatter name/description of one SKILL.md (single-line fields). */
function readSkillMeta(file) {
  try {
    const text = readFileSync(file, 'utf8')
    const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? ''
    const field = (key) => {
      const match = new RegExp('^' + key + ':\\s*(.+)', 'm').exec(block)
      return match ? match[1].trim().replace(/^['"]|['"]$/g, '') : ''
    }
    return { name: field('name'), description: field('description') }
  } catch { return { name: '', description: '' } }
}

/** 无头壳没等到时给界面的一句话(界面自己会加「视频剪辑启动失败：」和「点击这里重试」)。 */
export const STUDIO_BROWSER_PENDING = '影片浏览器尚未就位（升级或首装后要下载一次，通常是网络不畅），请稍后重试'

/**
 * Renderer channels: Studio address, the project's @ files, file import, and
 * the skills drawer (native OpenFilm skills + the TinTin server registry).
 * `httpRequest` is the host's authenticated server call; without it the server
 * group comes back empty instead of failing the drawer. `compatUrl` resolves
 * the server's OpenAI-compatible base (server.openfilmCompat gate) for the
 * Studio child env; empty/unset keeps the person's own provider layout.
 * @param {{ sync: () => void, httpRequest?: (method: string, path: string, options?: object) => Promise<any>,
 *   compatUrl?: () => string }} options
 */
export function createOpenfilmChannels({ sync, httpRequest, compatUrl }) {
  return {
    'openfilm:skills': async () => {
      try {
        const runtime = resolveOpenfilmRuntime({ env: process.env, bundleDir: bundleRoot })
        const native = []
        if (runtime) {
          const skillsDir = join(runtime.root, 'openfilm', 'node_modules', 'openfilm', 'skills')
          const cacheDir = process.env.DSH_HOME ? join(process.env.DSH_HOME, 'tintin', 'cache', 'openfilm-skill-covers') : ''
          let entries = []
          try { entries = readdirSync(skillsDir, { withFileTypes: true }) } catch { entries = [] }
          for (const entry of entries) {
            if (!entry.isDirectory()) continue
            const dir = join(skillsDir, entry.name)
            const meta = readSkillMeta(join(dir, 'SKILL.md'))
            let manifest = null
            try { manifest = JSON.parse(readFileSync(join(dir, 'openfilm.json'), 'utf8')) } catch { manifest = null }
            const name = String(manifest?.title?.['zh-CN'] || manifest?.title?.en || meta.name || '')
            if (!name) continue
            let cover = ''
            const coverFile = join(dir, String(manifest?.cover || 'cover.jpg'))
            if (cacheDir && existsSync(coverFile)) {
              try {
                mkdirSync(cacheDir, { recursive: true })
                cover = join(cacheDir, `${entry.name}.jpg`)
                if (!existsSync(cover)) copyFileSync(coverFile, cover)
              } catch { cover = '' }
            }
            native.push({
              id: entry.name,
              name,
              description: String(manifest?.summary?.['zh-CN'] || manifest?.summary?.en || meta.description || ''),
              kind: String(manifest?.kind || ''),
              order: Number(manifest?.order) || 100,
              cover,
            })
          }
          native.sort((left, right) => left.order - right.order)
        }
        const dshHome = process.env.DSH_HOME || ''
        let server = []
        if (typeof httpRequest === 'function') {
          try {
            const response = await httpRequest('GET', '/skills', { timeout: 8_000 })
            const list = Array.isArray(response?.data?.skills) ? response.data.skills : []
            server = list.map((skill) => {
              const installed = Boolean(dshHome && skill.id && existsSync(join(dshHome, 'skills', String(skill.id), 'SKILL.md')))
              const meta = installed ? readSkillMeta(join(dshHome, 'skills', String(skill.id), 'SKILL.md')) : null
              return {
                id: String(skill.id || ''),
                name: String(skill.name || skill.id || ''),
                description: String(skill.description || ''),
                installed,
                skillName: meta?.name || String(skill.name || skill.id || ''),
              }
            })
          } catch { server = [] }
        }
        // runtimeOk 供客户端可用性探测（2026-11-13 用户报障「明明已装却判未安装」）：
        // vendored 运行时本体（node+CLI）在即算已安装——skills 抽屉空（0.3.2 包结构
        // 变化等）只是展示损失，不再作为「运行时未安装」的判据。
        // 附件包版本核对更新挂在此处(2026-11-17 用户裁决「附件包也要能更新」):
        // 客户端探测 runtimeOk 时顺带 24h 门控触发 ps1 版本核对(yt-dlp 对 GitHub
        // latest、node/openfilm/playwright-core 对客户端钉版,旧则重下),detached 静默。
        kickOpenfilmProvision(true)
        return { native, server, runtimeOk: !!runtime }
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) }
      }
    },
    // 轻量轮询通道（2026-10-19 报障：Studio 内切项目聊天壳无感知→旧会话挂着）：
    // 只读 studio.json recent[0]（Studio 切项目即重写），不触发 Studio 启动/附着。
    'openfilm:currentProject': async () => {
      try { return { project: lastStudioProject(tintinStudioHome()) || '' } } catch { return { project: '' } }
    },
    'openfilm:projectFiles': async (args) => {
      try {
        const payload = args?.[0] ?? {}
        let pages = []
        try { pages = listProjectPages(payload.project) } catch { pages = [] }
        return { files: listProjectFiles(payload.project), pages }
      } catch (error) { return { error: error instanceof Error ? error.message : String(error) } }
    },
    'openfilm:importFile': async (args) => {
      try {
        const payload = args?.[0] ?? {}
        const path = importProjectFile(payload.project, payload)
        return { path, project: payload.project }
      } catch (error) { return { error: error instanceof Error ? error.message : String(error) } }
    },
    // 引用配图落盘（2026-10-21 第二批对齐：桌面端 <Studio 文件夹>/refs/<turn>-<n>.jpg 契约；2026-12-12 随 0.5.5
    // 改 .openfilm）—— 渲染层把 Studio 给的引用帧图取回为 base64 JPEG，这里负责安全落盘并回相对路径。
    // (现行主路径是主进程 desktop:chat:ref-image → film-chat.ts, 本通道与之同位。)
    'openfilm:saveRefImage': async (args) => {
      try {
        const payload = args?.[0] ?? {}
        const project = String(payload.project || '')
        const turnId = String(payload.turnId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)
        const n = Number(payload.n)
        const bytes = Buffer.from(String(payload.base64 || ''), 'base64')
        if (!project || !turnId || !Number.isInteger(n) || n < 1 || n > 99) return { error: '参数不合法' }
        if (!bytes.length) return { error: '空图片' }
        const dir = join(project, '.openfilm', 'refs')
        mkdirSync(dir, { recursive: true })
        writeFileSync(join(dir, `${turnId}-${n}.jpg`), bytes)
        return { path: `.openfilm/refs/${turnId}-${n}.jpg` }
      } catch (error) { return { error: error instanceof Error ? error.message : String(error) } }
    },
    // 导出到视频剪辑项目（2026-10-21 用户裁决：文案混剪/仿视频交付替换「服务端生成」）——
    // 媒体包经 /tintin/ipc 调用：createProject 开项目目录，stageAsset 落素材，
    // writeFilm 写时间轴，openProject 让 Studio 打开该项目
    'openfilm:createProject': async (args) => {
      try {
        const payload = args?.[0] ?? {}
        const base = String(payload.name || '').replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 60)
        const root = join(libraryDir(), 'Projects')
        mkdirSync(root, { recursive: true })
        let name = base || `montage-${Date.now().toString(36)}`
        let project = join(root, name)
        let i = 2
        while (existsSync(project)) { project = join(root, `${name}-${i}`); i += 1 }
        mkdirSync(join(project, 'assets'), { recursive: true })
        writeFileSync(join(project, 'film.html'), [
          '<!doctype html>',
          '<html><head><meta charset="utf-8">',
          '<meta name="viewport" content="width=1920, height=1080">',
          '<title>' + name + '</title></head>',
          '<body></body></html>',
        ].join('\n'))
        return { project, name: basename(project) }
      } catch (error) { return { error: error instanceof Error ? error.message : String(error) } }
    },
    'openfilm:stageAsset': async (args) => {
      try {
        const payload = args?.[0] ?? {}
        const project = String(payload.project || '')
        const rel = String(payload.rel || '').replace(/\\/g, '/')
        if (!project || !/^assets\/[a-z0-9_][a-z0-9_\-./]*$/i.test(rel) || rel.includes('..')) return { error: 'rel 必须在 assets/ 下且不含 ..' }
        const target = join(project, ...rel.split('/'))
        if (!target.startsWith(join(project, 'assets'))) return { error: 'rel 越界' }
        mkdirSync(dirname(target), { recursive: true })
        if (payload.base64) writeFileSync(target, Buffer.from(String(payload.base64), 'base64'))
        else if (payload.sourcePath) copyFileSync(payload.sourcePath, target)
        else return { error: '需要 sourcePath 或 base64' }
        return { rel }
      } catch (error) { return { error: error instanceof Error ? error.message : String(error) } }
    },
    'openfilm:writeFilm': async (args) => {
      try {
        const payload = args?.[0] ?? {}
        const project = String(payload.project || '')
        const html = String(payload.html || '')
        if (!project || !html) return { error: '参数不合法' }
        if (html.length > 2 * 1024 * 1024) return { error: 'film.html 过大' }
        if (!existsSync(join(project, 'film.html'))) return { error: '不是影片项目（先 createProject）' }
        writeFileSync(join(project, 'film.html'), html)
        return { path: 'film.html' }
      } catch (error) { return { error: error instanceof Error ? error.message : String(error) } }
    },
    // 字幕旁挂（2026-11-07 用户需求：导出项目携带字幕轨）——film.html 严格解析不收
    // 文本元素，OpenFilm 的字幕载体=媒体同目录同名 .vtt（SPEC §Words）；口播整段挂
    // at 不裁剪，SRT cue（wav 自身秒）1:1 抄写零换算。宿主读 srt 转换后写盘。
    'openfilm:stageVttFromSrt': async (args) => {
      try {
        const payload = args?.[0] ?? {}
        const project = String(payload.project || '')
        const rel = String(payload.rel || '').replace(/\\/g, '/')
        const srtPath = String(payload.srtPath || '')
        if (!project || !/^assets\/[a-z0-9_][a-z0-9_\-./]*$/i.test(rel) || rel.includes('..')) return { error: 'rel 必须在 assets/ 下且不含 ..' }
        if (!existsSync(join(project, 'film.html'))) return { error: '不是影片项目（先 createProject）' }
        if (!srtPath || !existsSync(srtPath)) return { error: `srt 不存在：${srtPath || '(空)'}` }
        const vtt = srtToVtt(readFileSync(srtPath, 'utf8'))
        if (!vtt.trim()) return { error: 'srt 无有效字幕行' }
        const target = join(project, ...rel.split('/'))
        if (!target.startsWith(join(project, 'assets'))) return { error: 'rel 越界' }
        mkdirSync(dirname(target), { recursive: true })
        writeFileSync(target, vtt)
        return { rel }
      } catch (error) { return { error: error instanceof Error ? error.message : String(error) } }
    },
    // 渲染成片（2026-11-07 用户需求：有视频剪辑插件时直接出视频）——时间线由调用方
    // 写好后照 film_tools film_render 的口径 spawn vendored CLI render（本机
    // Chromium+ffmpeg，默认超时 15 分钟），mp4 落 film.html 同级同名。
    'openfilm:renderProject': async (args) => {
      try {
        const payload = args?.[0] ?? {}
        const project = String(payload.project || '')
        if (!project || !existsSync(join(project, 'film.html'))) return { error: '不是影片项目（缺 film.html）' }
        const runtime = resolveOpenfilmRuntime({ env: process.env, bundleDir: bundleRoot })
        if (!runtime) { kickOpenfilmProvision(); return { error: 'OpenFilm 运行时未安装：请重装 TinTin 安装包（已后台下载，稍后重试）' } }
        /* 0.5.5: `openfilm film render`(命令行见 studio-runtime renderArgs, 与 film_tools film_render 同口径) */
        const argv = [runtime.cli, ...renderArgs(payload)]
        const started = Date.now()
        const result = await new Promise((resolveFn, rejectFn) => {
          const child = spawn(runtime.node, argv, { cwd: project, env: studioEnv(runtime, process.env), windowsHide: true })
          let stdout = ''
          let stderr = ''
          const timer = setTimeout(() => { try { child.kill() } catch { /* already gone */ } }, Number(payload.timeout_ms) || 900_000)
          child.stdout?.on('data', (chunk) => { stdout += String(chunk); if (stdout.length > 200_000) stdout = stdout.slice(-100_000) })
          child.stderr?.on('data', (chunk) => { stderr += String(chunk); if (stderr.length > 200_000) stderr = stderr.slice(-100_000) })
          child.on('error', (error) => { clearTimeout(timer); rejectFn(error) })
          child.on('close', (code) => {
            clearTimeout(timer)
            if (code === 0) resolveFn({ stdout, stderr })
            else rejectFn(new Error(`openfilm film render 退出码 ${String(code)}：${(stderr || stdout).trim().slice(-600)}`))
          })
        })
        const match = /([^\s"'\\/]+\.mp4)/i.exec(result.stdout) || /([^\s"'\\/]+\.mp4)/i.exec(result.stderr)
        const path = match ? join(project, match[1]) : ''
        return { ok: true, ms: Date.now() - started, ...(path && existsSync(path) ? { path } : {}) }
      } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) } }
    },
    'openfilm:openProject': async (args) => {
      try {
        sync()
        const payload = args?.[0] ?? {}
        const project = String(payload.project || '')
        if (!project || !existsSync(join(project, 'film.html'))) return { error: '不是影片项目' }
        const runtime = resolveOpenfilmRuntime({ env: process.env, bundleDir: bundleRoot })
        if (!runtime) { kickOpenfilmProvision(); return { error: 'OpenFilm 运行时未安装：请重装 TinTin 安装包（已后台下载，稍后重试）' } }
        const env = { ...process.env, OPENFILM_LIBRARY: libraryDir() }
        /* 拉起 Studio 前先有无头壳(2026-12-12):运行时在 45s 启动超时里自己走主源下载,被限速的链路每次都超时 */
        if (!(await ensureStudioBrowser(runtime, env)).ready) return { error: STUDIO_BROWSER_PENDING }
        const run = await startStudio({
          runtime,
          homeDir: homedir(),
          folder: project,
          env,
          openaiCompatUrl: typeof compatUrl === 'function' ? compatUrl() : '',
        })
        return { url: run.url, project: run.project || project }
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) }
      }
    },
    'openfilm:studio': async () => {
      try {
        sync()
        const runtime = resolveOpenfilmRuntime({ env: process.env, bundleDir: bundleRoot })
        if (!runtime) {
          return { error: 'OpenFilm 运行时未安装：请重装 TinTin 安装包（或先运行 node dsh-tintin-bundle/scripts/fetch-openfilm-runtime.mjs）' }
        }
        const env = { ...process.env, OPENFILM_LIBRARY: libraryDir() }
        if (!(await ensureStudioBrowser(runtime, env)).ready) return { error: STUDIO_BROWSER_PENDING }
        const run = await startStudio({
          runtime,
          homeDir: homedir(),
          folder: lastStudioProject(tintinStudioHome()),
          env,
          openaiCompatUrl: typeof compatUrl === 'function' ? compatUrl() : '',
        })
        return { url: run.url, origin: run.origin, project: run.project }
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) }
      }
    },
  }
}
