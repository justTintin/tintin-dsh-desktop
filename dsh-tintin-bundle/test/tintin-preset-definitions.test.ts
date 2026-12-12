// 直注册（2026-09-28）的可加载性行为锚点：五个角色预设必须能用宿主自己的
// entryListSchema 解析成 register() 定义——!!js 条件表达式与 patch 声明路径
// 同源同语义。旧的"查文件存在"锚点查不出 duplicated mapping key（五源同损
// 事故），只有真实解析能查出来。
import { readFileSync } from 'node:fs'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { loadPresetDefinition, loadPresetDefinitions } from '../lib/preset-definitions.js'

const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

/** Preset rows, groups included: a `cordis:group` row carries its rows under `config`. */
function rowsOf(entries: Array<Record<string, unknown>>, out: Array<Record<string, unknown>> = []): Array<Record<string, unknown>> {
  for (const entry of entries) {
    out.push(entry)
    if (entry.name === 'cordis:group' && Array.isArray(entry.config)) rowsOf(entry.config as Array<Record<string, unknown>>, out)
  }
  return out
}

it('loads all five role presets as registerable definitions', () => {
  const definitions = loadPresetDefinitions(join(import.meta.dirname, '../presets'))
  expect(definitions.map((definition) => definition.id)).toEqual([
    'tintin-assistant',
    'tintin-director',
    'tintin-librarian',
    'tintin-producer',
    'tintin-qc',
  ])
  for (const definition of definitions) {
    expect(definition.plugins.length).toBe(18)
    expect(typeof definition.name).toBe('string')
    expect(definition.name.length).toBeGreaterThan(0)
    expect(typeof definition.order).toBe('number')
    const delegation = definition.plugins.find((entry: { id?: string }) => entry.id === 'delegation') as
      | { config?: Array<Record<string, unknown>> }
      | undefined
    // workflow 族已剥除（0.1.7 闭包无 worker，五卡"加载失败"事故锚点）；list-agents 行已于
    // 2026-12-11 移除（rc.5 不再导出该子路径）：delegation 剩 subagent 家族 5 行。
    expect(delegation?.config?.map((row) => row.id)).toEqual([
      'tool-subagent-control', 'tool-subagent', 'tool-subagent-fork', 'tool-subagent-codex', 'tool-subagent-claude-code',
    ])
    // !!js 条件行解析成功 = 与 patch 声明路径同语义（tool-bash/tool-pwsh）。
    expect(definition.plugins.filter((entry: { disabled?: unknown }) => 'disabled' in entry).length).toBe(2)
  }
})

it('names only packages and subpaths the installed harness still ships', () => {
  // 2026-12-11 打包产物（dsh 0.2.2-rc.5）自举实证：预设是 0.1.7 基座的快照，从未随宿主升级刷新；
  // `@deepseek-ai/dsh-tool-subagent-control/list-agents` 已不再导出（ERR_PACKAGE_PATH_NOT_EXPORTED，
  // 该行 never started）。预设自注册起第一次真正挂载，每一行引用的包与子路径都要对已安装的宿主核对。
  // 通道包的安装闭包就是打包进应用的那一份，其次才是测试别名指向的 Beta 安装。
  const installed = [createRequire(new URL('../../dsh-plugin-desktop-tintin/package.json', import.meta.url)),
    createRequire(new URL('../../dsh-plugin-desktop-beta/package.json', import.meta.url))]
  const manifestOf = (packageName: string): { exports?: unknown } | undefined => {
    for (const from of installed) {
      try { return JSON.parse(readFileSync(from.resolve(`${packageName}/package.json`), 'utf8')) as { exports?: unknown } } catch { /* not installed here */ }
    }
    return undefined
  }
  for (const definition of loadPresetDefinitions(join(import.meta.dirname, '../presets'))) {
    for (const row of rowsOf(definition.plugins as Array<Record<string, unknown>>)) {
      if (row.name === 'cordis:group') continue
      const name = String(row.name)
      const match = /^(@[^/]+\/[^/]+)(\/.*)?$/u.exec(name)
      expect(match, `${definition.id}: ${String(row.id)} names ${name}`).not.toBeNull()
      const packageName = match![1]!
      const manifest = manifestOf(packageName)
      expect(manifest, `${definition.id}: ${String(row.id)} names ${name}, which the installed harness does not have`).toBeDefined()
      const subpath = match![2]
      if (subpath === undefined || manifest!.exports === undefined) continue
      const exported = Object.keys(manifest!.exports as Record<string, unknown>)
      const shipped = exported.includes(subpath) || exported.filter((key) => key.endsWith('*')).some((key) => subpath.startsWith(key.slice(0, -1)))
      expect(shipped, `${definition.id}: ${String(row.id)} names ${name}; the installed ${packageName} exports ${exported.join(' ')}`).toBe(true)
    }
  }
})

it('names the defective preset id and rejects non-list compositions', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-preset-defs-'))
  dirs.push(home)
  const broken = join(home, 'tintin-broken')
  await mkdir(broken, { recursive: true })
  await writeFile(join(broken, 'agent.cordis.yml'), 'not a plugin list\n')
  expect(() => loadPresetDefinition(broken)).toThrow(/tintin-broken/)
  // 包内文件缺陷按整体失败处理：响亮抛错而不是静默半注册。
  expect(() => loadPresetDefinitions(home)).toThrow(/tintin-broken/)
  const empty = await mkdtemp(join(tmpdir(), 'dsh-preset-empty-'))
  dirs.push(empty)
  expect(loadPresetDefinitions(empty)).toEqual([])
})
