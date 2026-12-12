// tests/film-conversations.spec.ts — 会话管理通道(desktop:conversations:*, 0.5.5)。
// navigationSessions/forkConversation 对齐上游 apps/desktop/src 的 session-navigation.test.mjs 与
// conversation-fork.test.mjs(TinTin 的单视图壳没有别的页面的实时状态, 不带 state); 通道部分按 TinTin 的读盘/写盘语义。
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { IpcMain } from 'electron'
import { filmChat } from '../src/tintin/film-chat.ts'
import { forkConversation, listConversations, navigationSessions, registerFilmConversations } from '../src/tintin/film-conversations.ts'
import type { StudioApi } from '../src/tintin/film-studio-api.ts'

type Row = Record<string, any>
const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('navigationSessions(上游 session-navigation.test 同款)', () => {
  it('侧边栏列说过话的会话, 置顶在前、其余按最近; 新会话发出第一条消息才上列表', () => {
    const sessions = [
      { id: 'new', title: '', updatedAt: '2026-11-23T10:00:00Z', turns: 0 },
      { id: 'old', title: 'Cut the intro', updatedAt: '2026-11-20T10:00:00Z', turns: 3 },
      { id: 'late', title: 'Grade it', updatedAt: '2026-11-22T10:00:00Z', turns: 1 },
      { id: 'pinned', title: 'Notes', updatedAt: '2026-11-01T10:00:00Z', turns: 2, pinned: true },
      { id: 'gone', title: 'Archived', updatedAt: '2026-11-23T11:00:00Z', turns: 5, archived: true },
      { id: 'kept', title: 'An older record', updatedAt: '2026-11-19T10:00:00Z' },
    ]
    const listed = navigationSessions(sessions, 'new')
    expect(listed.current).toBe('new')
    expect(listed.sessions.filter((s) => !s.archived).map((s) => s.id)).toEqual(['pinned', 'late', 'old', 'kept'])
  })

  it('归档的会话带着标记留在列表上; 没归档的不带', () => {
    const listed = navigationSessions([
      { id: 'live', title: 'Cut', updatedAt: '2026-11-22T10:00:00Z', turns: 2 },
      { id: 'gone', title: 'Archived', updatedAt: '2026-11-23T11:00:00Z', turns: 5, archived: true },
      { id: 'empty', title: '', updatedAt: '2026-11-24T11:00:00Z', turns: 0, archived: true },
    ], 'live')
    expect(listed.sessions.map((s) => [s.id, Boolean(s.archived)])).toEqual([['gone', true], ['live', false]])
    expect('archived' in (listed.sessions[1] as Row)).toBe(false)
  })

  it('侧边栏被告知哪些会话未读', () => {
    const list = navigationSessions([{ id: 'a', title: 'A', unread: true, turns: 1 }, { id: 'b', title: 'B', turns: 1 }], 'b')
    expect(list.sessions.map((s) => [s.id, Boolean(s.unread)])).toEqual([['a', true], ['b', false]])
  })
})

describe('forkConversation(上游 conversation-fork.test 同款)', () => {
  it('分叉带着到此为止说过的话, 轮次是各自的副本, 不带原会话的智能体会话; 还在做的这一轮不抄', () => {
    const session = { id: 'a', title: 'Cut', agent: 'claude', agentPrefs: { claude: { model: 'x' } }, agentSessions: { claude: 'abc' }, pinned: true, unread: true, turns: 3 }
    const turns = [
      { turn: { id: 't1', sessionId: 'a', status: 'ready', prompt: 'one' }, items: [{ kind: 'text', text: 'yes' }] },
      { turn: { id: 't2', sessionId: 'b', status: 'ready' }, items: [] },
      { turn: { id: 't3', sessionId: 'a', status: 'generating' }, items: [] },
      { turn: { id: 't4', sessionId: 'a', status: 'error' }, items: [] },
    ]
    const { session: fork, turns: copied } = forkConversation(session, turns as Row[], { id: 's0123456789', title: 'Cut (fork)', now: 'now' })
    expect(fork).toEqual({ agent: 'claude', agentPrefs: { claude: { model: 'x' } }, id: 's0123456789', title: 'Cut (fork)', createdAt: 'now', updatedAt: 'now', turns: 2, forkedFrom: 'a' })
    expect(copied.map((e) => [e.turn.id, e.turn.sessionId, e.turn.forkOf])).toEqual([['t1-f23456789', 's0123456789', 't1'], ['t4-f23456789', 's0123456789', 't4']])
    expect((copied[0] as Row).items).toBe(turns[0]?.items)
    expect(turns[0]?.turn.id).toBe('t1')
    const again = forkConversation({ ...fork } as Row, copied, { id: 'sabcdefghij', title: 'Cut (fork) (fork)', now: 'later' })
    expect(again.turns[0]?.turn.forkOf).toBe('t1')
  })
})

describe('registerFilmConversations(单视图壳: 到主进程的都是别的项目, 一律读盘/写盘)', () => {
  function harness(working: (path: string) => string[] = () => []) {
    const path = mkdtempSync(join(tmpdir(), 'tintin-conversations-'))
    const bin = `${path}-trash`
    dirs.push(path, bin)
    mkdirSync(bin)
    filmChat.saveSessions(path, [
      { id: 'a', title: 'Cut', updatedAt: '2026-11-22T10:00:00Z', turns: 2, agent: 'tintin-agent' },
      { id: 'b', title: 'Grade', updatedAt: '2026-11-20T10:00:00Z', turns: 1 },
    ], 'a')
    filmChat.saveTurn(path, { id: 't1', sessionId: 'a', status: 'ready' }, [{ kind: 'text', text: 'one' }])
    filmChat.saveTurn(path, { id: 't2', sessionId: 'a', status: 'ready' }, [])
    filmChat.saveTurn(path, { id: 't3', sessionId: 'b', status: 'ready' }, [])
    const handlers = new Map<string, (event: unknown, payload: unknown) => Promise<unknown>>()
    const told: string[] = []
    const logs: string[] = []
    const api = { projects: async () => [{ id: 'p1', path }, { id: 'gone', path: `${path}-missing`, missing: true }] } as unknown as StudioApi
    registerFilmConversations({
      ipcMain: { handle: (channel: string, fn: (event: unknown, payload: unknown) => Promise<unknown>) => { handlers.set(channel, fn) } } as unknown as IpcMain,
      api,
      working: () => working(path),
      trash: async (file) => { renameSync(file, join(bin, file.split(/[\\/]/).pop() as string)) },
      told: (projectId) => { told.push(projectId) },
      log: (line) => { logs.push(line) },
    })
    const call = (channel: string, payload: Row) => {
      const handler = handlers.get(channel)
      if (!handler) throw new Error(`no handler: ${channel}`)
      return handler({}, payload)
    }
    return { path, bin, call, told, logs, handlers }
  }

  it('list / list-many: 盘上的会话与最近一次打开的; 读不出清单的项目不列; 不在 Studio 的项目=报错', async () => {
    const h = harness()
    expect(await h.call('desktop:conversations:list', { projectId: 'p1' })).toEqual({ current: 'a', sessions: [{ id: 'a', title: 'Cut', pinned: false, updatedAt: '2026-11-22T10:00:00Z' }, { id: 'b', title: 'Grade', pinned: false, updatedAt: '2026-11-20T10:00:00Z' }] })
    const many = await h.call('desktop:conversations:list-many', { projectIds: ['p1', 'gone', 'nope'] }) as Row
    expect(Object.keys(many)).toEqual(['p1'])
    expect((many.p1 as Row).sessions).toHaveLength(2)
    expect(await h.call('desktop:conversations:list-many', { projectIds: [] })).toEqual({})
    await expect(h.call('desktop:conversations:list', { projectId: 'nope' })).rejects.toThrow('Project is unavailable.')
    expect(listConversations(`${h.path}-nowhere`)).toEqual({ current: null, sessions: [] })
  })

  it('edit: 改名/置顶/归档/未读写回盘上, 并告诉页面', async () => {
    const h = harness()
    expect(await h.call('desktop:conversations:edit', { projectId: 'p1', sessionId: 'a', edit: { title: '  Cut again  ', pinned: true } })).toBe(true)
    expect(await h.call('desktop:conversations:edit', { projectId: 'p1', sessionId: 'b', edit: { archived: true, unread: true } })).toBe(true)
    const saved = filmChat.load(h.path)
    expect(saved.sessions).toMatchObject([{ id: 'a', title: 'Cut again', pinned: true }, { id: 'b', archived: true, unread: true }])
    expect(saved.last).toBe('a')
    expect(h.told).toEqual(['p1', 'p1'])
    /* 没什么可改的、或会话不在: 如实 false, 不写盘 */
    expect(await h.call('desktop:conversations:edit', { projectId: 'p1', sessionId: 'a', edit: {} })).toBe(false)
    expect(await h.call('desktop:conversations:edit', { projectId: 'p1', sessionId: 'zz', edit: { title: 'x' } })).toBe(false)
    expect(await h.call('desktop:conversations:edit', { projectId: 'p1', sessionId: '', edit: { title: 'x' } })).toBe(false)
  })

  it('edit(fork): 新会话带着到此为止的轮次副本, 不带原会话的智能体会话', async () => {
    const h = harness()
    expect(await h.call('desktop:conversations:edit', { projectId: 'p1', sessionId: 'a', edit: { fork: 'Cut (fork)' } })).toBe(true)
    const saved = filmChat.load(h.path)
    const fork = saved.sessions.find((s) => (s as Row).forkedFrom === 'a') as Row
    expect(fork).toMatchObject({ title: 'Cut (fork)', turns: 2, agent: 'tintin-agent' })
    expect(fork.agentSessions).toBeUndefined()
    expect(saved.turns.filter((t) => (t.turn as Row).sessionId === fork.id).map((t) => (t.turn as Row).forkOf)).toEqual(['t1', 't2'])
    expect(saved.turns.filter((t) => (t.turn as Row).sessionId === 'a')).toHaveLength(2)
  })

  it('edit(delete): 会话的文件进系统回收站, 清单上去掉; 这个目录里还有一轮在跑=不删', async () => {
    const h = harness()
    mkdirSync(join(h.path, '.openfilm', 'logs'))
    writeFileSync(join(h.path, '.openfilm', 'logs', 't1.jsonl'), '{}\n')
    writeFileSync(join(h.path, '.openfilm', 'logs', 't3.jsonl'), '{}\n')
    expect(await h.call('desktop:conversations:edit', { projectId: 'p1', sessionId: 'a', edit: { deleted: true } })).toBe(true)
    expect(filmChat.load(h.path).sessions.map((s) => (s as Row).id)).toEqual(['b'])
    expect(filmChat.load(h.path).last).toBeNull()
    expect(filmChat.load(h.path).turns.map((t) => (t.turn as Row).id)).toEqual(['t3'])
    expect(readdirSync(h.bin)).toEqual(['t1.jsonl'])
    expect(existsSync(join(h.path, '.openfilm', 'logs', 't3.jsonl'))).toBe(true)

    const busy = harness((own) => [own])
    expect(await busy.call('desktop:conversations:edit', { projectId: 'p1', sessionId: 'b', edit: { deleted: true } })).toBe(false)
    expect(filmChat.load(busy.path).sessions.map((s) => (s as Row).id)).toEqual(['a', 'b'])
  })

  it('open: TinTin 没有可切到的别的页面(项目切换由会话框主导) —— 如实 false', async () => {
    const h = harness()
    expect(await h.call('desktop:conversations:open', { projectId: 'p1', sessionId: 'a' })).toBe(false)
    expect([...h.handlers.keys()].sort()).toEqual([
      'desktop:conversations:edit', 'desktop:conversations:list', 'desktop:conversations:list-many', 'desktop:conversations:open',
    ])
  })
})
