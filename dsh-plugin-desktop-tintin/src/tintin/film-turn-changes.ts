// 影片轮次的文件快照与变更: 官方 apps/desktop/src/file-changes.mjs + chat-ipc.mjs 轮次生命周期的 1:1 移植
// (0.3 语义 2026-11-07 用户裁决方案 1; 2026-12-12 随上游 0.4.0→0.5.5 按新版重做)。
// 一轮开工时给项目拍快照: 文本文件(按扩展名)整读在册, 其余文件(媒体/大文件)hard link 进
// <Studio 文件夹>/cache/turn-files/<turnId>(不占磁盘、原文件删除后链仍在), 插件打开的文件(影片 film.html、
// 画板)整读到 32MB; 插件留在 Studio 文件夹里的状态(画板的 boards)也入册(`kept`)。
// 结算时比对出变更, 把「每个被改文件开工前的样子」交给 Studio(项目历史 history/turns 留存)——
// 0.5.5 起撤销是 Studio 的: 随时可撤、重启后仍可、保留其后的改动; 桌面端不再自己回滚
// (0.4 的 undoTurn 随上游退役)。快照目录必须在 <项目>/.openfilm/cache/turn-files: 服务端按同名路径读它。
import { link, lstat, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { readdirSync, readFileSync } from 'node:fs'
import { structuredPatch } from 'diff'
import { dirname, join, relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { PROJECT_DIR, filmDir } from './film-project-dir.ts'

const TEXT = /\.(html?|css|[cm]?js|jsx|tsx?|json|md|txt|srt|vtt|svg|xml|ya?ml|toml|py|sh|csv)$/i
const SKIP = new Set(['node_modules'])
/** 超过此大小的文本文件按普通文件比对(不留全文) */
const TEXT_MAX = 1024 * 1024
/** 超过此数停止遍历: 已读的仍参与比对, 列表标注截断 */
const FILES_MAX = 5000
/** 全文留存的字节预算 */
const KEEP_MAX = 48 * 1024 * 1024
const DEPTH_MAX = 8
/** 每个文件与整轮保留的变更行数上限 */
const LINES_MAX = 400
const TURN_LINES_MAX = 2000
/** 单文件 diff 超时: 放弃后只报「变了」不给行 */
const DIFF_MS = 1500
/** 插件打开的文件(影片、画板)的整读保留上限 */
const MARK_MAX = 32 * 1024 * 1024
/** 开工中与已结算的轮次各保留几份(与官方 chat-ipc 同) */
const SNAPSHOTS_MAX = 8
/** 读档时等 Studio 说出「哪些轮次留着可撤销」至多这么久(官方 TURNS_WAIT_MS) */
export const TURNS_WAIT_MS = 1500

export interface Seen { size: number; mtimeMs: number; text?: string; held?: true }
export interface TurnSnapshot { files: Map<string, Seen>; cut: boolean; kept?: true }
export interface Hunk { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: string[] }
export interface FilmFileChange { path: string; change: 'added' | 'removed' | 'changed'; added?: number; removed?: number; hunks?: Hunk[]; cut?: boolean }
/** 一个被改文件开工前的样子(官方 TurnFile): 留了全文的写进本轮快照目录供 Studio 读; 建了链的记当时的大小与时间;
 *  本轮新建的没有; 没留下任何底子的 lost。 */
export interface TurnFile { path: string; before: { kind: 'text' } | { kind: 'held'; size: number; mtimeMs: number } | { kind: 'lost' } | null }

/** 插件对项目文件的声明(上游 openfilm/kernel/project-folder): `marks`=插件打开的文件(影片 film.html、画板),
 *  整读保留; `state`=插件留在 Studio 文件夹里的状态文件(可带通配); `namesPath`=通配比对。 */
export interface ProjectFolder {
  marks(): string[]
  state(): string[]
  namesPath(pattern: string, path: string): boolean
}
/** openfilm 包读不到时的退路: 0.4 及之前的口径 —— 只认影片 film.html, 不认插件状态文件。 */
const FILM = 'film.html'
const FALLBACK: ProjectFolder = {
  marks: () => [FILM],
  state: () => [],
  namesPath: () => false,
}

/** 从 vendored 的 openfilm 包取项目文件夹的规则(包的 kernel/project-folder; 与服务端读的是同一份插件的 plugin.json)。 */
export async function loadProjectFolder(pkgDir: string | null): Promise<ProjectFolder> {
  if (!pkgDir) return FALLBACK
  try {
    const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')) as { exports?: Record<string, unknown> }
    const target = pkg.exports?.['./kernel/project-folder']
    const conditions = target && typeof target === 'object' ? target as Record<string, unknown> : {}
    const picked = typeof target === 'string' ? target : conditions.default ?? conditions.import
    if (typeof picked !== 'string') return FALLBACK
    const mod = await import(pathToFileURL(join(pkgDir, picked)).href) as {
      projectMarks?: () => string[]
      projectState?: () => string[]
      namesPath?: (pattern: string, path: string) => boolean
    }
    if (typeof mod.projectMarks !== 'function' || typeof mod.projectState !== 'function' || typeof mod.namesPath !== 'function') return FALLBACK
    return { marks: mod.projectMarks, state: mod.projectState, namesPath: mod.namesPath }
  } catch { return FALLBACK }
}

/** 一轮的链所在目录(`hold`): 名字不合法的 turnId 不建(null=无法还原二进制)。Studio 按同名路径读它。 */
export const holdDir = (root: string, turnId: unknown): string | null =>
  typeof turnId === 'string' && /^[\w:-]{1,120}$/.test(turnId)
    ? filmDir(root, 'cache', 'turn-files', turnId.replace(/:/g, '-'))
    : null

/** 放开一轮的链(`hold`): 它删掉的文件从此彻底没了。 */
export const dropHold = (hold: string | null): Promise<void> =>
  hold ? rm(hold, { recursive: true, force: true }).catch(() => undefined) : Promise.resolve()

const codeOf = (error: unknown): string => (error as { code?: unknown } | null)?.code === 'ENOENT' ? 'ENOENT' : 'other'

/** 项目此刻的文件: 每个的大小与时间, 文本文件另有全文。给 `hold` 时其余文件也在那里建链(`held`)。
 *  `kept`: 插件留在 Studio 文件夹里的状态文件也入册(只有它们, 绝不带缓存/凭据/日志; 不跟出文件夹的链)。 */
export async function snapshot(root: string, opts?: { hold?: string | null; kept?: boolean; folder?: ProjectFolder }): Promise<TurnSnapshot> {
  const hold = opts?.hold ?? null
  const withKept = opts?.kept === true
  const folder = opts?.folder ?? FALLBACK
  /* the files plugins open (their marks: film.html, a board), kept whole */
  const marks = new Set(folder.marks())
  const files = new Map<string, Seen>()
  let kept = 0
  let cut = false
  const walk = async (dir: string, depth: number): Promise<void> => {
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (files.size >= FILES_MAX) { cut = true; return }
      if (entry.name.startsWith('.') || SKIP.has(entry.name)) continue
      const abs = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (depth < DEPTH_MAX) await walk(abs, depth + 1)
        else cut = true
        continue
      }
      if (!entry.isFile()) continue
      let info
      try { info = await stat(abs) } catch { continue }
      const seen: Seen = { size: info.size, mtimeMs: info.mtimeMs }
      const path = relative(root, abs).split(sep).join('/')
      if (marks.has(path) ? info.size <= MARK_MAX : TEXT.test(entry.name) && info.size <= TEXT_MAX && kept + info.size <= KEEP_MAX) {
        try { seen.text = await readFile(abs, 'utf8'); kept += info.size } catch { /* 读的半路没了 */ }
      }
      if (hold && seen.text == null) {
        const to = join(hold, ...path.split('/'))
        try { await mkdir(dirname(to), { recursive: true }); await link(abs, to); seen.held = true } catch { /* 此盘无硬链接 */ }
      }
      files.set(path, seen)
    }
  }
  await walk(root, 0)
  /* 插件留在 Studio 文件夹里的状态(画板的 boards)也是项目内容: 只收这些文件; 存文本快照, 原地改写也能撤,
     不依赖同一文件的硬链; 不跟出文件夹的链。 */
  if (withKept) {
    const own = await lstat(join(root, PROJECT_DIR)).catch((e) => { if (codeOf(e) !== 'ENOENT') cut = true; return null })
    if (own && !own.isDirectory()) cut = true
    const paths: string[] = []
    for (const pattern of own?.isDirectory() ? folder.state() : []) {
      const at = pattern.lastIndexOf('/')
      const stateDir = pattern.slice(0, at)
      const name = pattern.slice(at + 1)
      if (/[*?]/.test(stateDir)) continue
      if (!/[*?]/.test(name)) { paths.push(pattern); continue }
      const dirInfo = await lstat(join(root, ...stateDir.split('/'))).catch((e) => { if (codeOf(e) !== 'ENOENT') cut = true; return null })
      if (!dirInfo) continue
      if (!dirInfo.isDirectory()) { cut = true; continue }
      const entries = await readdir(join(root, ...stateDir.split('/')), { withFileTypes: true }).catch(() => { cut = true; return [] })
      for (const e of entries) if (e.isFile() && folder.namesPath(pattern, `${stateDir}/${e.name}`)) paths.push(`${stateDir}/${e.name}`)
    }
    for (const path of paths) {
      const abs = join(root, ...path.split('/'))
      let info
      try { info = await lstat(abs) } catch (e) { if (codeOf(e) !== 'ENOENT') cut = true; continue }
      if (!info.isFile()) { cut = true; continue }
      if (files.size >= FILES_MAX || info.size > MARK_MAX || kept + info.size > KEEP_MAX) { cut = true; continue }
      try {
        const text = await readFile(abs, 'utf8')
        files.set(path, { size: info.size, mtimeMs: info.mtimeMs, text })
        kept += info.size
      } catch { cut = true }
    }
  }
  return { files, cut, ...(withKept ? { kept: true } : {}) }
}

/** 一段文本改动了的行, 每处前后各带三行; diff 超时放弃时为 null。 */
function hunksOf(path: string, before: string, after: string): Hunk[] | null {
  const patch = structuredPatch(path, path, before, after, undefined, undefined, { context: 3, timeout: DIFF_MS })
  return patch ? patch.hunks.map(({ oldStart, oldLines, newStart, newLines, lines }) => ({ oldStart, oldLines, newStart, newLines, lines })) : null
}

/** 只留前 max 行 hunk, 其余丢掉: → [留存的, 是否丢过]。 */
function clip(hunks: Hunk[], max: number): [Hunk[], boolean] {
  const out: Hunk[] = []
  let left = max
  for (const hunk of hunks) {
    if (left <= 0) return [out, true]
    if (hunk.lines.length <= left) { out.push(hunk); left -= hunk.lines.length; continue }
    out.push({ ...hunk, lines: hunk.lines.slice(0, left) })
    return [out, true]
  }
  return [out, false]
}

/** 快照与此刻之间变了什么: 新增/删除/修改, 按路径序(空列表=没变); `cut`=文件夹大到没读全。 */
export async function changes(root: string, before: TurnSnapshot, folder?: ProjectFolder): Promise<{ files: FilmFileChange[]; cut: boolean }> {
  const after = await snapshot(root, { kept: before.kept === true, ...(folder ? { folder } : {}) })
  const paths = [...new Set([...before.files.keys(), ...after.files.keys()])].sort()
  const out: FilmFileChange[] = []
  let lines = TURN_LINES_MAX
  for (const path of paths) {
    const was = before.files.get(path)
    const now = after.files.get(path)
    /* 两端都留了全文的只比全文(同一时刻、同一长度的改写也算变更); 其余(媒体等)才比大小与时间 */
    if (was && now) {
      if (was.text != null && now.text != null) { if (was.text === now.text) continue }
      else if (was.size === now.size && was.mtimeMs === now.mtimeMs) continue
    }
    const change: FilmFileChange['change'] = !was ? 'added' : !now ? 'removed' : 'changed'
    /* 只有两端都是文本(或一端本来没有)才给行 */
    const from = was ? was.text : ''
    const to = now ? now.text : ''
    if (from == null || to == null) { out.push({ path, change }); continue }
    const hunks = hunksOf(path, from, to)
    if (!hunks) { out.push({ path, change }); continue }
    let added = 0
    let removed = 0
    for (const hunk of hunks) for (const line of hunk.lines) { if (line[0] === '+') added += 1; else if (line[0] === '-') removed += 1 }
    if (!added && !removed && change === 'changed') continue
    const [kept, dropped] = clip(hunks, Math.min(LINES_MAX, lines))
    lines -= kept.reduce((n, hunk) => n + hunk.lines.length, 0)
    out.push({ path, change, added, removed, hunks: kept, ...(dropped ? { cut: true } : {}) })
  }
  return { files: out, cut: before.cut || after.cut }
}

/** 一轮的变更里只留它自己的: Studio 留存时把别人同时写的部分剔掉(`own`: 'none'=只有别人改过, 整个不列;
 *  'part'=只留这一轮的改动留下的文本), 聊天里显示的行就只是这一轮的。 */
export function ownChanges(found: { files: FilmFileChange[]; cut: boolean }, own: unknown, before: TurnSnapshot): { files: FilmFileChange[]; cut: boolean } {
  if (!Array.isArray(own) || !own.length) return found
  const said = new Map(own.filter((o) => o && typeof o.path === 'string').map((o) => [o.path, o] as const))
  const files: FilmFileChange[] = []
  for (const file of found.files) {
    const o = said.get(file.path) as { as?: string; text?: string } | undefined
    if (o?.as === 'none') continue
    if (o?.as !== 'part' || typeof o.text !== 'string') { files.push(file); continue }
    const was = before.files.get(file.path)
    const from = was ? was.text : ''
    if (from == null) { files.push(file); continue }
    if (from === o.text) continue
    const hunks = hunksOf(file.path, from, o.text)
    if (!hunks) { files.push({ path: file.path, change: was ? 'changed' : 'added' }); continue }
    let added = 0
    let removed = 0
    for (const hunk of hunks) for (const line of hunk.lines) { if (line[0] === '+') added += 1; else if (line[0] === '-') removed += 1 }
    const [kept, dropped] = clip(hunks, LINES_MAX)
    files.push({ path: file.path, change: was ? 'changed' : 'added', added, removed, hunks: kept, ...(dropped ? { cut: true } : {}) })
  }
  return { ...found, files }
}

/** 一轮改过的每个文件开工前的样子, 按 Studio 留存的形态(TurnFile): 留了全文的写进本轮快照目录里该文件的路径
 *  (Studio 去那里读); 建了链的记当时的大小与时间(原地改写过的文件, 链里是新内容 —— Studio 靠这两项看出来);
 *  本轮新建的没有(before 为 null); 什么都没留下的 lost。 */
export async function turnBefore(before: TurnSnapshot, hold: string | null, files: FilmFileChange[]): Promise<TurnFile[]> {
  const out: TurnFile[] = []
  for (const { path } of files) {
    const was = before.files.get(path)
    if (!was) { out.push({ path, before: null }); continue }
    if (was.text != null && hold) {
      const to = join(hold, ...path.split('/'))
      try {
        await mkdir(dirname(to), { recursive: true })
        await writeFile(to, was.text)
        out.push({ path, before: { kind: 'text' } })
      } catch { out.push({ path, before: { kind: 'lost' } }) }
      continue
    }
    out.push({ path, before: was.held && hold ? { kind: 'held', size: was.size, mtimeMs: was.mtimeMs } : { kind: 'lost' } })
  }
  return out
}

/** Studio 服务端的项目轮次记录(官方 main.mjs 的 turns 适配面, 走 history/turns 路由): 留存、撤销、清单,
 *  与写入日志的开/收(一轮里智能体的工具改了哪些文件 —— 谁写的归谁)。失败抛错, 带 `code`(如 'gone')。 */
export interface StudioTurns {
  keep(dir: string, turnId: string, body: { files: TurnFile[]; agent?: string; session?: string }): Promise<{ files?: number; own?: unknown } | null>
  undo(dir: string, turnId: string): Promise<{ restored: number; missed: string[]; kept: string[]; shared?: string[]; used?: string[] }>
  list(dir: string): Promise<Array<{ turn: string; at?: number; undone?: boolean }>>
  start?(dir: string, turnId: string, session?: string): Promise<unknown>
  end?(dir: string, turnId: string): Promise<unknown>
}

export interface TurnChangesTracker {
  /** 一轮开工: 拍快照(其余文件建链), 顺手放开不属于本轮启动所知的老链; 告诉 Studio 的写入日志这一轮开始了。
   *  `recover`: 接着先前那一轮继续(页面重载/应用重启后) —— 沿用它开工时的快照, 不重拍。 */
  begin(project: string, turnId: string, recover?: boolean, session?: string): Promise<void>
  /** 一轮结算: 与开工快照比对; 有变更且读全了就交 Studio 留存, 回 `undoable: true`。 */
  settle(project: string, turnId: string, by?: { agent?: string; session?: string }): Promise<{ files: FilmFileChange[]; cut: boolean; undoable?: boolean } | null>
  /** 撤销一轮: Studio 把它改的文件放回开工前(保留其后的改动)。没留着=gone。 */
  undo(project: string, turnId: string): Promise<{ ok: true; restored: number; missed: string[]; kept: string[]; shared?: string[]; used?: string[] } | { ok: false; code: 'gone' | 'failed'; error?: string }>
  /** Studio 的项目历史里留着的轮次(读档时给轮次标「可撤销/已撤销」); 等太久或读不到=null(不标)。 */
  kept(project: string): Promise<Array<{ turn: string; undone?: boolean }> | null>
}

/** 轮次生命周期的持有者(官方 chat-ipc 的 snapshots/settled 两册): 开工中一份、已结算的最近几份(供 recover
 *  沿用), 各至多 SNAPSHOTS_MAX 份, 淘汰即放开其链。 */
export function createTurnChangesTracker(o: { turns: StudioTurns; projectFolder?: () => Promise<ProjectFolder>; log?: (message: string) => void }): TurnChangesTracker {
  const log = o.log ?? (() => {})
  const said = (error: unknown): string => error instanceof Error ? error.message : String(error)
  interface Kept { dir: string; taken: TurnSnapshot; hold: string | null }
  const snapshots = new Map<string, Kept>()
  const settled = new Map<string, Kept>()
  const forget = (kept: Map<string, Kept>, turnId: string): void => {
    void dropHold(kept.get(turnId)?.hold ?? null)
    kept.delete(turnId)
  }
  let folder: Promise<ProjectFolder> | null = null
  const folderOf = (): Promise<ProjectFolder> => (folder ??= o.projectFolder?.() ?? Promise.resolve(FALLBACK))
  return {
    async begin(project, turnId, recover, session) {
      const dir = project
      /* 这一轮所在的会话: Studio 替它的智能体写文件时记到这一轮名下(turn-journal) */
      const conversation = typeof session === 'string' && /^[\w:.-]{1,120}$/.test(session) ? session : undefined
      if (recover === true) {
        const again = () => o.turns.start?.(dir, turnId, conversation).catch(() => {})
        if (snapshots.get(turnId)?.dir === dir) { await again(); return }
        const original = settled.get(turnId)
        if (original?.dir === dir) {
          settled.delete(turnId)
          snapshots.set(turnId, original)
          await again()
          return
        }
      }
      const hold = holdDir(dir, turnId)
      /* 上次启动关在一轮半路的链现在没用: 只有本次启动认得的轮次保链 */
      const turnFiles = filmDir(dir, 'cache', 'turn-files')
      const known = new Set([...snapshots.values(), ...settled.values()].map((k) => k.hold))
      let left: string[] = []
      try { left = readdirSync(turnFiles) } catch { /* 没有 */ }
      await Promise.all(left.map((name) => join(turnFiles, name)).filter((p) => !known.has(p)).map(dropHold))
      const taken = await snapshot(dir, { hold, kept: true, folder: await folderOf() })
      forget(snapshots, turnId)
      snapshots.set(turnId, { dir, taken, hold })
      while (snapshots.size > SNAPSHOTS_MAX) forget(snapshots, snapshots.keys().next().value as string)
      /* 从此 Studio 记着谁写了什么(turn-journal), 这一轮的记录就是它自己的改动 */
      await o.turns.start?.(dir, turnId, conversation).catch((e) => log(`Studio 的写入日志没能开始: ${said(e)}`))
    },
    async settle(project, turnId, by) {
      const kept = snapshots.get(turnId)
      snapshots.delete(turnId)
      const ended = () => { void o.turns.end?.(project, turnId).catch(() => {}) }
      if (!kept || kept.dir !== project) { void dropHold(kept?.hold ?? null); ended(); return null }
      let found = await changes(project, kept.taken, await folderOf())
      /* 文件夹大到没读全的永不撤销: 读没到的地方会显得像新增 */
      if (!found.files.length || found.cut) { void dropHold(kept.hold); ended(); return found }
      /* 交给 Studio 按文件开工时的样子留存进项目历史: 随时可撤, 重启后也可; 期间别人(人在 Studio 里、另一个
         会话)写的归别人 —— Studio 只留这一轮自己的, 并说出哪些文件是它自己的 */
      let undoable = false
      try {
        const files = await turnBefore(kept.taken, kept.hold, found.files)
        const record = await o.turns.keep(project, turnId, {
          files,
          ...(typeof by?.agent === 'string' ? { agent: by.agent } : {}),
          ...(typeof by?.session === 'string' ? { session: by.session } : {}),
        })
        found = ownChanges(found, record?.own, kept.taken)
        undoable = found.files.length > 0
      } catch (e) { log(`这一轮没能交给 Studio 留存(不可撤销): ${said(e)}`); ended() }
      forget(settled, turnId)
      settled.set(turnId, kept)
      while (settled.size > SNAPSHOTS_MAX) forget(settled, settled.keys().next().value as string)
      return { ...found, ...(undoable ? { undoable: true } : {}) }
    },
    async undo(project, turnId) {
      if (typeof turnId !== 'string' || !turnId) throw new Error('要撤销哪一轮?')
      try {
        const done = await o.turns.undo(project, turnId)
        forget(settled, turnId)
        return {
          ok: true, restored: done.restored, missed: done.missed, kept: done.kept,
          ...(done.shared?.length ? { shared: done.shared } : {}),
          ...(done.used?.length ? { used: done.used } : {}),
        }
      } catch (e) {
        if ((e as { code?: unknown } | null)?.code === 'gone') return { ok: false, code: 'gone' }
        log(`撤销这一轮失败: ${said(e)}`)
        return { ok: false, code: 'failed', error: said(e) }
      }
    },
    async kept(project) {
      return Promise.race([
        o.turns.list(project).then((turns) => turns.map(({ turn, undone }) => ({ turn, ...(undone ? { undone: true } : {}) }))).catch(() => null),
        new Promise<null>((done) => { setTimeout(() => done(null), TURNS_WAIT_MS).unref?.() }),
      ])
    },
  }
}
