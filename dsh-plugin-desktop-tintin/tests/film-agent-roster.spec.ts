// tests/film-agent-roster.spec.ts — 设置→智能体 名册契约(2026-12-04 用户裁决「默认的为TinTin智能体」):
// 宿主名册 tintin-agent(服务端链路)置首=默认, DeepSeek Harness(客户端链路)保留可显示可连接;
// 官方设置页 AgentsSection 按 id 过滤名册行, tintin-agent 必须进官方 OWN 名单, 否则整行被丢弃
// (2026-11-23~12-03 设置页只剩 DeepSeek Harness 的根因)。行实现为 main-hook 注册闭包内联,
// 官方组件为 vendored 源树——按仓库惯例做源码契约断言(film-acp.spec 同款)。
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const read = (relative: string): string => readFileSync(join(here, '..', relative), 'utf8')

describe('设置→智能体 名册(main-hook filmAgentRows)', () => {
  const source = read('src/tintin/main-hook.ts')

  it('默认=TinTin智能体: tintin-agent 行置首(名册首行=聊天默认), DeepSeek Harness 保留置后', () => {
    const rows = source.indexOf("id: 'tintin-agent'") !== -1 ? source.indexOf("id: 'tintin-agent'") : -1
    const deepseek = source.indexOf("id: 'deepseek'")
    expect(rows).toBeGreaterThan(-1)
    expect(deepseek).toBeGreaterThan(-1)
    expect(rows).toBeLessThan(deepseek)
    expect(source).toContain("name: 'TinTin智能体'")
    expect(source).toContain("name: 'DeepSeek Harness'")
  })

  it('shown 按行记忆(不再共用单一全局开关), setShown 按 id 落账', () => {
    expect(source).toContain('const filmAgentsShown = new Map<string, boolean>()')
    expect(source).not.toMatch(/let filmAgentsShown/)
    expect(source).toContain('filmAgentsShown.get(\'tintin-agent\') ?? true')
    expect(source).toContain('filmAgentsShown.get(\'deepseek\') ?? true')
    expect(source).toContain('filmAgentsShown.set(body.id, body.shown !== false)')
  })
})

describe('官方设置页对 tintin-agent 行的认知(vendored openfilm-shell-src 补丁)', () => {
  it('AgentsSection: OWN 名单含 tintin-agent(否则整行被丢弃), 隐藏行排序默认置首', () => {
    const section = read('tintin-resources/openfilm-shell-src/openfilm/studio/ui/src/components/settings/AgentsSection.tsx')
    expect(section).toContain("const OWN: readonly HostAgentId[] = ['tintin-agent'")
    expect(section).toContain("MORE_ORDER: Partial<Record<HostAgentId, number>> = { 'tintin-agent': 0")
  })

  it('HostAgentId 联合类型含 tintin-agent(类型层不认识=组件按未知 id 丢弃)', () => {
    const host = read('tintin-resources/openfilm-shell-src/openfilm/studio/ui/src/lib/host.ts')
    expect(host).toMatch(/export type HostAgentId = [^;]*'tintin-agent'/)
  })

  it('设置页行图标: TinTin智能体画应用图标本身(2026-12-11 用户裁决, 取代 2026-12-04 的 openfilm 同标)', () => {
    // 原裁决让 tintin-agent 跟 openfilm 同标; 那个 F 形标是 OpenFilm 品牌, 已退役——行图标改用应用图标,
    // 与聊天侧 BrandLogo 一致。单调标表里不得再出现 tintin-agent, 行与连接帮助对话框都走 TinTinAppIcon。
    const marks = read('tintin-resources/openfilm-shell-src/openfilm/studio/ui/src/lib/provider-marks.ts')
    expect(marks).not.toContain("'tintin-agent': 'openfilm'")
    expect(marks).toContain("export const AGENT_MARK: Readonly<Record<string, string>> = { codex: 'openai' }")
    const section = read('tintin-resources/openfilm-shell-src/openfilm/studio/ui/src/components/settings/AgentsSection.tsx')
    expect(section).toContain("if (id === 'tintin-agent') return <TinTinAppIcon tile={36} radius={8} />")
    const help = read('tintin-resources/openfilm-shell-src/openfilm/studio/ui/src/components/settings/AgentConnectionHelp.tsx')
    expect(help).toContain("mark={agent.id === 'tintin-agent' ? <TinTinAppIcon tile={48} radius={12} />")
  })
})
