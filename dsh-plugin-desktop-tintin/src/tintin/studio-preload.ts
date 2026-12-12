// Preload for the native OpenFilm Studio view (第三行形态, 2026-10-23 用户裁决).
// 所伺服的页面是 TinTin shell 构建(官方 Studio 编辑器 + 官方聊天, 同一页):
//   · shell 页自己的 bridge.ts 组装 `window.openfilmHost`(StudioHost 全契约)与
//     `window.openfilmDesktop`(聊天桥)—— 本 preload 不再暴露迷你 openfilmHost:
//     双 host 会让 Studio 的选中上报走进旧通道, 官方聊天永远收不到(实测)。
//   · 本 preload 只提供 `window.openfilmNative`(页面做不了的系统面): agents 注册表
//     (Settings → Agents), localAgents 会话协议(FilmAgentManager), 影片聊天持久化
//     (desktop:chat:*), 技能清单, 截帧/文件夹/路径。
// 降级: 若伺服的是无 shell 的旧 editor(探测见 main-hook has-shell), 页面以浏览器
// 模式运行, 过渡版聊天列保留 —— 功能减但可用。
import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron'
// A sandboxed preload can only require('electron')/builtins — keep these
// literals in sync with ../openfilm-view-contract.ts (main-process side).
const OPENFILM_AGENT_LIST = 'dsh-desktop:openfilm-agent-list'
const OPENFILM_AGENT_CONNECT = 'dsh-desktop:openfilm-agent-connect'
const OPENFILM_AGENT_DISCONNECT = 'dsh-desktop:openfilm-agent-disconnect'
const OPENFILM_AGENT_SET_SHOWN = 'dsh-desktop:openfilm-agent-set-shown'
const OPENFILM_AGENT_CHANGED = 'dsh-desktop:openfilm-agent-changed'
const OPENFILM_AGENT_LOCAL = 'openfilm:agent:local'
const OPENFILM_AGENT_LOCAL_EVENT = 'openfilm:agent:local-event'

const agentInvoke = (channel: string, payload?: unknown): Promise<unknown> => ipcRenderer.invoke(channel, payload)
const nativeInvoke = (channel: string, payload?: unknown): Promise<unknown> => ipcRenderer.invoke(channel, payload)

// Settings → Agents: Studio re-reads the list whenever the main process says it changed.
const agentListeners = new Set<(agents: unknown[]) => void>()
ipcRenderer.on(OPENFILM_AGENT_CHANGED, (_event, agents: unknown[]) => {
  for (const listener of agentListeners) {
    try { listener(Array.isArray(agents) ? agents : []) } catch { /* a Studio-side listener error must not kill the channel */ }
  }
})

const agentRegistry = {
  list: (): Promise<unknown> => agentInvoke(OPENFILM_AGENT_LIST),
  connect: (id: string): Promise<unknown> => agentInvoke(OPENFILM_AGENT_CONNECT, { id }),
  disconnect: (id: string): Promise<unknown> => agentInvoke(OPENFILM_AGENT_DISCONNECT, { id }),
  setShown: (id: string, shown: boolean): Promise<unknown> => agentInvoke(OPENFILM_AGENT_SET_SHOWN, { id, shown }),
  saveOwnModel: async (): Promise<{ ok: false; error: string }> =>
    ({ ok: false, error: 'TinTin: 模型由服务端提供, 无需自备 key' }),
  removeOwnModel: async (): Promise<{ ok: true }> => ({ ok: true }),
  mcp: async (): Promise<{ filtered: boolean; servers: unknown[] }> => ({ filtered: false, servers: [] }),
  allowMcp: async (): Promise<{ ok: boolean }> => ({ ok: true }),
  skills: async (): Promise<{ filtered: boolean; skills: unknown[] }> => ({ filtered: false, skills: [] }),
  allowSkill: async (): Promise<{ ok: boolean }> => ({ ok: true }),
  onChange: (listener: (agents: unknown[]) => void): (() => void) => {
    if (typeof listener === 'function') agentListeners.add(listener)
    return () => { agentListeners.delete(listener) }
  },
}

const localAgents = {
  list: (): Promise<unknown> => agentInvoke(OPENFILM_AGENT_LOCAL, { op: 'list' }),
  disconnect: (agent: string): Promise<unknown> => agentInvoke(OPENFILM_AGENT_LOCAL, { op: 'disconnect', agent }),
  signIn: async (agent: string): Promise<{ ok: false; error: string }> =>
    ({ ok: false, error: `${agent} 无需登录: 模型由 TinTin 服务端提供` }),
  /* 0.5.5: probe 带 model(按模型探一次选项); steer/cancel 带 turnId(插话归到它自己那一轮名下, 取消别误伤别的轮) */
  probe: (agent: string, model?: string): Promise<unknown> => agentInvoke(OPENFILM_AGENT_LOCAL, { op: 'probe', agent, model }),
  start: (agent: string, cwd: string, resume?: string | null, meta?: unknown): Promise<unknown> =>
    agentInvoke(OPENFILM_AGENT_LOCAL, { op: 'start', agent, cwd, resume, meta }),
  prompt: (key: string, text: string, meta?: unknown, images?: unknown[]): Promise<unknown> =>
    agentInvoke(OPENFILM_AGENT_LOCAL, { op: 'prompt', key, text, meta, images }),
  running: (): Promise<unknown> => agentInvoke(OPENFILM_AGENT_LOCAL, { op: 'running' }),
  ack: (key: string, turnId: string): Promise<unknown> => agentInvoke(OPENFILM_AGENT_LOCAL, { op: 'ack', key, turnId }),
  steer: (key: string, text: string, images?: unknown[], turnId?: string): Promise<unknown> =>
    agentInvoke(OPENFILM_AGENT_LOCAL, { op: 'steer', key, text, images, turnId }),
  /* adopt(0.5.5): 此后没人点名时智能体的写入归哪一轮 —— TinTin 未移植工具级归因, 如实回 ok(见 docs) */
  adopt: async (): Promise<{ ok: boolean }> => ({ ok: true }),
  cancel: (key: string, turnId?: string): Promise<unknown> => agentInvoke(OPENFILM_AGENT_LOCAL, { op: 'cancel', key, turnId }),
  setOption: (key: string, configId: string, value: unknown): Promise<unknown> =>
    agentInvoke(OPENFILM_AGENT_LOCAL, { op: 'setOption', key, configId, value }),
  answerPermission: (key: string, requestId: string, optionId: string | null): Promise<unknown> =>
    agentInvoke(OPENFILM_AGENT_LOCAL, { op: 'answerPermission', key, requestId, optionId }),
  answerQuestion: (key: string, requestId: string, answers: unknown): Promise<unknown> =>
    agentInvoke(OPENFILM_AGENT_LOCAL, { op: 'answerQuestion', key, requestId, answers }),
  close: (key: string): Promise<unknown> => agentInvoke(OPENFILM_AGENT_LOCAL, { op: 'close', key }),
  onEvent: (cb: (event: unknown) => void): (() => void) => {
    const listener = (_event: unknown, event: unknown): void => { try { cb(event) } catch { /* 聊天侧渲染错误不杀通道 */ } }
    ipcRenderer.on(OPENFILM_AGENT_LOCAL_EVENT, listener)
    return () => { ipcRenderer.removeListener(OPENFILM_AGENT_LOCAL_EVENT, listener) }
  },
}

const chat = {
  load: (project: string): Promise<unknown> => nativeInvoke('desktop:chat:load', { project }),
  saveSessions: (project: string, sessions: unknown[], last: string | null): Promise<unknown> =>
    nativeInvoke('desktop:chat:sessions', { project, sessions, last }),
  /* 0.5.5: 删除一个会话(它的日志/明细/引用图进系统回收站, 清单上去掉) */
  deleteSession: (project: string, sessionId: string): Promise<unknown> => nativeInvoke('desktop:chat:delete', { project, sessionId }),
  saveTurn: (project: string, turn: unknown, items: unknown[]): Promise<unknown> =>
    nativeInvoke('desktop:chat:turn', { project, turn, items }),
  /* 0.3 起 since=上次读位次(TurnLogAt), 后端按增量回(见 film-chat.log) */
  log: (project: string, turnId: string, since?: { events: number; calls: number; callsFile: number }): Promise<unknown> =>
    nativeInvoke('desktop:chat:log', { project, turnId, since }),
  reveal: (project: string, turnId?: string): Promise<unknown> => nativeInvoke('desktop:chat:reveal', { project, turnId }),
  saveRefImage: (project: string, turnId: string, n: number, bytes: ArrayBuffer): Promise<unknown> =>
    nativeInvoke('desktop:chat:ref-image', { project, turnId, n, bytes }),
  saveAttachment: (project: string, name: string, bytes: ArrayBuffer): Promise<unknown> =>
    nativeInvoke('desktop:chat:attachment', { project, name, bytes }),
  describePaths: (paths: string[]): Promise<unknown> => nativeInvoke('desktop:chat:paths', { paths }),
  unsaved: (project: string, except?: string[]): Promise<unknown> => nativeInvoke('desktop:chat:unsaved', { project, except }),
  /* 0.5.5: 开工快照(recover=页面重载后接着这一轮, 沿用它开工时的快照; session=它所在的会话) */
  snapshot: (project: string, turnId: string, recover?: boolean, session?: string): Promise<unknown> =>
    nativeInvoke('desktop:chat:snapshot', { project, turnId, recover, session }),
  /* 0.5.5: 一轮改了什么 —— 有改动就交 Studio 项目历史留存, 回 undoable; by=归到哪个智能体/会话名下 */
  changes: (project: string, turnId: string, by?: { agent?: string; session?: string }): Promise<unknown> =>
    nativeInvoke('desktop:chat:changes', { project, turnId, agent: by?.agent, session: by?.session }),
  /* 撤销一轮: 0.5.5 起由 Studio 项目历史收回它改的文件(其后的改动留着); 没留着={ok:false, code:'gone'} */
  undo: (project: string, turnId: string): Promise<unknown> => nativeInvoke('desktop:chat:undo', { project, turnId }),
}

/* 会话管理(0.5.5, 官方 preload 的 conversations 面; 后端 film-conversations.ts)。单视图壳: 当前项目的会话由
   壳桥在页内应答, 到主进程的都是别的项目(读盘/写盘); open 在 TinTin 无处可切, 如实回 false。 */
const conversations = {
  list: (projectId: string): Promise<unknown> => nativeInvoke('desktop:conversations:list', { projectId }),
  listMany: (projectIds: string[]): Promise<unknown> => nativeInvoke('desktop:conversations:list-many', { projectIds }),
  open: (projectId: string, sessionId: string | null, message?: string): Promise<unknown> =>
    nativeInvoke('desktop:conversations:open', { projectId, sessionId, ...(message ? { message } : {}) }),
  onSelect: (_cb: (request: unknown) => void): (() => void) => () => {},
  edit: (projectId: string, sessionId: string, edit: unknown): Promise<unknown> =>
    nativeInvoke('desktop:conversations:edit', { projectId, sessionId, edit }),
  onEdit: (_cb: (request: unknown) => void): (() => void) => () => {},
  /* 页面把它当前的会话清单告诉主进程(官方给别的标签页用; TinTin 只有一页, 收下即可) */
  publish: (projectId: string, list: unknown): void => { void ipcRenderer.send('desktop:conversations:publish', { projectId, list }) },
  onChanged: (cb: (change: { projectId: string }) => void): (() => void) => {
    const listener = (_event: unknown, change: unknown): void => {
      try { cb(change as { projectId: string }) } catch { /* 聊天侧渲染错误不杀通道 */ }
    }
    ipcRenderer.on('desktop:conversations:changed', listener)
    return () => { ipcRenderer.removeListener('desktop:conversations:changed', listener) }
  },
}

const skills = {
  list: (project: string, agent: string): Promise<unknown> => nativeInvoke('openfilm:native:skills-list', { project, agent }),
  texts: (project: string, agent: string, names: string[]): Promise<unknown> =>
    nativeInvoke('openfilm:native:skills-texts', { project, agent, names }),
  install: (name: string): Promise<unknown> => nativeInvoke('openfilm:skills:install', { name }),
  remove: (name: string): Promise<unknown> => nativeInvoke('openfilm:skills:remove', { name }),
  allow: async (): Promise<{ ok: boolean }> => ({ ok: true }),
  changed: async (): Promise<{ ok: boolean }> => ({ ok: true }),
  preview: async (): Promise<{ ok: false; error: string }> => ({ ok: false, error: '暂不支持从地址安装技能' }),
  previewFolder: async (): Promise<{ ok: false; cancelled: boolean }> => ({ ok: false, cancelled: true }),
  commit: async (): Promise<{ ok: boolean }> => ({ ok: true }),
  discard: async (): Promise<{ ok: boolean }> => ({ ok: true }),
  reveal: (): Promise<unknown> => nativeInvoke('openfilm:native:skills-reveal'),
}

const noopStop = (): (() => void) => () => {}

/* shell 桥 follow() 的影片目录桥(2026-10-28 修复死链): bridge.ts/tintin-library.ts 读
   `window.tintinFilmDir`, 但此前从未有任何地方赋值 —— follow() 永远提前返回, 项目解析
   只剩 Studio 事件流一条活路。contextBridge 直挂同名键即接通(嵌入页 contextIsolation)。 */
contextBridge.exposeInMainWorld('tintinFilmDir', async (): Promise<string> => {
  try {
    const r = await ipcRenderer.invoke('openfilm:currentProject', {})
    return typeof (r as { project?: unknown } | null)?.project === 'string' ? (r as { project: string }).project : ''
  } catch { return '' }
})

contextBridge.exposeInMainWorld('openfilmNative', {
  platform: 'win32',
  /* 影片目录: shell 桥的 follow() 按目录匹配 Studio 项目(嵌入页不走 /projects 路由) */
  tintinFilmDir: async (): Promise<string> => {
    try {
      const r = await ipcRenderer.invoke('openfilm:currentProject', {})
      return typeof (r as { project?: unknown } | null)?.project === 'string' ? (r as { project: string }).project : ''
    } catch { return '' }
  },
  /* 在线素材库(2026-10-24 用户要求): 主进程代理服务端 /material/*, 页面无 CORS 问题 */
  library: {
    list: (query: unknown): Promise<unknown> => agentInvoke('openfilm:library:list', query),
    download: (payload: unknown): Promise<unknown> => agentInvoke('openfilm:library:download', payload),
  },
  conversations,
  /* 产品库选择(2026-10-24 用户要求): 仿视频流程的选择产品移植 — 搜索/详情代理 */
  products: {
    call: (payload: unknown): Promise<unknown> => agentInvoke('openfilm:products', payload),
  },
  /* 即梦 CLI 技能(视频剪辑技能管理页):状态/设备码登录/独立开关/官方技能安装。
     独立通道,不经 window.tintin(Studio 页无此全局)。 */
  dreamina: {
    call: (payload: unknown): Promise<unknown> => nativeInvoke('openfilm:native:dreamina', payload),
  },
  /* 影片项目媒体文件(2026-11-24 用户报障「返回的视频/图片/音频无法查看、无法下载」):
     聊天变更文件行的媒体产物预览(base64)与另存到电脑;主进程守卫=项目目录内+扩展白名单+64MB */
  projectFile: {
    read: (payload: unknown): Promise<unknown> => nativeInvoke('openfilm:native:project-file-read', payload),
    saveAs: (payload: unknown): Promise<unknown> => nativeInvoke('openfilm:native:project-file-save-as', payload),
  },
  /* 0.4 的连接器面(Studio 设置的 agent 连接器): 集成智能体走 DSH ACP, 不经 connectors ——
     空实现(空列表+如实报错), Studio 的连接器面板显示空态不炸。 */
  connectors: {
    list: async (): Promise<unknown[]> => [],
    connect: async (): Promise<{ ok: false; error: string }> => ({ ok: false, error: 'TinTin: 集成智能体由服务端提供, 无需连接器' }),
    cancel: async (): Promise<{ ok: true }> => ({ ok: true }),
    disconnect: async (): Promise<{ ok: true }> => ({ ok: true }),
    onChange: (): (() => void) => () => {},
  },
  agents: agentRegistry,
  localAgents,
  chat,
  skills,
  async hello() {
    return {
      flavor: 'tintin',
      /* 所伺服的 OpenFilm 运行时版本(随 0.5.5 升级更新; 排查「旧壳」时对得上号) */
      version: '0.5.5',
      ffmpeg: {},
      update: null,
      chatOpen: true,
      chatWidth: 420,
      chatMin: 340,
      studioMin: 640,
      fullScreen: false,
    }
  },
  pathForFile: (file: File): string => {
    /* File 对象不能过 IPC: Electron 的 webUtils 在 preload 内直接解析磁盘路径 */
    try { return webUtils.getPathForFile(file) } catch { return '' }
  },
  revealPath: (path: string): Promise<void> => nativeInvoke('openfilm:native:reveal-path', { path }).then(() => undefined),
  pickFolder: (options?: { title?: string; button?: string; at?: string; defaultPath?: string }): Promise<string | null> =>
    nativeInvoke('openfilm:native:pick-folder', options ?? {}).then((r) => (typeof r === 'string' ? r : null)),
  /* 0.5.5: 媒体面板/素材库「导入」—— 一次选多个文件(取消=空数组) */
  pickFiles: (options?: { title?: string; button?: string }): Promise<string[]> =>
    nativeInvoke('openfilm:native:pick-files', options ?? {}).then((r) => (Array.isArray(r) ? r.map(String) : [])),
  /* 页面缩放(0.5.5): 顶栏据此给窗口按钮留位。TinTin 的 Studio 页在嵌入视图里, 窗口按钮由宿主标题条画 ——
     缩放变了无需通知主进程(zoomed 空操作)。 */
  zoomFactor: (): number => webFrame.getZoomFactor(),
  zoomed: (): void => {},
  /* 系统浏览器外开(2026-11-19 即梦登录事故):Studio 视图 window.open 恒 deny,
      页面(含同源 iframe)须经此通道打开外部授权/文档链接;主进程只放行 https/http */
  openExternal: (url: string): Promise<void> =>
    nativeInvoke('openfilm:native:open-external', { url }).then((r) => {
      const result = r as { ok?: unknown; error?: unknown } | null
      if (result && result.ok !== true) throw new Error(String(result.error ?? 'openExternal failed'))
    }),
  capture: (rect: { x: number; y: number; width: number; height: number }): Promise<string | null> =>
    nativeInvoke('openfilm:native:capture', rect).then((r) => (typeof r === 'string' ? r : null)),
  prefs: {
    get: (): Promise<unknown> => nativeInvoke('desktop:prefs'),
    set: (next: unknown): Promise<unknown> => nativeInvoke('desktop:prefs:set', next),
    onChange: () => noopStop(),
  },
  saveLayout: () => {},
  setTheme: () => {},
  setLanguage: () => {},
  onFullScreen: () => noopStop(),
  onToggleChat: () => noopStop(),
  onOpenSettings: () => noopStop(),
  onStudioBrowser: () => noopStop(),
  onFfmpeg: () => noopStop(),
  onUpdate: () => noopStop(),
  restartToUpdate: async () => ({ ok: false, error: 'TinTin 桌面的更新走自身通道' }),
  updateState: async () => ({ status: 'off', version: '', channel: 'stable', availableVersion: null, progress: 0, checkedAt: null, error: null }),
  checkForUpdate: async () => null,
})
