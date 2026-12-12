// 主进程 → Studio 服务端的 HTTP API(官方 apps/desktop/src/main.mjs 的 studioApi/projectApi 与 chat-ipc 的 turns
// 适配器, 1:1 移植; 2026-12-12 随 0.5.5)。0.5.5 起一轮改动的留存与撤销在 Studio 的项目历史里
// (studio/server history-turns.mjs): 桌面端开工时向它的写入日志记一笔(start), 结束时把这一轮改了什么交它
// 留存(keep), 撤销时让它收回(undo)。
// 鉴权=x-studio-key(服务端启动时写进 Studio home 的 run.json); 失败回包带 code('gone'/'dirty'…), 调用方据此分辨。
// TinTin 差异仅一处: 每次调用带超时(官方不带)—— 嵌入式主进程的 IPC 不因服务端不应答而悬住。
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { StudioTurns } from './film-turn-changes.ts'

const ALL_PROJECTS = '/api/projects?all=1'
const CALL_MS = 30_000
const UNDO_MS = 120_000

/** openfilm npm 包的目录(项目文件夹规则的来源, 见 film-turn-changes.ts 的 loadProjectFolder): 随包的在
 *  TINTIN_BIN_DIR 旁(与 openfilmSkillsDir 同款落点), 开发态在 tintin-resources; 都不在=null。 */
export function openfilmPackageDir(moduleDir: string): string | null {
  const candidates = process.env.TINTIN_BIN_DIR ? [join(dirname(process.env.TINTIN_BIN_DIR), 'openfilm', 'node_modules', 'openfilm')] : []
  candidates.push(resolve(moduleDir, '../../tintin-resources/openfilm/node_modules/openfilm'))
  return candidates.find((dir) => existsSync(join(dir, 'package.json'))) ?? null
}

/** Studio 没答应: `code` 是它对这件事的叫法('gone'/'dirty'…), 'down'=连不上。 */
export interface StudioRefusal extends Error { code?: string }

const refusal = (message: string, code?: string): StudioRefusal =>
  Object.assign(new Error(message), code ? { code } : {}) as StudioRefusal

export interface StudioRun { origin: string; key: string; pid: number }

/** Studio home 里的 run.json(服务端监听后写的): 地址与钥匙; 没有或不全=null。 */
export function readStudioRunAt(studioHome: string): StudioRun | null {
  try {
    const raw = JSON.parse(readFileSync(join(studioHome, 'run.json'), 'utf8')) as { origin?: unknown; key?: unknown; pid?: unknown }
    if (typeof raw?.origin !== 'string' || typeof raw?.key !== 'string') return null
    return { origin: raw.origin.replace(/\/+$/, ''), key: String(raw.key), pid: Number(raw.pid) || 0 }
  } catch { return null }
}

export interface StudioApi {
  call<T = Record<string, unknown>>(path: string, method?: string, body?: unknown, timeoutMs?: number): Promise<T>
  /** 影片目录 → Studio 给这个项目的 API 前缀(/api/projects/<id>); 不是 Studio 的项目=code 'gone' */
  projectApi(dir: string): Promise<string>
  /** Studio 的全部项目(含不在列表里的: 时间线等部件项目) */
  projects(): Promise<Array<{ id: string; path: string; name?: string; missing?: boolean }>>
}

export function createStudioApi(studioHome: () => string): StudioApi {
  const call = async <T>(path: string, method = 'GET', body?: unknown, timeoutMs = CALL_MS): Promise<T> => {
    const run = readStudioRunAt(studioHome())
    if (!run) throw refusal('Studio 未运行', 'down')
    let res: Response
    try {
      res = await fetch(`${run.origin}${path}`, {
        method,
        headers: { 'x-studio-key': run.key, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      throw refusal(error instanceof Error ? error.message : String(error), 'down')
    }
    if (!res.ok) {
      const said = await res.json().catch(() => null) as { error?: unknown; code?: unknown } | null
      throw refusal(typeof said?.error === 'string' ? said.error : `Studio answered ${res.status}`, typeof said?.code === 'string' ? said.code : undefined)
    }
    return await res.json() as T
  }
  const projects = async () => {
    const { projects: listed } = await call<{ projects?: unknown }>(ALL_PROJECTS)
    return (Array.isArray(listed) ? listed : []).flatMap((p) => {
      const row = p as { id?: unknown; path?: unknown; name?: unknown; missing?: unknown } | null
      return typeof row?.id === 'string' && typeof row.path === 'string' ? [{ id: row.id, path: row.path, ...(typeof row.name === 'string' ? { name: row.name } : {}), ...(row.missing === true ? { missing: true } : {}) }] : []
    })
  }
  const projectApi = async (dir: string) => {
    const found = (await projects()).find((p) => p.path === dir)
    if (!found) throw refusal('not a project of Studio\'s', 'gone')
    return `/api/projects/${encodeURIComponent(found.id)}`
  }
  return { call, projectApi, projects }
}

/** 项目轮次在 Studio 项目历史里的那一面(官方 registerChatIpc 的 `turns`, 1:1): 留存/撤销/列出/开始/结束。 */
export function createStudioTurns(api: StudioApi): StudioTurns {
  /** `/api/projects/<id>/history/turns[/<轮次>[/<动作>]]` */
  const route = async (dir: string, turnId?: string, action = ''): Promise<string> =>
    `${await api.projectApi(dir)}/history/turns${turnId === undefined ? '' : `/${encodeURIComponent(turnId)}${action}`}`
  return {
    keep: async (dir, turnId, body) => api.call(`${await route(dir, turnId)}`, 'POST', body, UNDO_MS),
    undo: async (dir, turnId) => api.call(`${await route(dir, turnId, '/undo')}`, 'POST', undefined, UNDO_MS),
    list: async (dir) => (await api.call<{ turns?: Array<{ turn: string; at?: number; undone?: boolean }> }>(await route(dir))).turns ?? [],
    start: async (dir, turnId, session) => api.call(`${await route(dir, turnId, '/start')}`, 'POST', session ? { session } : {}),
    end: async (dir, turnId) => api.call(`${await route(dir, turnId, '/end')}`, 'POST', {}),
  }
}
