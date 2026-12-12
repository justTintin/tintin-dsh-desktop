// tests/film-studio-stop.spec.ts — 退出时收掉 Studio(2026-10-23「退出即净场」): CLI 拉起的 Studio 是监督进程+工作
// 进程两层, 工作进程被收后监督进程一秒内把它原样拉起(2026-12-12 随 0.5.5 升级的无头冒烟实测) —— 所以监督进程
// 在前、整树收, run.json 没记它或它已不在时才收工作进程; pid 复用防护=只收 run.json 记着且还活着的。
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { studioProcesses, stopStudioSync } from '../src/tintin/film-studio-stop.ts'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

const home = (run?: unknown): string => {
  const dir = mkdtempSync(join(tmpdir(), 'tintin-studio-stop-'))
  dirs.push(dir)
  if (run !== undefined) writeFileSync(join(dir, 'run.json'), JSON.stringify(run), 'utf8')
  return dir
}
/** 哪些 pid 算活着(process.kill(pid, 0) 的替身): 测试里不碰真进程 */
const living = (...pids: number[]) => vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
  if (signal === 0) {
    if (!pids.includes(pid)) throw new Error('kill ESRCH')
    return true
  }
  throw new Error('测试里不发信号')
})

describe('studioProcesses(run.json 记着的进程)', () => {
  it('监督进程在前、工作进程在后; 只取正整数且还活着的', () => {
    const isAlive = (pid: number) => pid !== 20
    expect(studioProcesses({ supervisor: 10, pid: 20 }, isAlive)).toEqual([{ name: 'supervisor', pid: 10 }])
    expect(studioProcesses({ supervisor: 10, pid: 11 }, isAlive)).toEqual([{ name: 'supervisor', pid: 10 }, { name: 'pid', pid: 11 }])
    /* 更早的运行时不记 supervisor */
    expect(studioProcesses({ pid: 11 }, isAlive)).toEqual([{ name: 'pid', pid: 11 }])
  })

  it('不是数字、不是整数、不是正数、JSON 里的 null 都不收; 同一个 pid 不记两次', () => {
    const isAlive = () => true
    expect(studioProcesses({ supervisor: '7', pid: 0 }, isAlive)).toEqual([])
    expect(studioProcesses({ supervisor: null, pid: 1.5 }, isAlive)).toEqual([])
    expect(studioProcesses({ supervisor: -3, pid: Number.NaN }, isAlive)).toEqual([])
    expect(studioProcesses({ supervisor: 9, pid: 9 }, isAlive)).toEqual([{ name: 'supervisor', pid: 9 }])
    expect(studioProcesses({}, isAlive)).toEqual([])
  })
})

describe('stopStudioSync', () => {
  it('先收监督进程的树, 再收工作进程的树, 然后清掉 run.json', () => {
    const dir = home({ pid: 4242, supervisor: 1717, origin: 'http://127.0.0.1:4788', key: 'k' })
    living(1717, 4242)
    const kill = vi.fn()
    expect(stopStudioSync(dir, kill)).toEqual([{ name: 'supervisor', pid: 1717 }, { name: 'pid', pid: 4242 }])
    expect(kill.mock.calls).toEqual([[1717], [4242]])
    expect(existsSync(join(dir, 'run.json'))).toBe(false)
  })

  it('run.json 没记监督进程(更早的运行时), 或它已不在: 只收工作进程', () => {
    living(4242)
    const kill = vi.fn()
    expect(stopStudioSync(home({ pid: 4242 }), kill)).toEqual([{ name: 'pid', pid: 4242 }])
    expect(stopStudioSync(home({ pid: 4242, supervisor: 1717 }), kill)).toEqual([{ name: 'pid', pid: 4242 }])
    expect(kill.mock.calls).toEqual([[4242], [4242]])
  })

  it('记着的进程都已不在(陈旧账): 一个都不收, run.json 一并清掉', () => {
    living()
    const kill = vi.fn()
    const dir = home({ pid: 4242, supervisor: 1717 })
    expect(stopStudioSync(dir, kill)).toEqual([])
    expect(kill).not.toHaveBeenCalled()
    expect(existsSync(join(dir, 'run.json'))).toBe(false)
  })

  it('没有 run.json 或它不是 JSON: 无事可做, 文件不动', () => {
    const kill = vi.fn()
    expect(stopStudioSync(home(), kill)).toEqual([])
    const broken = home()
    writeFileSync(join(broken, 'run.json'), 'not json', 'utf8')
    expect(stopStudioSync(broken, kill)).toEqual([])
    expect(readFileSync(join(broken, 'run.json'), 'utf8')).toBe('not json')
    expect(kill).not.toHaveBeenCalled()
  })

  it('活着的判法是 process.kill(pid, 0), 不发任何信号', () => {
    const spy = living(1717)
    expect(studioProcesses({ supervisor: 1717, pid: 5 })).toEqual([{ name: 'supervisor', pid: 1717 }])
    expect(spy.mock.calls).toEqual([[1717, 0], [5, 0]])
  })
})
