// TinTin 影片聊天的持久化(desktop:chat:* 的后端):官方 src/chat-store.mjs 的存储语义
// (每影片一份存档:sessions/last/turns)。存档格式只需被本模块与聊天端经 IPC 往返, 不与官方磁盘格式互通。
// 位置=项目内 Studio 文件夹(0.5.5 起 .openfilm, 见 film-project-dir.ts; 0.4 及之前 .film)。
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileOf } from './film-model-calls.ts'
import { PROJECT_DIR, filmDir } from './film-project-dir.ts'

type Json = Record<string, unknown>
interface SavedTurn { turn: Json; items: unknown[] }
interface ProjectChat { sessions: unknown[]; last: string | null; turns: SavedTurn[] }

const chatPath = (project: string): string => filmDir(project, 'chat.json')
const EMPTY = (): ProjectChat => ({ sessions: [], last: null, turns: [] })

/* 非终态轮次(官方 local-agent-run 的 ACTIVE_STATUSES 口径): 应用被关闭在半路时落盘的状态。
   零内容(未流出任何条目)的这类轮次读档只会显示一条红字「OpenFilm closed while the agent
   was working on this.」, 是纯噪音 —— load 时丢弃, 不再回显(2026-11-04 用户裁决)。 */
const ACTIVE_TURN_STATUSES = new Set(['generating', 'failing', 'canceling'])

function readChat(project: string): ProjectChat {
  try {
    const parsed = JSON.parse(readFileSync(chatPath(project), 'utf8')) as Partial<ProjectChat>
    return {
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      last: typeof parsed.last === 'string' ? parsed.last : null,
      turns: Array.isArray(parsed.turns) ? parsed.turns : [],
    }
  } catch { return EMPTY() }
}

/** 读档视图: 丢弃零内容的非终态轮次(僵尸记录), 只影响读出, 不改写磁盘。 */
function readableTurns(turns: SavedTurn[]): SavedTurn[] {
  return turns.filter(({ turn, items }) =>
    !(ACTIVE_TURN_STATUSES.has(String((turn as { status?: unknown }).status ?? '')) && Array.isArray(items) && items.length === 0))
}

function writeChat(project: string, chat: ProjectChat): void {
  mkdirSync(filmDir(project), { recursive: true })
  const path = chatPath(project)
  const temp = `${path}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify(chat, null, 2)}\n`, 'utf8')
  renameSync(temp, path)
}

const sessionOf = (turn: unknown): string => String((turn as { sessionId?: unknown } | null)?.sessionId ?? '')

/** 一个会话的轮次(存档里 turn.sessionId 归它的), 每轮文件共用的基名(fileOf)。 */
const turnBasesOf = (chat: ProjectChat, sessionId: string): string[] =>
  chat.turns.filter(({ turn }) => sessionOf(turn) === sessionId).map(({ turn }) => String((turn as { id?: unknown }).id ?? ''))
    .filter((id) => id !== '').map(fileOf)

/** 一个会话在磁盘上的文件(官方 conversationFiles 语义, 本存档形态): 它各轮的事件日志与模型请求明细
    (.openfilm/logs/<轮>.jsonl / .model.jsonl)、引用图(.openfilm/refs/<轮>-<n>.jpg)。
    附件不算: 另一条消息可能点名同一个附件路径。 */
function conversationFiles(project: string, sessionId: string): string[] {
  if (typeof sessionId !== 'string' || !sessionId) return []
  const bases = new Set(turnBasesOf(readChat(project), sessionId))
  const files: string[] = []
  if (!bases.size) return files
  const list = (dir: string): string[] => { try { return readdirSync(dir) } catch { return [] } }
  for (const name of list(filmDir(project, 'logs'))) {
    const base = name.endsWith('.model.jsonl') ? name.slice(0, -'.model.jsonl'.length) : name.endsWith('.jsonl') ? name.slice(0, -'.jsonl'.length) : ''
    if (base && bases.has(base)) files.push(join(project, PROJECT_DIR, 'logs', name))
  }
  for (const name of list(filmDir(project, 'refs'))) {
    const ref = /^(.+)-\d+\.jpg$/.exec(name)
    if (ref?.[1] && bases.has(ref[1])) files.push(join(project, PROJECT_DIR, 'refs', name))
  }
  return files
}

export const filmChat = {
  /** 读档; `kept`=Studio 项目历史里留着的轮次(官方 turnsKept): 没撤销过的标 `undoable`, 撤销过的标 `changesUndone`。 */
  load(project: string, kept?: Array<{ turn: string; undone?: boolean }> | null): ProjectChat {
    const chat = readChat(project)
    const turns = readableTurns(chat.turns)
    if (Array.isArray(kept)) {
      const open = new Set(kept.filter((t) => !t.undone).map((t) => t.turn))
      const undone = new Set(kept.filter((t) => t.undone).map((t) => t.turn))
      for (const entry of turns) {
        const id = String((entry.turn as { id?: unknown }).id ?? '')
        if (open.has(id)) entry.turn = { ...entry.turn, undoable: true }
        else if (undone.has(id)) entry.turn = { ...entry.turn, changesUndone: true }
      }
    }
    return { ...chat, turns }
  },
  saveSessions(project: string, sessions: unknown[], last: string | null): void {
    const chat = readChat(project)
    writeChat(project, { ...chat, sessions, last })
  },
  saveTurn(project: string, turn: Json, items: unknown[]): void {
    const chat = readChat(project)
    const id = typeof (turn as { id?: unknown }).id === 'string' ? (turn as { id: string }).id : ''
    const turns = id ? [...chat.turns.filter((t) => (t.turn as { id?: unknown }).id !== id), { turn, items }] : [...chat.turns, { turn, items }]
    writeChat(project, { ...chat, turns })
  },
  /** 删除一个会话(官方 deleteConversation 语义, 0.5.5): 它的文件逐个进系统回收站(`trash`=shell.trashItem,
      进不去的留在原地并点名); 然后把它从清单与轮次里拿掉。聊天侧先问本侧、再覆写清单 —— 所以这里读的是
      磁盘上还带着它的那份。 */
  async deleteSession(project: string, sessionId: string, trash: (path: string) => Promise<void>): Promise<{ ok: boolean; trashed: string[]; failed: string[] }> {
    if (typeof sessionId !== 'string' || !sessionId) throw new Error('要删除哪个会话?')
    const files = conversationFiles(project, sessionId)
    const done = await Promise.all(files.map((file) => Promise.resolve().then(() => trash(file)).then(() => true, () => false)))
    const chat = readChat(project)
    writeChat(project, {
      sessions: chat.sessions.filter((s) => (s as { id?: unknown } | null)?.id !== sessionId),
      last: chat.last === sessionId ? null : chat.last,
      turns: chat.turns.filter(({ turn }) => sessionOf(turn) !== sessionId),
    })
    const failed = files.filter((_, i) => !done[i])
    return { ok: failed.length === 0, trashed: files.filter((_, i) => done[i]), failed }
  },
  /** 一轮的事件日志(.openfilm/logs/<fileOf(turnId)>.jsonl, 由影片智能体桥按 ACP 事件写入)与其
      模型请求明细(<同名>.model.jsonl, film-model-calls 在轮次落定后重建)。0.3 语义:
      since=上次读位次(TurnLogAt: events 字节/calls 字节/callsFile 文件身份) —— 事件只回新增,
      明细按官方 readLog 的偏移增量读(文件被整写则回 whole); 全部无新增回 {same:true}。 */
  log(project: string, turnId: string, since?: { events: number; calls: number; callsFile: number }):
    { file: string; cut: boolean; whole: boolean; events: Array<Record<string, unknown>>; calls: unknown[]; callsWhole: boolean; callsCut: boolean; at: { events: number; calls: number; callsFile: number } } | { same: true } | null {
    const base = fileOf(turnId)
    const file = filmDir(project, 'logs', `${base}.jsonl`)
    if (!existsSync(file)) return null
    const raw = readFileSync(file, 'utf8')
    const parse = (line: string): Record<string, unknown> => {
      try { return JSON.parse(line) as Record<string, unknown> } catch { return { kind: 'raw', line } }
    }
    /* 模型明细: 独立文件, 按字节位增量, ino 作文件身份(整写即换, 读侧回 whole)。 */
    const modelFile = filmDir(project, 'logs', `${base}.model.jsonl`)
    const modelStat = existsSync(modelFile) ? statSync(modelFile) : null
    const at = { events: raw.length, calls: modelStat?.size ?? 0, callsFile: modelStat?.ino ?? 0 }
    const onwardEvents = typeof since?.events === 'number' && since.events >= 0 && since.events <= raw.length
    const onwardCalls = typeof since?.calls === 'number' && since.calls >= 0 && since.calls <= at.calls && since.callsFile === at.callsFile
    if (onwardEvents && since!.events === raw.length && (!modelStat || (onwardCalls && since!.calls === at.calls))) return { same: true }
    const eventsAt = onwardEvents && !(since!.events === 0 && raw.length === 0) ? since!.events : 0
    const wholeEvents = !onwardEvents || eventsAt === 0
    const eventSource = onwardEvents ? raw.slice(eventsAt) : raw
    let events = eventSource.split('\n').filter((line) => line.trim() !== '').map(parse)
    const lines = raw.split('\n').filter((line) => line.trim() !== '')
    const cut = wholeEvents ? lines.length > 200 : false
    if (wholeEvents) events = lines.slice(-200).map(parse)
    const calls: unknown[] = []
    let callsCut = false
    if (modelStat) {
      const from = onwardCalls ? since!.calls : 0
      for (const line of readFileSync(modelFile, 'utf8').slice(from).split('\n')) {
        if (line.trim() === '') continue
        const value = parse(line)
        if ((value as { kind?: unknown }).kind === 'cut') { callsCut = true; continue }
        calls.push(value)
      }
    }
    return { file, cut, whole: wholeEvents, events, calls, callsWhole: !onwardCalls, callsCut, at }
  },
  /** 有日志而聊天记录里尚无对应存档轮的轮次(官方 unsavedTurns 语义): 文件名是净化基名,
      真实 turnId(带冒号)从 prompt 行的 meta.turnId 反解; except 与已存档按净化基名比对。 */
  unsavedTurns(project: string, except: string[]): Array<{ turnId: string; events: Array<Record<string, unknown>> }> {
    const logsDir = filmDir(project, 'logs')
    if (!existsSync(logsDir)) return []
    const skip = new Set(except.map((id) => fileOf(id)))
    const saved = new Set(readChat(project).turns.map((t) => String((t.turn as { id?: unknown }).id ?? '')))
    const out: Array<{ turnId: string; events: Array<Record<string, unknown>> }> = []
    for (const entry of readdirSync(logsDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.jsonl') || entry.name.endsWith('.model.jsonl')) continue
      const base = entry.name.slice(0, -'.jsonl'.length)
      if (skip.has(base) || saved.has(base) || saved.has(base.replace(/-/g, ':'))) continue
      const events: Array<Record<string, unknown>> = []
      for (const line of readFileSync(join(logsDir, entry.name), 'utf8').split('\n')) {
        if (!line.trim()) continue
        try { events.push(JSON.parse(line) as Record<string, unknown>) } catch { events.push({ kind: 'raw', line }) }
      }
      const prompt = events.find((e) => e.kind === 'prompt') as { meta?: { turnId?: unknown } } | undefined
      const turnId = typeof prompt?.meta?.turnId === 'string' ? prompt.meta.turnId : base
      out.push({ turnId, events: events.slice(-400) })
    }
    return out
  },
  saveRefImage(project: string, turnId: string, n: number, bytes: ArrayBuffer): { path: string } {
    const dir = filmDir(project, 'refs')
    mkdirSync(dir, { recursive: true })
    const rel = `${PROJECT_DIR}/refs/${fileOf(turnId)}-${n}.jpg`
    writeFileSync(join(project, rel), Buffer.from(bytes))
    return { path: rel }
  },
  saveAttachment(project: string, name: string, bytes: ArrayBuffer): { path: string } {
    const safe = name.replace(/[\\/:*?"<>|]/g, '-').slice(0, 160)
    const dir = filmDir(project, 'attachments')
    mkdirSync(dir, { recursive: true })
    const rel = `${PROJECT_DIR}/attachments/${safe}`
    writeFileSync(join(project, rel), Buffer.from(bytes))
    return { path: rel }
  },
  describePaths(paths: string[]): Array<{ path: string; folder: boolean; size?: number } | { path: string; error: string }> {
    return paths.map((path) => {
      try {
        const stats = statSync(path)
        return stats.isDirectory() ? { path, folder: true } : { path, folder: false, size: stats.size }
      } catch (error) {
        return { path, error: error instanceof Error ? error.message : String(error) }
      }
    })
  },
}

// ── turn 的文件快照与变更: 已整体迁往 film-turn-changes.ts(官方 file-changes.mjs+chat-ipc 轮次生命周期的
//    1:1 移植, 2026-11-07 用户裁决方案 1; 2026-12-12 随 0.5.5 改为交 Studio 项目历史留存与撤销)——
//    本文件只留聊天存档与落盘面。────────────────────────────────────────────────────────

/** 越界守卫: 影片目录内的相对路径(附件/引用图落盘用). */
export function insideProject(project: string, relativePath: string): string {
  const target = join(project, relativePath)
  if (!target.startsWith(project)) throw new Error('路径越出影片目录')
  return target
}
