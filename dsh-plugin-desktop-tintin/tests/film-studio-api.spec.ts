// tests/film-studio-api.spec.ts — 主进程访问 Studio 服务端的适配层(0.5.5): x-studio-key 鉴权、失败带 code、
// 项目目录 → API 前缀、项目轮次 history/turns 的五条路由(官方 apps/desktop/src/main.mjs 的 studioApi/projectApi
// 与 chat-ipc 的 turns 适配器 1:1; TinTin 差异=每次调用带超时)。
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createStudioApi, createStudioTurns, openfilmPackageDir, readStudioRunAt } from '../src/tintin/film-studio-api.ts'

type Row = Record<string, any>

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  vi.unstubAllGlobals()
})

const home = (run?: unknown): string => {
  const dir = mkdtempSync(join(tmpdir(), 'tintin-studio-api-'))
  dirs.push(dir)
  if (run !== undefined) writeFileSync(join(dir, 'run.json'), JSON.stringify(run), 'utf8')
  return dir
}

describe('run.json(服务端监听后写的地址与钥匙)', () => {
  it('读到 origin(去尾斜杠)/key/pid; 没有文件、不是 JSON、缺 origin 或 key = null', () => {
    expect(readStudioRunAt(home({ origin: 'http://127.0.0.1:4788/', key: 'k1', pid: 4242, supervisor: 7 }))).toEqual({ origin: 'http://127.0.0.1:4788', key: 'k1', pid: 4242 })
    expect(readStudioRunAt(home())).toBeNull()
    const broken = home()
    writeFileSync(join(broken, 'run.json'), 'not json', 'utf8')
    expect(readStudioRunAt(broken)).toBeNull()
    expect(readStudioRunAt(home({ origin: 'http://127.0.0.1:4788', pid: 1 }))).toBeNull()
    expect(readStudioRunAt(home({ key: 'k1' }))).toBeNull()
  })
})

describe('createStudioApi', () => {
  const PROJECTS = [{ id: 'p1', path: 'D:\\films\\one', name: 'One' }, { id: 'p2', path: 'D:\\films\\one\\timelines\\T', missing: true }, { broken: true }]

  it('带上 x-studio-key 发请求, 回 JSON; 有 body 时是 JSON', async () => {
    const api = createStudioApi(() => home({ origin: 'http://127.0.0.1:4788', key: 'k1' }))
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ ok: 1 }), { status: 200 }))
    vi.stubGlobal('fetch', fetcher)
    expect(await api.call('/api/projects?all=1')).toEqual({ ok: 1 })
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('http://127.0.0.1:4788/api/projects?all=1')
    expect(init.method).toBe('GET')
    expect((init.headers as Record<string, string>)['x-studio-key']).toBe('k1')
    expect(init.body).toBeUndefined()
    await api.call('/api/open', 'POST', { path: 'x' })
    const [, post] = fetcher.mock.calls[1] as unknown as [string, RequestInit]
    expect(post.method).toBe('POST')
    expect((post.headers as Record<string, string>)['content-type']).toBe('application/json')
    expect(post.body).toBe(JSON.stringify({ path: 'x' }))
  })

  it('Studio 没答应: 错误带它对这件事的叫法(code), 调用方据此分辨 gone/dirty', async () => {
    const api = createStudioApi(() => home({ origin: 'http://127.0.0.1:4788', key: 'k1' }))
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'not kept', code: 'gone' }), { status: 404 })))
    await expect(api.call('/x')).rejects.toMatchObject({ message: 'not kept', code: 'gone' })
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 500 })))
    await expect(api.call('/x')).rejects.toMatchObject({ message: 'Studio answered 500' })
  })

  it('Studio 没运行(没有 run.json)或连不上: code down', async () => {
    const down = createStudioApi(() => home())
    await expect(down.call('/x')).rejects.toMatchObject({ code: 'down' })
    const up = createStudioApi(() => home({ origin: 'http://127.0.0.1:1', key: 'k1' }))
    await expect(up.call('/x')).rejects.toMatchObject({ code: 'down' })
  })

  it('projects: 全部项目(含不在列表里的); 形状不对的行丢掉', async () => {
    const api = createStudioApi(() => home({ origin: 'http://127.0.0.1:4788', key: 'k1' }))
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ projects: PROJECTS }), { status: 200 })))
    expect(await api.projects()).toEqual([
      { id: 'p1', path: 'D:\\films\\one', name: 'One' },
      { id: 'p2', path: 'D:\\films\\one\\timelines\\T', missing: true },
    ])
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({}), { status: 200 })))
    expect(await api.projects()).toEqual([])
  })

  it('projectApi: 影片目录 → /api/projects/<id>; 不是 Studio 的项目 = gone', async () => {
    const api = createStudioApi(() => home({ origin: 'http://127.0.0.1:4788', key: 'k1' }))
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ projects: PROJECTS }), { status: 200 })))
    expect(await api.projectApi('D:\\films\\one')).toBe('/api/projects/p1')
    await expect(api.projectApi('D:\\films\\elsewhere')).rejects.toMatchObject({ code: 'gone' })
  })
})

describe('createStudioTurns(项目轮次在 Studio 项目历史里的那一面)', () => {
  const ORIGIN = 'http://127.0.0.1:4788'
  const LISTED = [{ id: 'p1', path: 'D:\\films\\one' }]
  /* Studio 的替身: 项目清单 / 轮次清单(GET) / 其余回执 */
  const studioAnswering = (extra: Row = {}) => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => new Response(JSON.stringify(
      String(url).endsWith('/api/projects?all=1') ? { projects: LISTED }
        : init?.method === 'GET' ? { turns: [{ turn: 'local:a', undone: true }, { turn: 'local:b' }], ...extra }
          : { files: 2, own: [], ...extra },
    ), { status: 200 }))
    vi.stubGlobal('fetch', fetcher)
    return fetcher
  }
  function turns() {
    const api = createStudioApi(() => home({ origin: ORIGIN, key: 'k1' }))
    const fetcher = studioAnswering()
    const calls = () => fetcher.mock.calls
      .map(([url, init]) => [String(url), init] as [string, RequestInit | undefined])
      .filter(([url]) => url.includes('/history/turns'))
      .map(([url, init]) => [url.replace(`${ORIGIN}/api/projects/p1/history/turns`, ''), init?.method ?? 'GET', typeof init?.body === 'string' ? init.body : undefined])
    return { calls, studio: createStudioTurns(api) }
  }

  it('五条路由: 留存/撤销/清单/开始/结束, 轮次 id 转义', async () => {
    const { studio, calls } = turns()
    expect(await studio.keep('D:\\films\\one', 'local:a', { files: [{ path: 'a.html', before: null }], agent: 'tintin-agent', session: 's1' })).toEqual({ files: 2, own: [] })
    expect(await studio.undo('D:\\films\\one', 'local:a')).toEqual({ files: 2, own: [] })
    expect(await studio.list('D:\\films\\one')).toEqual([{ turn: 'local:a', undone: true }, { turn: 'local:b' }])
    await studio.start?.('D:\\films\\one', 'local:a', 's1')
    await studio.start?.('D:\\films\\one', 'local:b')
    await studio.end?.('D:\\films\\one', 'local:a')
    expect(calls()).toEqual([
      ['/local%3Aa', 'POST', JSON.stringify({ files: [{ path: 'a.html', before: null }], agent: 'tintin-agent', session: 's1' })],
      ['/local%3Aa/undo', 'POST', undefined],
      ['', 'GET', undefined],
      ['/local%3Aa/start', 'POST', JSON.stringify({ session: 's1' })],
      ['/local%3Ab/start', 'POST', '{}'],
      ['/local%3Aa/end', 'POST', '{}'],
    ])
  })

  it('清单读不回来(没有 turns 字段)=空清单; Studio 没留着=抛带 code 的错', async () => {
    const api = createStudioApi(() => home({ origin: 'http://127.0.0.1:4788', key: 'k1' }))
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(String(url).endsWith('/api/projects?all=1') ? { projects: [{ id: 'p1', path: 'D:\\films\\one' }] } : {}), { status: 200 })))
    expect(await createStudioTurns(api).list('D:\\films\\one')).toEqual([])
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(String(url).endsWith('/api/projects?all=1') ? { projects: [{ id: 'p1', path: 'D:\\films\\one' }] } : { error: 'not kept', code: 'gone' }), { status: url.includes('/history/turns') ? 404 : 200 })))
    await expect(createStudioTurns(api).undo('D:\\films\\one', 'x')).rejects.toMatchObject({ code: 'gone' })
  })
})

describe('openfilmPackageDir(项目文件夹规则的来源: vendored 的 openfilm npm 包)', () => {
  it('开发态候选=tintin-resources/openfilm/node_modules/openfilm; 都不在=null', () => {
    /* 传一个不存在的位置: 找不到包=null(不抛) */
    expect(openfilmPackageDir(join(tmpdir(), 'tintin-nowhere', 'src', 'tintin'))).toBeNull()
    /* 候选的落点与 openfilmSkillsDir 同款 */
    const fake = mkdtempSync(join(tmpdir(), 'tintin-pkg-dir-'))
    dirs.push(fake)
    const pkg = join(fake, 'app.asar', 'tintin-resources', 'openfilm', 'node_modules', 'openfilm')
    mkdirSync(pkg, { recursive: true })
    writeFileSync(join(pkg, 'package.json'), '{}', 'utf8')
    expect(openfilmPackageDir(join(fake, 'app.asar', 'out', 'main-hook.js'))).toBe(pkg)
  })
})
