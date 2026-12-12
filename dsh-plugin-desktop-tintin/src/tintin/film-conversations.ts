// 会话管理通道(desktop:conversations:*, 官方 apps/desktop/src/main.mjs 的 listConversations/edit 与
// src/session-navigation.mjs、src/conversation-fork.mjs, 1:1 移植; 2026-12-12 随 0.5.5)。
// 官方是多标签: 每个打开的项目一个页面, 侧边栏问「别的项目」的会话时由持有该项目的页面应答, 页面不在才读盘。
// TinTin 是单视图壳: 页面只有这一页, 它的壳桥在页内应答当前项目; 到这里的都是别的项目 —— 一律读盘/写盘
// (官方「页面不在」的那一半)。open(把别的项目切到前台)未移植: TinTin 的项目切换由会话框主导, 如实回 false。
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import type { IpcMain } from 'electron'
import { filmChat } from './film-chat.ts'
import type { StudioApi } from './film-studio-api.ts'

type Row = Record<string, any>
type List = { current: string | null; sessions: Row[] }

export interface FilmConversationsDeps {
  ipcMain: IpcMain
  api: StudioApi
  /** 还在跑的轮次所在的影片目录: 其中一个的会话不删(它的日志还在写) */
  working: () => string[]
  trash: (path: string) => Promise<void>
  /** 改了盘上的清单之后告诉页面(它的侧边栏重新读) */
  told: (projectId: string) => void
  log?: (message: string) => void
}

/* 官方 src/session-navigation.mjs(navigationSessions)1:1: 浮出菜单读会话名与活动日期; 还没说过话的新会话
   不上列表(发出第一条消息才在), 归档的带 `archived` 列出。TinTin 没有别的页面的实时状态, 不带 `state`。 */
export function navigationSessions(sessions: Row[], current: string | null): List {
  return {
    current,
    sessions: sessions.filter((session) => !(typeof session.turns === 'number' && session.turns <= 0)).map((session) => ({
      id: session.id, title: typeof session.title === 'string' ? session.title : '',
      pinned: Boolean(session.pinned), ...(session.unread ? { unread: true } : {}), ...(session.archived ? { archived: true } : {}),
      updatedAt: typeof session.updatedAt === 'string' ? session.updatedAt : '',
    })).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt)),
  }
}

/* 官方 src/conversation-fork.mjs(forkConversation)1:1: 分叉出的会话带着到此为止说过的话, 往后是它自己的。
   轮次是各自 id 的副本(每个记着抄自哪一轮 forkOf), 不带原会话的智能体会话; 还在做的这一轮不抄。 */
const ACTIVE = new Set(['generating', 'failing', 'canceling'])
/** 分叉保留原会话的: 它用的智能体与选项、它的工作台 */
const KEPT = ['agent', 'agentPrefs', 'workbench']
export function forkConversation(session: Row, turns: Row[], fork: { id: string; title: string; now: string }): { session: Row; turns: Row[] } {
  const mark = fork.id.slice(-8)
  const copied = turns
    .filter((entry) => entry?.turn?.sessionId === session.id && !ACTIVE.has(String(entry.turn.status)))
    .map((entry) => ({ ...entry,
      turn: { ...entry.turn, id: `${String(entry.turn.id).slice(0, 100)}-f${mark}`, sessionId: fork.id, forkOf: entry.turn.forkOf ?? entry.turn.id } }))
  const item: Row = {
    ...Object.fromEntries(KEPT.filter((key) => session[key] !== undefined).map((key) => [key, session[key]])),
    id: fork.id, title: fork.title, createdAt: fork.now, updatedAt: fork.now, turns: copied.length, forkedFrom: session.id,
  }
  return { session: item, turns: copied }
}

/** 影片目录上的会话清单与最近一次打开的会话(官方 readSessions 语义; 读不出=空清单)。 */
export function readSessions(project: string): { sessions: Row[]; last: string | null } {
  const { sessions, last } = filmChat.load(project)
  return { sessions: sessions as Row[], last }
}

/** 一个项目在侧边栏上的会话(官方 listConversations 的读盘那一半); 读不出清单=显示为空, 不写盘, 下次再读。 */
export const listConversations = (path: string): List => {
  try {
    const kept = readSessions(path)
    return navigationSessions(kept.sessions, kept.last)
  } catch {
    return { current: null, sessions: [] }
  }
}

export function registerFilmConversations(deps: FilmConversationsDeps): void {
  const { ipcMain, api, working, trash, told, log } = deps
  /* 失败记进诊断日志(标签=通道名, 取处理函数的名)后原样抛出。通道名只在注册处写一次、写成字面量: check-handoff 的
     preload↔main 通道对账逐字面提取 ipcMain.handle, 经变量注册它认不出来。 */
  const guarded = (fn: (payload: Row) => Promise<unknown>) => (_event: unknown, payload: unknown) =>
    fn((payload ?? {}) as Row).catch((error) => {
      log?.(`desktop:conversations:${fn.name}: ${error instanceof Error ? error.message : String(error)}\n`)
      throw error
    })
  const navigationProject = async (projectId: unknown) => {
    const project = (await api.projects()).find((p) => p.id === projectId)
    if (!project || project.missing) throw new Error('Project is unavailable.')
    return project
  }
  ipcMain.handle('desktop:conversations:list', guarded(async function list({ projectId }) {
    return listConversations((await navigationProject(projectId)).path)
  }))
  ipcMain.handle('desktop:conversations:list-many', guarded(async function listMany({ projectIds }) {
    if (!Array.isArray(projectIds) || !projectIds.length) return {}
    const requested = new Set(projectIds.map(String))
    const listed = (await api.projects()).filter((project) => requested.has(project.id) && !project.missing)
    return Object.fromEntries(listed.map((project) => [project.id, listConversations(project.path)]))
  }))
  /* 侧边栏改了一个会话: 删除只是删除(文件进系统回收站, 清单上去掉); 分叉(带新会话的标题)也只是分叉 */
  ipcMain.handle('desktop:conversations:edit', guarded(async function edit({ projectId, sessionId, edit: asked }) {
    if (typeof sessionId !== 'string' || !sessionId || !asked || typeof asked !== 'object') return false
    const change: Row = asked.deleted === true ? { deleted: true }
      : typeof asked.fork === 'string' && asked.fork.trim() ? { fork: asked.fork.trim().slice(0, 200) } : {
        ...(typeof asked.title === 'string' && asked.title.trim() ? { title: asked.title.trim().slice(0, 200) } : {}),
        ...(typeof asked.pinned === 'boolean' ? { pinned: asked.pinned } : {}),
        ...(typeof asked.archived === 'boolean' ? { archived: asked.archived } : {}),
        ...(typeof asked.unread === 'boolean' ? { unread: asked.unread } : {}),
      }
    if (!Object.keys(change).length) return false
    const project = await navigationProject(projectId)
    const kept = readSessions(project.path)
    if (!kept.sessions.some((session) => session.id === sessionId)) return false
    if (change.deleted) {
      /* 这个目录里可能还有一轮在跑(它的页面刚关), 正是这个会话的, 日志还在写 */
      const norm = (p: string) => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p))
      if (working().some((folder) => norm(folder) === norm(project.path))) return false
      const done = await filmChat.deleteSession(project.path, sessionId, trash)
      if (!done.ok) log?.(`desktop:conversations:edit: not taken by the trash: ${done.failed.join(', ')}\n`)
      told(project.id)
      return true
    }
    if (typeof change.fork === 'string') {
      const chat = filmChat.load(project.path)
      const session = (chat.sessions as Row[]).find((one) => one.id === sessionId)
      const forked = forkConversation(session ?? { id: sessionId }, chat.turns as unknown as Row[], {
        id: `s${Date.now().toString(36)}${randomBytes(3).toString('hex')}`, title: change.fork, now: new Date().toISOString(),
      })
      for (const entry of forked.turns) filmChat.saveTurn(project.path, entry.turn as Row, Array.isArray(entry.items) ? entry.items : [])
      filmChat.saveSessions(project.path, [forked.session, ...(chat.sessions as Row[])], chat.last)
      told(project.id)
      return true
    }
    filmChat.saveSessions(project.path, kept.sessions.map((session) => session.id === sessionId ? { ...session, ...change } : session), kept.last)
    told(project.id)
    return true
  }))
  /* TinTin: 没有可切到的别的页面(项目切换由会话框主导) —— 如实回 false, 与官方「没有标签页」同值 */
  ipcMain.handle('desktop:conversations:open', () => Promise.resolve(false))
}
