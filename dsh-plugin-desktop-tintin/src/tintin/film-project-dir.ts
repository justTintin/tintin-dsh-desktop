// 影片项目里 Studio 自己的文件夹, 与官方桌面端同位: 0.5 起 `.openfilm`, 0.4 及之前 `.film`。
// TinTin 的聊天存档/日志/引用图/附件/轮次快照都放在这里(官方 chat-store.mjs 同位)。
//
// 2026-12-12 升级 0.4.0→0.5.5 对账: 0.5.5 服务端列项目时会把旧 `.film/` 并入 `.openfilm/`
// (上游 packages/openfilm/src/project-folder.mjs settleEarlierDir: 目标不存在=整目录改名; 存在=逐项
// 合并, 同名以旧文件夹为准)。本侧访问前执行同一算法 —— 两边结果一致, 升级后历史会话不丢;
// 不跟随则服务端搬走 `.film/` 后本侧读不到任何存档。轮次快照目录也必须在这里: 服务端撤销时按
// 同名路径读它(history-turns.mjs turnHold)。
import { existsSync, lstatSync, readdirSync, renameSync, rmSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'

/** Studio 在项目里的文件夹(上游 PROJECT_DIR)。 */
export const PROJECT_DIR = '.openfilm'
/** 0.5 之前的同名文件夹(上游 EARLIER_DIR)。 */
const EARLIER_DIR = '.film'
const settled = new Set<string>()

/** 是否 git 仓库(有 HEAD 文件): 两边都是仓库时不合并, 旧的整份留下(上游 moveInto 同款判定)。 */
const repository = (dir: string): boolean => {
  try { return lstatSync(join(dir, 'HEAD')).isFile() } catch { return false }
}

/** 把 `from` 并入 `to`(上游 moveInto 逐行对应): 目标没有的改名过去; 两边都是目录且都不是仓库=递归;
 * 其余(两边有同名文件/仓库)=以旧的为准, 目标那份让位。 */
function moveInto(from: string, to: string): void {
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const a = join(from, entry.name)
    const b = join(to, entry.name)
    let there = false
    try { lstatSync(b); there = true } catch { there = false }
    if (!there) renameSync(a, b)
    else if (entry.isDirectory() && lstatSync(b).isDirectory() && !repository(a) && !repository(b)) moveInto(a, b)
    else { rmSync(b, { recursive: true, force: true }); renameSync(a, b) }
  }
  rmdirSync(from)
}

/**
 * 旧 `.film/` 存在则并入 `.openfilm/`(每个项目每进程一次; 搬不完下次再搬)。
 * 不存在、或不是目录(某人放了同名文件)=不动。
 */
export function settleEarlierDir(project: string): void {
  if (settled.has(project)) return
  settled.add(project)
  const from = join(project, EARLIER_DIR)
  let earlier
  try { earlier = lstatSync(from) } catch { return }
  if (!earlier.isDirectory()) return
  const to = join(project, PROJECT_DIR)
  try {
    if (!existsSync(to)) renameSync(from, to)
    else moveInto(from, to)
  } catch { settled.delete(project) }
}

/** 项目内 Studio 文件夹下的路径(访问前先做自检搬运)。 */
export function filmDir(project: string, ...parts: string[]): string {
  settleEarlierDir(project)
  return join(project, PROJECT_DIR, ...parts)
}
