// test/tintin-host-registration.test.ts — 2026-12-11 打包产物（dsh 0.2.2-rc.5）自举回归。
// 现象：打包后的宿主启动日志里 TinTin 工具被逐个跳过（"unsupported JSON schema"），5 个角色预设
// 全部 "registration unavailable"，而单测全绿——既有单测只直调工具定义的 execute，从不经过
// defineTool 与 cordis inject。本文件用 mock cordis ctx 驱动真实 apply()，让每个工具定义走一次
// 真实 defineTool（@deepseek-ai/dsh-tools，别名指向已安装的宿主版本），每个预设走一次
// agentPresets.register。
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply } from '../index.js'

interface Registered {
  name: string
  parameters: Record<string, unknown>
  execute?: (args: unknown, exec: unknown) => Promise<unknown>
}

function harness() {
  const registered: Registered[] = []
  const presetRegister = vi.fn(async (_definition: unknown) => async () => {})
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  const disposers: Array<() => void> = []
  const ctx = {
    logger,
    // cordis inject(deps, callback) 的 callback 首参是注入作用域的 ctx（服务挂在它上面）。
    inject: vi.fn((deps: string[], callback: (scope: Record<string, unknown>) => unknown) => {
      if (deps.includes('tools')) return callback({ tools: { register: (tool: Registered) => { registered.push(tool) } } })
      if (deps.includes('agentPresets')) return callback({ agentPresets: { register: presetRegister } })
      return undefined // webServer 缺席：不注册路由，不绑端口。
    }),
    emit: vi.fn(),
    provide: vi.fn(),
    effect(fn: () => unknown) {
      const disposer = fn()
      if (typeof disposer === 'function') disposers.push(disposer as () => void)
    },
    settings: { update: vi.fn(() => Promise.resolve()) },
  }
  return { ctx, registered, presetRegister, logger, disposers }
}

describe('tintin-bundle host registration under the installed dsh-tools', () => {
  let home: string | undefined
  let savedEnv: Record<string, string | undefined> = {}
  afterEach(() => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    if (home !== undefined) rmSync(home, { recursive: true, force: true })
  })

  async function boot() {
    home = mkdtempSync(join(tmpdir(), 'tintin-host-reg-'))
    mkdirSync(join(home, 'empty-bin'), { recursive: true })
    savedEnv = { DSH_HOME: process.env.DSH_HOME, APPDATA: process.env.APPDATA, TINTIN_BIN_DIR: process.env.TINTIN_BIN_DIR, TINTIN_AI_CONFIG: process.env.TINTIN_AI_CONFIG }
    process.env.DSH_HOME = home
    process.env.APPDATA = join(home, 'no-legacy-here')
    process.env.TINTIN_BIN_DIR = join(home, 'empty-bin')
    delete process.env.TINTIN_AI_CONFIG
    const state = harness()
    await apply(state.ctx as never, {})
    await new Promise<void>(resolve => { setTimeout(resolve, 0) })
    return state
  }

  it('registers every tool: none is skipped for its schema', async () => {
    const { registered, logger, disposers } = await boot()
    try {
      const skipped = logger.error.mock.calls.filter(call => /skipped/u.test(String(call[1])))
      expect(skipped.map(call => call.join(' '))).toEqual([])
      const names = registered.map(tool => tool.name)
      for (const name of ['ping_server', 'ffmpeg_probe', 'browser_open', 'film_compile', 'film_render']) expect(names).toContain(name)
      // Every definition went through defineTool exactly once: compiled parameters are an object schema.
      for (const tool of registered) expect(tool.parameters).toMatchObject({ type: 'object' })
    } finally {
      for (const dispose of disposers) dispose()
    }
  })

  it('compiles the two probe tools to take no arguments and still execute', async () => {
    const { registered, disposers } = await boot()
    try {
      const ping = registered.find(tool => tool.name === 'ping_server')
      expect(ping?.parameters).toEqual({ type: 'object', properties: {} })
      await expect(ping?.execute?.({}, {})).resolves.toMatchObject({ ok: true })
    } finally {
      for (const dispose of disposers) dispose()
    }
  })

  it('keeps film_compile\'s timeline an open object through the compiled schema', async () => {
    const { registered, disposers } = await boot()
    try {
      const compile = registered.find(tool => tool.name === 'film_compile')
      expect(compile?.parameters).toMatchObject({ properties: { timeline: { type: 'object', additionalProperties: true } } })
    } finally {
      for (const dispose of disposers) dispose()
    }
  })

  it('registers the five role presets through the injected scope\'s agentPresets service', async () => {
    const { presetRegister, logger, disposers } = await boot()
    try {
      expect(presetRegister.mock.calls.map(call => (call[0] as { id: string }).id)).toEqual([
        'tintin-assistant', 'tintin-director', 'tintin-librarian', 'tintin-producer', 'tintin-qc',
      ])
      for (const id of ['tintin-assistant', 'tintin-director', 'tintin-librarian', 'tintin-producer', 'tintin-qc']) {
        expect(logger.info).toHaveBeenCalledWith('tintin-bundle: role preset registered: %s', id)
      }
      expect(logger.warn).not.toHaveBeenCalledWith(expect.stringMatching(/registration/u), expect.anything(), expect.anything())
    } finally {
      for (const dispose of disposers) dispose()
    }
  })

  it('reports a preset the registry rejects by name, without stopping the others', async () => {
    const { ctx, presetRegister, logger, disposers } = await boot()
    try {
      // The first boot already registered them; boot again with one rejection.
      presetRegister.mockRejectedValueOnce(new Error('Duplicate agent preset: tintin-assistant'))
      logger.info.mockClear()
      logger.warn.mockClear()
      await apply(ctx as never, {})
      await new Promise<void>(resolve => { setTimeout(resolve, 0) })
      expect(logger.warn).toHaveBeenCalledWith('tintin-bundle: preset %s registration failed: %s', 'tintin-assistant', 'Duplicate agent preset: tintin-assistant')
      const registeredIds = logger.info.mock.calls.filter(call => call[0] === 'tintin-bundle: role preset registered: %s').map(call => call[1])
      expect(registeredIds).toEqual(['tintin-director', 'tintin-librarian', 'tintin-producer', 'tintin-qc'])
    } finally {
      for (const dispose of disposers) dispose()
    }
  })
})
