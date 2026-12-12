// 退出时收掉 Studio(2026-10-23 用户裁决「退出即净场」; 2026-12-12 随 0.5.5 升级的无头冒烟实测后自 main-hook 抽出)。
// CLI 拉起的 Studio 是两层(运行时 studio/server/main.mjs): 监督进程 + 它的子进程(工作进程 = run.json 的 pid,
// supervisor = 监督进程)。工作进程非正常结束, 监督进程一秒后把它原样拉起(同端口同钥匙, 页面自己重连)——
// 只收工作进程的树, 监督进程还活着就会再生: 实测收掉 pid 的树后, 端口仍被新工作进程监听。所以先收监督进程
// (它的子树含工作进程与全部后代; 与启动对账 reconcileStudioInstance 同序), run.json 没记监督进程(更早的
// 运行时)或它已不在时, 再收工作进程的树。
// pid 来自 Studio 自己写的 run.json, 复用风险趋零; 仍要求正整数且还活着才收(2026-10-24 实测: 裸杀复用 pid
// 直接崩掉主程序)。整树收割(2026-11-12 实机实证: 单 pid 时服务端再生的子进程/服务端拉起的剪映存活成孤儿,
// 工作目录钉死构建目录 → releases 旧目录删不掉): taskkill /T /F 同步执行, process 'exit' 阶段也能跑完。
import { readFileSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

export interface StudioRunPids { pid?: unknown; supervisor?: unknown }
export interface StudioProcess { name: 'supervisor' | 'pid'; pid: number }

/** 结束一个进程连同它的全部后代; 同步, 不抛(它可能刚退出)。 */
const killTree = (pid: number): void => {
  spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
}

const alive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true } catch { return false }
}

/** run.json 记着的进程, 监督进程在前、工作进程在后; 只取正整数且还活着的, 同一个 pid 不记两次。 */
export function studioProcesses(run: StudioRunPids, isAlive: (pid: number) => boolean = alive): StudioProcess[] {
  const out: StudioProcess[] = []
  for (const [name, value] of [['supervisor', run.supervisor], ['pid', run.pid]] as const) {
    if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0 || !isAlive(value)) continue
    if (!out.some((kept) => kept.pid === value)) out.push({ name, pid: value })
  }
  return out
}

/** 收掉 `studioHome` 的 Studio 并清掉它的 run.json; 返回收掉的进程(没有 run.json = 空且不动文件)。 */
export function stopStudioSync(studioHome: string, kill: (pid: number) => void = killTree): StudioProcess[] {
  let run: StudioRunPids
  try { run = JSON.parse(readFileSync(join(studioHome, 'run.json'), 'utf8')) as StudioRunPids } catch { return [] }
  const ended = studioProcesses(run)
  for (const { pid } of ended) kill(pid)
  /* 记着的进程都已不在 = 陈旧账(工作进程正常退出时会自己删, 被结束时留了下来), 一并清掉 */
  rmSync(join(studioHome, 'run.json'), { force: true })
  return ended
}
