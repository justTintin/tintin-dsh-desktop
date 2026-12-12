// 影片聊天的持久化通道(desktop:chat:*, 官方 apps/desktop/src/chat-ipc.mjs 的 registerChatIpc 1:1 移植;
// 2026-12-12 随 0.5.5 自 main-hook.ts 迁出并按新语义补全 —— 铁律 4: main-hook 行数只减不增)。
// 存档语义见 film-chat.ts; 一轮的文件快照/比对见 film-turn-changes.ts; 留存与撤销在 Studio 的项目历史
// (film-studio-api.ts 的 turns 面)。0.5.5 的新面: delete(会话的文件进系统回收站)、snapshot 的 recover/session、
// changes 的 agent/session(写入归到谁名下)、undo 交给 Studio、load 给轮次标「可撤销/已撤销」。
import { existsSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import type { IpcMain } from 'electron'
import { filmChat } from './film-chat.ts'
import { fileOf } from './film-model-calls.ts'
import { filmDir } from './film-project-dir.ts'
import { createTurnChangesTracker } from './film-turn-changes.ts'
import type { ProjectFolder, StudioTurns, TurnChangesTracker } from './film-turn-changes.ts'
import type { StudioApi } from './film-studio-api.ts'

type Row = Record<string, any>

export function registerFilmChatIpc(deps: {
  ipcMain: IpcMain
  api: StudioApi
  turns: StudioTurns
  projectFolder: () => Promise<ProjectFolder>
  reveal: (path: string) => void
  trash: (path: string) => Promise<void>
  log: (line: string) => void
}): TurnChangesTracker {
  const { ipcMain, api, trash, log } = deps
  const turnChanges = createTurnChangesTracker({ turns: deps.turns, projectFolder: deps.projectFolder, log })
  /* Studio 有的项目; 路径不在其中时重问一遍(项目是刚打开的) */
  let known = new Set<string>()
  const project = async (path: unknown): Promise<string> => {
    if (typeof path !== 'string' || !path) throw new Error('哪个影片目录?')
    const want = resolve(path)
    if (!known.has(want)) known = new Set((await api.projects()).map((p) => resolve(p.path)))
    if (!known.has(want)) throw new Error("not a project of Studio's")
    return want
  }
  /* 失败记进诊断日志(标签=通道名, 取处理函数的名)后原样抛出, 聊天侧照常收到拒绝。通道名只在注册处写一次、
     写成字面量: check-handoff 的 preload↔main 通道对账逐字面提取 ipcMain.handle, 经变量注册它认不出来。 */
  const guarded = (fn: (payload: Row) => Promise<unknown>) => (_event: unknown, payload: unknown) =>
    fn((payload ?? {}) as Row).catch((error) => {
      log(`desktop:chat:${fn.name}: ${error instanceof Error ? error.message : String(error)}\n`)
      throw error
    })

  ipcMain.handle('desktop:chat:load', guarded(async function load({ project: path }) {
    const dir = await project(path)
    /* Studio 项目历史里留着的轮次随时可撤销; 是哪些由 Studio 说(不长久等, 见 turnChanges.kept) */
    return filmChat.load(dir, await turnChanges.kept(dir))
  }))
  ipcMain.handle('desktop:chat:sessions', guarded(async function sessions({ project: path, sessions, last }) {
    filmChat.saveSessions(await project(path), Array.isArray(sessions) ? sessions : [], typeof last === 'string' ? last : null)
    return { ok: true }
  }))
  ipcMain.handle('desktop:chat:turn', guarded(async function turn({ project: path, turn, items }) {
    filmChat.saveTurn(await project(path), turn ?? {}, Array.isArray(items) ? items : [])
    return { ok: true }
  }))
  /* 删除一个会话: 它的文件逐个进系统回收站(进不去的留在原地并点名), 再从清单与轮次里拿掉 */
  ipcMain.handle('desktop:chat:delete', guarded(async function deleteSession({ project: path, sessionId }) {
    const dir = await project(path)
    const done = await filmChat.deleteSession(dir, String(sessionId ?? ''), trash)
    if (!done.ok) log(`desktop:chat:delete: 回收站没收下的: ${done.failed.join(', ')}\n`)
    return done
  }))
  ipcMain.handle('desktop:chat:ref-image', guarded(async function refImage({ project: path, turnId, n, bytes }) {
    return filmChat.saveRefImage(await project(path), String(turnId ?? ''), Number(n ?? 0), bytes as ArrayBuffer)
  }))
  ipcMain.handle('desktop:chat:attachment', guarded(async function attachment({ project: path, name, bytes }) {
    return filmChat.saveAttachment(await project(path), String(name ?? 'file'), bytes as ArrayBuffer)
  }))
  ipcMain.handle('desktop:chat:paths', guarded(async function paths({ paths }) {
    return filmChat.describePaths(Array.isArray(paths) ? paths.map(String) : [])
  }))
  ipcMain.handle('desktop:chat:unsaved', guarded(async function unsaved({ project: path, except }) {
    return filmChat.unsavedTurns(await project(path), Array.isArray(except) ? except.filter((id): id is string => typeof id === 'string') : [])
  }))
  ipcMain.handle('desktop:chat:log', guarded(async function log({ project: path, turnId, since }) {
    const dir = await project(path)
    const at = since && ['events', 'calls', 'callsFile'].every((key) => Number.isFinite(since[key])) ? since : undefined
    return filmChat.log(dir, String(turnId ?? ''), at)
  }))
  /* 一轮开工时的文件(此后每轮比对); 开工快照里带着它给文件建的链(file-changes.mjs 的 hold) */
  ipcMain.handle('desktop:chat:snapshot', guarded(async function snapshot({ project: path, turnId, recover, session }) {
    const dir = await project(path)
    await turnChanges.begin(dir, String(turnId ?? ''), recover === true, typeof session === 'string' ? session : undefined)
    return { ok: true }
  }))
  ipcMain.handle('desktop:chat:changes', guarded(async function changes({ project: path, turnId, agent, session }) {
    const dir = await project(path)
    return turnChanges.settle(dir, String(turnId ?? ''), { agent, session })
  }))
  /* 撤销一轮: Studio 把它改的文件放回开工前(其后的改动留着); 没留着=gone(聊天侧如实提示) */
  ipcMain.handle('desktop:chat:undo', guarded(async function undo({ project: path, turnId }) {
    return turnChanges.undo(await project(path), String(turnId ?? ''))
  }))
  ipcMain.handle('desktop:chat:reveal', guarded(async function reveal({ project: path, turnId }) {
    const dir = await project(path)
    const file = typeof turnId === 'string' && turnId ? filmDir(dir, 'logs', `${fileOf(turnId)}.jsonl`) : null
    const logs = filmDir(dir, 'logs')
    mkdirSync(logs, { recursive: true })
    deps.reveal(file && existsSync(file) ? file : logs)
    return { ok: true }
  }))
  return turnChanges
}
