// tests/film-turn-changes.spec.ts — 轮次快照/变更/留存的核心用例。
// 对齐官方 apps/desktop/src/file-changes.test.mjs(2026-12-12 随 0.5.5 重做): 没写不算变更、文本增删改带行、
// 非文本只说变了、Studio 自己的文件夹与隐藏文件夹不读、长变更截断、同时同长度的改写也算变更、开工前的
// 样子交 Studio 留存。撤销自 0.5.5 起是 Studio 的(项目历史 history/turns): 桌面端只管快照、比对与转述。
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { changes, createTurnChangesTracker, holdDir, snapshot, turnBefore } from '../src/tintin/film-turn-changes.ts'
import type { FilmFileChange, StudioTurns } from '../src/tintin/film-turn-changes.ts'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const project = (prefix = 'tintin-turn-'): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

/** 一部有影片、media 素材、声音和一页的影片目录。 */
function filled(): string {
  const dir = project()
  mkdirSync(join(dir, 'media'))
  writeFileSync(join(dir, 'film.html'), '<section><iframe src="title.html"></iframe></section>')
  writeFileSync(join(dir, 'media', 'shot.mp4'), 'footage')
  writeFileSync(join(dir, 'title.html'), '<h1>Title</h1>')
  return dir
}

/** Studio 项目历史的替身: 记下每次留存/撤销/开收, 按需要回话或拒绝。 */
function studio(overrides: Partial<StudioTurns> = {}): { turns: StudioTurns; calls: { keep: Array<[string, unknown]>; undo: string[]; start: Array<[string, string | undefined]>; end: string[] } } {
  const calls = { keep: [] as Array<[string, unknown]>, undo: [] as string[], start: [] as Array<[string, string | undefined]>, end: [] as string[] }
  const turns: StudioTurns = {
    keep: async (_dir, turnId, body) => { calls.keep.push([turnId, body]); return { files: body.files.length, own: [] } },
    undo: async (_dir, turnId) => { calls.undo.push(turnId); return { restored: 1, missed: [], kept: [] } },
    list: async () => [],
    start: async (_dir, turnId, session) => { calls.start.push([turnId, session]) },
    end: async (_dir, turnId) => { calls.end.push(turnId) },
    ...overrides,
  }
  return { turns, calls }
}

describe('changes 变更清单(官方 file-changes.test 同款)', () => {
  it('没写: 没有变更', async () => {
    const dir = project()
    writeFileSync(join(dir, 'film.html'), '<div>\n</div>\n')
    const before = await snapshot(dir)
    expect(await changes(dir, before)).toEqual({ files: [], cut: false })
  })

  it('文本文件新增/修改/删除: 各带行数, 按路径序', async () => {
    const dir = project()
    writeFileSync(join(dir, 'film.html'), 'a\nb\nc\n')
    writeFileSync(join(dir, 'old.md'), 'one\ntwo\n')
    const before = await snapshot(dir)
    writeFileSync(join(dir, 'film.html'), 'a\nB\nc\nd\n')
    mkdirSync(join(dir, 'pages'))
    writeFileSync(join(dir, 'pages', 'title.html'), '<h1>Hi</h1>\n')
    rmSync(join(dir, 'old.md'))
    const { files } = await changes(dir, before)
    expect(files.map((f) => [f.path, f.change, f.added, f.removed])).toEqual([
      ['film.html', 'changed', 2, 1],
      ['old.md', 'removed', 0, 2],
      ['pages/title.html', 'added', 1, 0],
    ])
    expect(files[0]?.hunks?.[0]?.lines).toEqual([' a', '-b', '+B', ' c', '+d'])
  })

  it('非文本文件只说变了、不带行; 文本文件碰过但内容一样不算变更', async () => {
    const dir = project()
    writeFileSync(join(dir, 'voice.mp3'), Buffer.from([1, 2, 3]))
    writeFileSync(join(dir, 'film.html'), 'same\n')
    const before = await snapshot(dir)
    writeFileSync(join(dir, 'voice.mp3'), Buffer.from([1, 2, 3, 4]))
    writeFileSync(join(dir, 'music.mp3'), Buffer.from([9]))
    writeFileSync(join(dir, 'film.html'), 'same\n')
    utimesSync(join(dir, 'film.html'), new Date(), new Date(Date.now() + 5000))
    const { files } = await changes(dir, before)
    expect(files).toEqual([{ path: 'music.mp3', change: 'added' }, { path: 'voice.mp3', change: 'changed' }])
  })

  it('Studio 自己的文件夹、旧的 .film、隐藏文件夹与 node_modules 都不读', async () => {
    const dir = project()
    const before = await snapshot(dir)
    for (const folder of ['.openfilm', '.film', '.git', 'node_modules']) {
      mkdirSync(join(dir, folder))
      writeFileSync(join(dir, folder, 'x.json'), '{}\n')
    }
    expect((await changes(dir, before)).files).toEqual([])
  })

  it('很长的变更只留前面的行, 并说明截断', async () => {
    const dir = project()
    const before = await snapshot(dir)
    writeFileSync(join(dir, 'long.txt'), Array.from({ length: 1000 }, (_, i) => `line ${i}`).join('\n'))
    const [file] = (await changes(dir, before)).files as [FilmFileChange]
    expect(file.added).toBe(1000)
    expect(file.cut).toBe(true)
    expect(file.hunks?.reduce((n, hunk) => n + hunk.lines.length, 0)).toBe(400)
  })

  it('同一时刻、同一长度的改写仍算可撤销的变更', async () => {
    const dir = project()
    const file = join(dir, 'title.html')
    writeFileSync(file, '<h1>A</h1>')
    const when = new Date('2026-01-01T00:00:00Z')
    utimesSync(file, when, when)
    const before = await snapshot(dir)
    writeFileSync(file, '<h1>B</h1>')
    utimesSync(file, when, when)
    const found = await changes(dir, before)
    expect(found.files.some((f) => f.path === 'title.html' && f.change === 'changed')).toBe(true)
  })

  it('被改文件开工前的样子(交 Studio 留存): 文本写进本轮快照目录, 建了链的记大小与时间', async () => {
    const dir = project()
    writeFileSync(join(dir, 'title.html'), '<h1>A</h1>')
    writeFileSync(join(dir, 'shot.mp4'), 'footage')
    const hold = join(dir, '.openfilm', 'cache', 'turn-files', 't1')
    const before = await snapshot(dir, { hold })
    writeFileSync(join(dir, 'title.html'), '<h1>B</h1>')
    rmSync(join(dir, 'shot.mp4'))
    writeFileSync(join(dir, 'end.html'), 'end')
    const found = await changes(dir, before)
    const shot = before.files.get('shot.mp4')
    expect(await turnBefore(before, hold, found.files)).toEqual([
      { path: 'end.html', before: null },
      { path: 'shot.mp4', before: { kind: 'held', size: shot?.size, mtimeMs: shot?.mtimeMs } },
      { path: 'title.html', before: { kind: 'text' } },
    ])
    /* 服务端按同名路径来读: 文本是开工时的样子, 链在原文件删掉后仍在 */
    expect(readFileSync(join(hold, 'title.html'), 'utf8')).toBe('<h1>A</h1>')
    expect(readFileSync(join(hold, 'shot.mp4'), 'utf8')).toBe('footage')
    /* 没有快照目录就无从读起 */
    expect(await turnBefore(before, null, found.files.filter((f) => f.path === 'title.html'))).toEqual([{ path: 'title.html', before: { kind: 'lost' } }])
  })
})

describe('TurnChangesTracker 生命周期(官方 chat-ipc 的 snapshots/settled 两册)', () => {
  it('没变更: 不交留存、收掉写入日志、放开链; 上次启动遗留的链被清', async () => {
    const dir = filled()
    const { turns, calls } = studio()
    const tracker = createTurnChangesTracker({ turns })
    /* 上次启动关在一轮半路留下的链 */
    mkdirSync(join(dir, '.openfilm', 'cache', 'turn-files', 'old'), { recursive: true })
    await tracker.begin(dir, 't1')
    expect(readdirSync(join(dir, '.openfilm', 'cache', 'turn-files'))).toEqual(['t1'])
    const quiet = await tracker.settle(dir, 't1')
    expect(quiet?.undoable).toBeUndefined()
    expect(calls.keep).toEqual([])
    expect(calls.end).toEqual(['t1'])
    await new Promise((done) => setTimeout(done, 80))
    expect(existsSync(holdDir(dir, 't1') as string)).toBe(false)
  })

  it('有变更: 开工前的样子交 Studio 留存并亮撤销; 撤销由 Studio 收回, 结果原样转述', async () => {
    const dir = filled()
    const { turns, calls } = studio()
    const tracker = createTurnChangesTracker({ turns })
    await tracker.begin(dir, 'local:t2', false, 's-conv')
    expect(calls.start).toEqual([['local:t2', 's-conv']])
    rmSync(join(dir, 'media', 'shot.mp4'))
    writeFileSync(join(dir, 'title.html'), '<h1>Another</h1>')
    const found = await tracker.settle(dir, 'local:t2', { agent: 'tintin-agent', session: 's-conv' })
    expect(found?.undoable).toBe(true)
    expect(calls.keep).toHaveLength(1)
    const [keptTurn, body] = calls.keep[0] as [string, { files: Array<{ path: string }>; agent?: string; session?: string }]
    expect(keptTurn).toBe('local:t2')
    expect(body).toMatchObject({ agent: 'tintin-agent', session: 's-conv' })
    expect(body.files.map((f) => f.path)).toEqual(['media/shot.mp4', 'title.html'])
    expect(calls.end).toEqual([])
    expect(await tracker.undo(dir, 'local:t2')).toEqual({ ok: true, restored: 1, missed: [], kept: [] })
    expect(calls.undo).toEqual(['local:t2'])
  })

  it('撤销: Studio 没留着=gone; 其它失败=failed 带原因; 不点名轮次直接拒', async () => {
    const dir = filled()
    const gone = studio({ undo: async () => { throw Object.assign(new Error('not a project of Studio\'s'), { code: 'gone' }) } })
    const tracker = createTurnChangesTracker({ turns: gone.turns })
    expect(await tracker.undo(dir, 't9')).toEqual({ ok: false, code: 'gone' })
    const broken = studio({ undo: async () => { throw new Error('disk full') } })
    const said: string[] = []
    const other = createTurnChangesTracker({ turns: broken.turns, log: (line) => said.push(line) })
    expect(await other.undo(dir, 't9')).toEqual({ ok: false, code: 'failed', error: 'disk full' })
    expect(said.join('\n')).toContain('disk full')
    /* 轮次名不合法的不建快照目录(路径分隔符会把链带到别处) */
    expect(holdDir(dir, 'bad/id')).toBeNull()
  })

  it('Studio 说是别人写的文件不列进这一轮(own: none)', async () => {
    const dir = filled()
    const { turns } = studio({ keep: async (_dir, _turnId, body) => ({ files: body.files.length, own: [{ path: 'title.html', as: 'none' }] }) })
    const tracker = createTurnChangesTracker({ turns })
    await tracker.begin(dir, 't3')
    writeFileSync(join(dir, 'title.html'), '<h1>Another</h1>')
    rmSync(join(dir, 'media', 'shot.mp4'))
    const found = await tracker.settle(dir, 't3')
    expect(found?.files.map((f) => f.path)).toEqual(['media/shot.mp4'])
    expect(found?.undoable).toBe(true)
  })

  it('页面重载后接着这一轮(recover): 沿用它开工时的快照, 不重拍', async () => {
    const dir = filled()
    const { turns, calls } = studio()
    const tracker = createTurnChangesTracker({ turns })
    await tracker.begin(dir, 't4')
    writeFileSync(join(dir, 'title.html'), '<h1>B</h1>')
    await tracker.settle(dir, 't4')
    /* 重载: 文件回到了开工时的样子, 再改一次 —— recover 的快照仍是最初那一份 */
    writeFileSync(join(dir, 'title.html'), '<h1>Title</h1>')
    await tracker.begin(dir, 't4', true)
    expect(calls.start).toHaveLength(2)
    writeFileSync(join(dir, 'title.html'), '<h1>C</h1>')
    const again = await tracker.settle(dir, 't4')
    expect(again?.files.map((f) => f.path)).toEqual(['title.html'])
    expect(calls.keep).toHaveLength(2)
  })

  it('Studio 留下的轮次: 读得到就列出(带 undone), 读不到或超时=null', async () => {
    const dir = filled()
    const listed = studio({ list: async () => [{ turn: 'a', undone: true }, { turn: 'b' }] })
    expect(await createTurnChangesTracker({ turns: listed.turns }).kept(dir)).toEqual([{ turn: 'a', undone: true }, { turn: 'b' }])
    const down = studio({ list: async () => { throw new Error('Studio 未运行') } })
    expect(await createTurnChangesTracker({ turns: down.turns }).kept(dir)).toBeNull()
    const slow = studio({ list: () => new Promise((done) => setTimeout(() => done([{ turn: 'late' }]), 4000)) })
    expect(await createTurnChangesTracker({ turns: slow.turns }).kept(dir)).toBeNull()
  })
})
