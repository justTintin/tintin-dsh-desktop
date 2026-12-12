// tests/film-project-dir.spec.ts — 影片项目里 Studio 文件夹的位置与升级搬运(0.5.5: .film → .openfilm)。
// 对齐上游 packages/openfilm/src/project-folder.mjs 的 settleEarlierDir/moveInto 语义(其文档注释逐条):
// 目标不存在=整目录改名; 存在=逐项并入, 两边都有同一个文件以旧文件夹(.film)的为准; 仓库(自带 HEAD)
// 从不与另一个混合, 旧的整份顶替; 搬不完的留着下次再搬; 每个项目每进程看一次。
// TinTin 为什么要跟: 0.5.5 服务端列项目时会做同一件事 —— 本侧若不跟, 服务端把 .film 搬走后聊天存档就读不到了。
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PROJECT_DIR, filmDir, settleEarlierDir } from '../src/tintin/film-project-dir.ts'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const project = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'tintin-project-dir-'))
  dirs.push(dir)
  return dir
}
const put = (root: string, rel: string, text: string): void => {
  mkdirSync(join(root, rel, '..'), { recursive: true })
  writeFileSync(join(root, rel), text)
}
const at = (root: string, rel: string): string => readFileSync(join(root, rel), 'utf8')

describe('Studio 文件夹 .openfilm', () => {
  it('0.4 及之前的 .film/ 整个改名过去: 升级后历史会话原样可读', () => {
    const dir = project()
    put(dir, '.film/chat.json', '{"sessions":[{"id":"s1"}],"last":"s1","turns":[]}')
    put(dir, '.film/logs/t1.jsonl', '{}\n')
    expect(filmDir(dir, 'chat.json')).toBe(join(dir, '.openfilm', 'chat.json'))
    expect(existsSync(join(dir, '.film'))).toBe(false)
    expect(at(dir, '.openfilm/chat.json')).toContain('"s1"')
    expect(at(dir, '.openfilm/logs/t1.jsonl')).toBe('{}\n')
  })

  it('两边都有: 目标没有的搬过去; 同名文件以旧文件夹的为准; 两边都是普通目录=递归并入', () => {
    const dir = project()
    /* .film: 旧存档(会话 s1)、一份日志、canvas 里的旧画板 */
    put(dir, '.film/chat.json', 'old chat')
    put(dir, '.film/logs/old.jsonl', 'old log')
    put(dir, '.film/canvas/board.json', 'old board')
    /* .openfilm: 服务端已开始写的新东西 */
    put(dir, '.openfilm/id', 'p1')
    put(dir, '.openfilm/chat.json', 'new chat')
    put(dir, '.openfilm/canvas/other.json', 'other')
    settleEarlierDir(dir)
    expect(existsSync(join(dir, '.film'))).toBe(false)
    expect(at(dir, '.openfilm/chat.json')).toBe('old chat')
    expect(at(dir, '.openfilm/id')).toBe('p1')
    expect(at(dir, '.openfilm/logs/old.jsonl')).toBe('old log')
    expect(at(dir, '.openfilm/canvas/board.json')).toBe('old board')
    expect(at(dir, '.openfilm/canvas/other.json')).toBe('other')
  })

  it('两边都是仓库(自带 HEAD): 旧的整份顶替, 不与新的混合', () => {
    const dir = project()
    put(dir, '.film/history/HEAD', 'old')
    put(dir, '.film/history/objects/a', 'old object')
    put(dir, '.openfilm/history/HEAD', 'new')
    put(dir, '.openfilm/history/objects/b', 'new object')
    settleEarlierDir(dir)
    expect(readdirSync(join(dir, '.openfilm', 'history', 'objects'))).toEqual(['a'])
    expect(at(dir, '.openfilm/history/HEAD')).toBe('old')
  })

  it('没有 .film、或它不是文件夹(有人放了同名文件): 不动', () => {
    const clean = project()
    settleEarlierDir(clean)
    expect(existsSync(join(clean, PROJECT_DIR))).toBe(false)
    expect(filmDir(clean, 'chat.json')).toBe(join(clean, PROJECT_DIR, 'chat.json'))
    const odd = project()
    put(odd, '.film', 'a file, not a folder')
    settleEarlierDir(odd)
    expect(at(odd, '.film')).toBe('a file, not a folder')
  })

  it('搬不完的留着, 下次再搬(目标被一个同名文件占着时)', () => {
    const dir = project()
    put(dir, '.film/chat.json', 'old chat')
    put(dir, '.openfilm', 'in the way')
    settleEarlierDir(dir)
    expect(existsSync(join(dir, '.film', 'chat.json'))).toBe(true)
    rmSync(join(dir, '.openfilm'))
    expect(at(dir, filmDir(dir, 'chat.json').slice(dir.length + 1))).toBe('old chat')
  })

  it('每个项目每进程看一次(上游同款): 搬过之后新落下的 .film 这一程不再动', () => {
    const dir = project()
    settleEarlierDir(dir)
    put(dir, '.film/late.json', 'late')
    expect(filmDir(dir, 'chat.json')).toBe(join(dir, PROJECT_DIR, 'chat.json'))
    expect(existsSync(join(dir, '.film', 'late.json'))).toBe(true)
  })
})
