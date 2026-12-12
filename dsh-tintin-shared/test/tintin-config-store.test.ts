// test/tintin-config-store.test.ts — TinTin 自有配置存储（0.1.7 起）纯逻辑回归。
// 背景：SettingsForms/configEditor 拒写 overlay 插入的宿主插件条目，TinTin 自有
// 配置改落 <DSH_HOME>/tintin/config.json（lib/tintin-config-store.js）。
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  mergeConfigDocs,
  mergeTintinConfigStore,
  readStudioTintinProviderUrl,
  readTintinConfigStore,
  stripEmptyObjectLeaves,
  tintinConfigPath,
} from '../lib/tintin-config-store.js'

describe('tintin-config-store', () => {
  let home: string
  afterEach(() => { if (home) rmSync(home, { recursive: true, force: true }) })

  it('resolves the canonical path and reads back what was written', () => {
    home = mkdtempSync(join(tmpdir(), 'tintin-store-'))
    expect(tintinConfigPath(home)).toBe(join(home, 'tintin', 'config.json'))
    expect(tintinConfigPath(undefined)).toBeNull()
    expect(readTintinConfigStore(home)).toBeNull()

    const merged = mergeTintinConfigStore(home, { server: { url: 'http://10.118.47.54:8000', provisioned: true } })
    expect(merged).toEqual({ server: { url: 'http://10.118.47.54:8000', provisioned: true } })
    expect(readTintinConfigStore(home)).toEqual(merged)
    // 原子写不留下临时文件
    expect(existsSync(join(home, 'tintin', `config.json.${process.pid}.tmp`))).toBe(false)
  })

  it('merges nested patches without dropping sibling keys', () => {
    home = mkdtempSync(join(tmpdir(), 'tintin-store-'))
    mergeTintinConfigStore(home, { server: { url: 'http://a:1' }, local: { cacheDir: 'D:\\cache' } })
    const merged = mergeTintinConfigStore(home, { server: { provisioned: true } })
    expect(merged).toEqual({ server: { url: 'http://a:1', provisioned: true }, local: { cacheDir: 'D:\\cache' } })
  })

  // 2026-12-12 用户裁决:服务端地址唯一配置点=视频剪辑「自定义服务」(providers.json
  // custom[id=tintin].url)。读取器与 Studio 写盘同源,形态不对一律空串。
  it('readStudioTintinProviderUrl 读取剪辑「自定义服务」写的 tintin 条目,去尾斜杠', () => {
    home = mkdtempSync(join(tmpdir(), 'tintin-store-'))
    mkdirSync(join(home, 'openfilm-studio'), { recursive: true })
    const write = (doc: unknown): void => writeFileSync(join(home, 'openfilm-studio', 'providers.json'), JSON.stringify(doc), 'utf8')
    write({ custom: [{ id: 'tintin', name: 'TinTin 服务端', url: 'https://tintin.sophis.cn:8443/' }] })
    expect(readStudioTintinProviderUrl(home)).toBe('https://tintin.sophis.cn:8443')
    // 多条目时按 id 取 tintin,其它自定义服务不串线
    write({ custom: [{ id: 'openai', url: 'https://api.example.com' }, { id: 'tintin', url: ' https://tintin.sophis.cn:8443 ' }] })
    expect(readStudioTintinProviderUrl(home)).toBe('https://tintin.sophis.cn:8443')
  })

  it('readStudioTintinProviderUrl:无文件/无 tintin 条目/空 url/坏 JSON/无 home 一律空串,永不抛', () => {
    home = mkdtempSync(join(tmpdir(), 'tintin-store-'))
    expect(readStudioTintinProviderUrl(home)).toBe('') // 无 providers.json
    mkdirSync(join(home, 'openfilm-studio'), { recursive: true })
    const write = (text: string): void => writeFileSync(join(home, 'openfilm-studio', 'providers.json'), text, 'utf8')
    write(JSON.stringify({ custom: [{ id: 'openai', url: 'https://api.example.com' }] }))
    expect(readStudioTintinProviderUrl(home)).toBe('') // 只有别的自定义服务
    write(JSON.stringify({ custom: [{ id: 'tintin', url: '   ' }] }))
    expect(readStudioTintinProviderUrl(home)).toBe('') // 空/空白 url 不采信
    write('{bad json')
    expect(readStudioTintinProviderUrl(home)).toBe('') // 坏 JSON
    write(JSON.stringify({ custom: 'not-an-array' }))
    expect(readStudioTintinProviderUrl(home)).toBe('') // 形态不对
    expect(readStudioTintinProviderUrl(undefined)).toBe('')
    expect(readStudioTintinProviderUrl('')).toBe('')
  })

  it('treats a malformed store as absent and self-heals on next write', () => {
    home = mkdtempSync(join(tmpdir(), 'tintin-store-'))
    mkdirSync(join(home, 'tintin'), { recursive: true })
    writeFileSync(tintinConfigPath(home)!, '{bad json', 'utf8')
    expect(readTintinConfigStore(home)).toBeNull()
    mergeTintinConfigStore(home, { server: { url: 'http://a:1' } })
    expect(JSON.parse(readFileSync(tintinConfigPath(home)!, 'utf8'))).toEqual({ server: { url: 'http://a:1' } })
  })

  it('mergeConfigDocs layers documents with the later patch winning', () => {
    expect(mergeConfigDocs(
      { server: { url: 'http://store:1', provisioned: true }, local: { cacheDir: 'x' } },
      { server: { url: 'http://config:2' } },
    )).toEqual({ server: { url: 'http://config:2', provisioned: true }, local: { cacheDir: 'x' } })
  })

  it('stripEmptyObjectLeaves drops schemastery volatile placeholders so they cannot clobber real values', () => {
    // 2026-09-28 实机事故：未提交的 volatile 字段被 schemastery 编译成空对象
    // 占位，合并时覆盖 store 里的真实 URL，向导预填成 "[object Object]"。
    const placeholderConfig = { server: { url: {}, provisioned: {} }, local: {} }
    expect(stripEmptyObjectLeaves(placeholderConfig)).toBeUndefined()
    const merged = mergeConfigDocs(
      { server: { url: 'http://10.118.47.54:8000', provisioned: true } },
      stripEmptyObjectLeaves(placeholderConfig) ?? {},
    ) as { server: { url?: string } }
    expect(merged.server.url).toBe('http://10.118.47.54:8000')
    // 部分占位：真实值与占位符混排时只剥占位、保留真实
    expect(stripEmptyObjectLeaves({ server: { url: 'http://a:1', provisioned: {} }, local: { cacheDir: '' } }))
      .toEqual({ server: { url: 'http://a:1' }, local: { cacheDir: '' } })
  })

  it('stripEmptyObjectLeaves drops the 0.2.0 lazy-getter volatile placeholder shape', () => {
    // 2026-09-30 实机事故(0.2.0-rc.2)：volatile 占位编译成 { get: () => current }
    // lazy getter——JSON 序列化为 {} 但键计数非空，旧的"空对象"判定放行，
    // 合并视图盖掉 store 真值(自动注册读不到 server.url 的根因)。
    const getterConfig = { server: { url: { get: () => 'http://x:1' }, provisioned: { get: () => true } } }
    expect(stripEmptyObjectLeaves(getterConfig)).toBeUndefined()
    const merged = mergeConfigDocs(
      { server: { url: 'http://10.118.47.54:8000', provisioned: true } },
      stripEmptyObjectLeaves(getterConfig) ?? {},
    ) as { server: { url?: string, provisioned?: boolean } }
    expect(merged.server.url).toBe('http://10.118.47.54:8000')
    expect(merged.server.provisioned).toBe(true)
  })
})
