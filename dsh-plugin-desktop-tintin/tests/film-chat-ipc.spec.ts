// tests/film-chat-ipc.spec.ts — 影片聊天的持久化通道(desktop:chat:*, 官方 chat-ipc.mjs 的 registerChatIpc 1:1;
// 2026-12-12 随 0.5.5 自 main-hook.ts 迁出)。覆盖通道接线: 项目校验、读档时按 Studio 的项目历史标「可撤销/已撤销」、
// 开工快照→结算→交 Studio 留存→撤销、删除会话、定位日志。
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { IpcMain } from 'electron'
import { registerFilmChatIpc } from '../src/tintin/film-chat-ipc.ts'
import type { StudioTurns } from '../src/tintin/film-turn-changes.ts'
import type { StudioApi } from '../src/tintin/film-studio-api.ts'

type Row = Record<string, any>
const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function harness(kept: Array<{ turn: string; undone?: boolean }> = []) {
  const path = mkdtempSync(join(tmpdir(), 'tintin-chat-ipc-'))
  const bin = `${path}-trash`
  dirs.push(path, bin)
  mkdirSync(bin)
  writeFileSync(join(path, 'film.html'), '<section></section>')
  writeFileSync(join(path, 'title.html'), '<h1>A</h1>')
  const calls = { keep: [] as Array<[string, Row]>, undo: [] as string[], start: [] as Array<[string, string | undefined]>, end: [] as string[], trash: [] as string[], reveal: [] as string[], log: [] as string[] }
  const turns: StudioTurns = {
    keep: async (_dir, turnId, body) => { calls.keep.push([turnId, body]); return { files: body.files.length, own: [] } },
    undo: async (_dir, turnId) => { calls.undo.push(turnId); return { restored: 1, missed: [], kept: [] } },
    list: async () => kept,
    start: async (_dir, turnId, session) => { calls.start.push([turnId, session]) },
    end: async (_dir, turnId) => { calls.end.push(turnId) },
  }
  const api = { projects: async () => [{ id: 'p1', path }], projectApi: async () => '/api/projects/p1', call: async () => ({}) } as unknown as StudioApi
  const handlers = new Map<string, (event: unknown, payload: unknown) => Promise<unknown>>()
  registerFilmChatIpc({
    ipcMain: { handle: (channel: string, fn: (event: unknown, payload: unknown) => Promise<unknown>) => { handlers.set(channel, fn) } } as unknown as IpcMain,
    api,
    turns,
    projectFolder: async () => ({ marks: () => ['film.html'], state: () => [], namesPath: () => false }),
    reveal: (file) => { calls.reveal.push(file) },
    trash: async (file) => { calls.trash.push(file); rmSync(file, { force: true }) },
    log: (line) => { calls.log.push(line) },
  })
  const call = (channel: string, payload: Row) => {
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`no handler: ${channel}`)
    return handler({}, payload)
  }
  return { path, call, calls, handlers }
}

describe('registerFilmChatIpc', () => {
  it('通道齐备(desktop:chat:* 官方清单, 不多不少)', () => {
    const { handlers } = harness()
    expect([...handlers.keys()].sort()).toEqual([
      'desktop:chat:attachment', 'desktop:chat:changes', 'desktop:chat:delete', 'desktop:chat:load', 'desktop:chat:log',
      'desktop:chat:paths', 'desktop:chat:ref-image', 'desktop:chat:reveal', 'desktop:chat:sessions',
      'desktop:chat:snapshot', 'desktop:chat:turn', 'desktop:chat:undo', 'desktop:chat:unsaved',
    ])
  })

  it('项目校验: 不是 Studio 的项目(或没点名)=拒; 失败落日志再抛', async () => {
    const h = harness()
    await expect(h.call('desktop:chat:load', { project: `${h.path}-elsewhere` })).rejects.toThrow("not a project of Studio's")
    await expect(h.call('desktop:chat:load', {})).rejects.toThrow('哪个影片目录?')
    expect(h.calls.log.join('\n')).toContain("desktop:chat:load: not a project of Studio's")
  })

  it('读档: Studio 项目历史里留着的轮次标 undoable, 撤销过的标 changesUndone; 其余不带', async () => {
    const h = harness([{ turn: 'local:a' }, { turn: 'local:b', undone: true }])
    h.call('desktop:chat:turn', { project: h.path, turn: { id: 'local:a', status: 'ready' }, items: [] })
    h.call('desktop:chat:turn', { project: h.path, turn: { id: 'local:b', status: 'ready' }, items: [] })
    h.call('desktop:chat:turn', { project: h.path, turn: { id: 'local:c', status: 'ready' }, items: [] })
    const loaded = await h.call('desktop:chat:load', { project: h.path }) as { turns: Array<{ turn: Row }> }
    expect(loaded.turns.map((t) => [t.turn.id, t.turn.undoable, t.turn.changesUndone])).toEqual([['local:a', true, undefined], ['local:b', undefined, true], ['local:c', undefined, undefined]])
  })

  it('一轮的生命周期: 开工快照(告诉 Studio 开始)→结算(改动交 Studio 留存, 回 undoable)→撤销(转述 Studio 的结果)', async () => {
    const h = harness()
    /* 一段素材(非文本): 开工时在 Studio 文件夹里给它建硬链, 原文件删掉后链还在 */
    writeFileSync(join(h.path, 'shot.mp4'), 'footage')
    await h.call('desktop:chat:snapshot', { project: h.path, turnId: 'local:t1', session: 's-conv' })
    expect(h.calls.start).toEqual([['local:t1', 's-conv']])
    expect(existsSync(join(h.path, '.openfilm', 'cache', 'turn-files', 'local-t1', 'shot.mp4'))).toBe(true)
    writeFileSync(join(h.path, 'title.html'), '<h1>B</h1>')
    rmSync(join(h.path, 'shot.mp4'))
    const found = await h.call('desktop:chat:changes', { project: h.path, turnId: 'local:t1', agent: 'tintin-agent', session: 's-conv' }) as Row
    expect(found.undoable).toBe(true)
    expect(found.files.map((f: Row) => [f.path, f.change])).toEqual([['shot.mp4', 'removed'], ['title.html', 'changed']])
    expect(h.calls.keep).toHaveLength(1)
    expect(h.calls.keep[0]?.[1].files).toMatchObject([{ path: 'shot.mp4', before: { kind: 'held' } }, { path: 'title.html', before: { kind: 'text' } }])
    expect((h.calls.keep[0] as [string, Row])[1]).toMatchObject({ agent: 'tintin-agent', session: 's-conv' })
    expect(h.calls.end).toEqual([])
    expect(await h.call('desktop:chat:undo', { project: h.path, turnId: 'local:t1' })).toEqual({ ok: true, restored: 1, missed: [], kept: [] })
    expect(h.calls.undo).toEqual(['local:t1'])
  })

  it('页面重载后接着这一轮(recover): 沿用开工时的快照; 没开工过就现拍', async () => {
    const h = harness()
    await h.call('desktop:chat:snapshot', { project: h.path, turnId: 't1', recover: true })
    expect(h.calls.start).toEqual([['t1', undefined]])
    /* 会话 id 只收安全的(Studio 把它记进写入日志) */
    await h.call('desktop:chat:snapshot', { project: h.path, turnId: 't2', session: 'bad id/../x' })
    expect(h.calls.start.at(-1)).toEqual(['t2', undefined])
  })

  it('删除会话: 它的文件交给回收站, 清单与轮次里去掉; 回收站没收下的落日志', async () => {
    const h = harness()
    mkdirSync(join(h.path, '.openfilm', 'logs'), { recursive: true })
    writeFileSync(join(h.path, '.openfilm', 'logs', 'local-t1.jsonl'), '{}\n')
    h.call('desktop:chat:sessions', { project: h.path, sessions: [{ id: 's1' }, { id: 's2' }], last: 's1' })
    h.call('desktop:chat:turn', { project: h.path, turn: { id: 'local:t1', sessionId: 's1' }, items: [] })
    const done = await h.call('desktop:chat:delete', { project: h.path, sessionId: 's1' }) as Row
    expect(done.ok).toBe(true)
    expect(done.trashed).toEqual([join(h.path, '.openfilm', 'logs', 'local-t1.jsonl')])
    expect(existsSync(join(h.path, '.openfilm', 'logs', 'local-t1.jsonl'))).toBe(false)
    const after = await h.call('desktop:chat:load', { project: h.path }) as Row
    expect(after.sessions).toEqual([{ id: 's2' }])
    expect(after.last).toBeNull()
    expect(after.turns).toEqual([])
    await expect(h.call('desktop:chat:delete', { project: h.path, sessionId: '' })).rejects.toThrow('要删除哪个会话?')
  })

  it('定位: 点名轮次且它的日志在=该文件; 否则=日志目录(没有就建)', async () => {
    const h = harness()
    await h.call('desktop:chat:reveal', { project: h.path, turnId: 'local:t9' })
    expect(h.calls.reveal).toEqual([join(h.path, '.openfilm', 'logs')])
    expect(existsSync(join(h.path, '.openfilm', 'logs'))).toBe(true)
    writeFileSync(join(h.path, '.openfilm', 'logs', 'local-t9.jsonl'), '{}\n')
    await h.call('desktop:chat:reveal', { project: h.path, turnId: 'local:t9' })
    expect(h.calls.reveal.at(-1)).toBe(join(h.path, '.openfilm', 'logs', 'local-t9.jsonl'))
  })

  it('引用图/附件落在 Studio 文件夹里, 回相对路径; 存档按轮次写', async () => {
    const h = harness()
    const ref = await h.call('desktop:chat:ref-image', { project: h.path, turnId: 'local:abc', n: 2, bytes: new Uint8Array([1, 2]).buffer }) as Row
    expect(ref.path.replace(/\\/g, '/')).toBe('.openfilm/refs/local-abc-2.jpg')
    expect([...readFileSync(join(h.path, '.openfilm', 'refs', 'local-abc-2.jpg'))]).toEqual([1, 2])
    const file = await h.call('desktop:chat:attachment', { project: h.path, name: 'a/b.png', bytes: new Uint8Array([3]).buffer }) as Row
    expect(file.path.replace(/\\/g, '/')).toBe('.openfilm/attachments/a-b.png')
    await h.call('desktop:chat:turn', { project: h.path, turn: { id: 'local:t1' }, items: [{ kind: 'text' }] })
    const saved = JSON.parse(readFileSync(join(h.path, '.openfilm', 'chat.json'), 'utf8')) as Row
    expect(saved.turns).toEqual([{ turn: { id: 'local:t1' }, items: [{ kind: 'text' }] }])
    /* 有日志而没存档的轮次(官方 unsavedTurns 语义): 上面删掉的那份已不在, 这里没有待认领的 */
    expect(await h.call('desktop:chat:unsaved', { project: h.path, except: [] })).toEqual([])
  })
})
