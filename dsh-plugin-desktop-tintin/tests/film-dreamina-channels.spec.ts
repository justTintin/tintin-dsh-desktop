import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMain } from 'electron'
import { afterEach, describe, expect, it } from 'vitest'
import {
  FILM_DREAMINA_CHANNEL,
  filmDreaminaPreferOn,
  filmDreaminaSkillsDir,
  registerFilmDreaminaChannels,
} from '../src/tintin/film-dreamina-channels.ts'

type Handler = (event: unknown, payload: unknown) => Promise<Record<string, unknown>>
type EnsureCli = (options?: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>
const dirs: string[] = []
const fakeHome = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'film-dreamina-'))
  dirs.push(dir)
  return dir
}
const capture = (channelHome: string, ensureCli?: EnsureCli): Handler => {
  let handler: Handler | null = null
  const ipcMain = { handle: (channel: string, fn: Handler) => {
    if (channel === FILM_DREAMINA_CHANNEL) handler = fn
  } } as unknown as IpcMain
  registerFilmDreaminaChannels({ ipcMain, channelHome: () => channelHome, ...(ensureCli ? { ensureCli } : {}) })
  if (!handler) throw new Error('dreamina channel not registered')
  return handler
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  delete process.env.DSH_HOME
})

describe('film dreamina channels', () => {
  it('开关缺省开,且与封面的 preferInSkills 互不干扰', async () => {
    process.env.DSH_HOME = fakeHome()
    const h = capture(join(process.env.DSH_HOME, 'tintin'))
    expect(await h({}, { action: 'get-pref' })).toMatchObject({ ok: true, preferInFilm: true })
    expect(filmDreaminaPreferOn()).toBe(true)
    expect(await h({}, { action: 'set-pref', preferInFilm: false })).toMatchObject({ ok: true, preferInFilm: false })
    expect(filmDreaminaPreferOn()).toBe(false)
    const doc = JSON.parse(readFileSync(join(process.env.DSH_HOME, 'tintin', 'config.json'), 'utf8'))
    expect(doc.dreamina.preferInFilm).toBe(false)
    expect(doc.dreamina.preferInSkills).toBeUndefined()
  })

  it('capabilities 同时列出图片与视频生成命令', async () => {
    process.env.DSH_HOME = fakeHome()
    const h = capture(join(process.env.DSH_HOME, 'tintin'))
    const result = await h({}, { action: 'capabilities' })
    const commands = (result.commands ?? []) as Array<{ command: string; kind: string }>
    expect(commands.map((c) => c.command)).toContain('text2image')
    expect(commands.map((c) => c.command)).toContain('text2video')
    expect(commands.map((c) => c.command)).toContain('image2video')
    expect(commands.find((c) => c.command === 'text2video')?.kind).toBe('video')
    expect(commands.find((c) => c.command === 'text2image')?.kind).toBe('image')
  })

  it('技能装位在影片侧独立目录,未安装时如实上报', async () => {
    const home = fakeHome()
    process.env.DSH_HOME = home
    expect(filmDreaminaSkillsDir(home)).toBe(join(home, 'film-skills', 'dreamina'))
    const h = capture(home)
    expect(await h({}, { action: 'skill-get' })).toMatchObject({ ok: true, installed: false })
  })

  // 2026-12-12 用户报障「登录即梦按钮点不了,也无法处理」:官方源路径已变,装配必失败,而失败原因
  // 此前被丢弃——卡片只剩「将自动装配」一句和两个灰按钮。原因必须带回界面,且登录入口留作重试。
  it('CLI 缺失且装配失败→status 带回原因,login-start 回一句说清楚(不去拉起不存在的 dreamina)', async () => {
    const home = fakeHome()
    process.env.DSH_HOME = home
    // 隔离解析链的三个候选,机器装没装 CLI 都不影响:显式 env 指到不存在处、USERPROFILE 指到空
    // 临时目录(<USERPROFILE>/bin/dreamina.exe 落空)、PATH 清空(裸名 dreamina 落空)。
    const saved = [process.env.PATH, process.env.TINTIN_DREAMINA_BIN, process.env.USERPROFILE]
    process.env.PATH = ''
    process.env.TINTIN_DREAMINA_BIN = join(home, 'no-such', 'dreamina.exe')
    process.env.USERPROFILE = home
    try {
      let asked = 0
      const failing: EnsureCli = async () => { asked += 1; return { ok: false, error: '即梦 CLI 装配失败:HTTP 404 ← https://example.invalid/dreamina_cli_windows_amd64.exe' } }
      const h = capture(home, failing)
      const status = await h({}, { action: 'status' })
      expect(status.available).toBe(false)
      expect(String(status.provisionError)).toContain('HTTP 404')
      expect(status.preferInFilm).toBe(true)
      const login = await h({}, { action: 'login-start' })
      expect(login.ok).toBe(false)
      expect(String(login.error)).toContain('即梦 CLI 自动装配失败:即梦 CLI 装配失败:HTTP 404')
      expect(String(login.error)).not.toContain('ENOENT')
      // 两次调用各试了一次装配——登录入口就是重试入口。
      expect(asked).toBe(2)
    } finally {
      [process.env.PATH, process.env.TINTIN_DREAMINA_BIN, process.env.USERPROFILE] = saved
    }
  })

  it('界面源码契约:登录按钮不因 CLI 缺失而禁用,且显示装配失败的原因', () => {
    const source = readFileSync(new URL('../tintin-resources/openfilm-shell-src/openfilm/studio/ui/src/components/library/FilmDreaminaSkill.tsx', import.meta.url), 'utf8')
    expect(source).toContain("disabled={busy} onClick={() => { void run('login-start'); }}")
    expect(source).not.toContain("disabled={busy || !available} onClick={() => { void run('login-start'); }}")
    expect(source).toContain('provisionError')
    // 「安装技能」依赖官方 SKILL.md(随 CLI 一起装配),CLI 缺失时确实装不了——仍然禁用。
    expect(source).toContain("disabled={busy || !available} onClick={() => { void run('skill-install'); }}")
  })
})
