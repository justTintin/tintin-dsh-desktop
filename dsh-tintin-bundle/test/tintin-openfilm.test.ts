// test/tintin-openfilm.test.ts — OpenFilm 服务端驱动接缝回归
// （lib/openfilm/*：providers.json 注入、Studio 地址解析/运行时定位）。
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mergeTinTinProvider, mergeTinTinService, syncProvidersAt, syncProvidersFile, TINTIN_SERVICE_ID } from '../lib/openfilm/providers-seed.js'
import {
  adoptedUrlLiveness, editorFingerprint, ensureStudioBrowser, lastStudioProject, parseStudioAddress, parseStudioProject, readStudioRun, reconcileStudioInstance, renderArgs, resolveOpenfilmRuntime, seedStudioRecents, serverServesOwnedEditor, studioBrowser, studioEnv, studioPageUrl,
} from '../lib/openfilm/studio-runtime.js'
import { syncOpenfilmLibs, THREE_FILES, threeLibDir } from '../lib/openfilm/libs-sync.js'
import { restoreOpenfilmLibraryPrefs, syncOpenfilmLibrary } from '../lib/openfilm/library-sync.js'
import { createOpenfilmChannels, STUDIO_BROWSER_PENDING } from '../lib/openfilm/plugin.js'

const tmpDirs: string[] = []
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'tintin-openfilm-'))
  tmpDirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    /* 被测代码本应整树停掉假安装进程;用例失败时也别让它的占位孙进程留在这台机器上 */
    const pidFile = join(dir, 'openfilm', 'node_modules', 'playwright-core', 'grandchild.pid')
    if (existsSync(pidFile)) {
      try { process.kill(Number(readFileSync(pidFile, 'utf8')), 'SIGKILL') } catch { /* 已不在 */ }
    }
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('providers-seed', () => {
  it('注入 tintin 自定义服务，保留 keys/use/model 与其他服务', () => {
    const doc = mergeTinTinService({
      keys: { elevenlabs: 'sk-x' },
      use: { tts: 'elevenlabs' },
      model: { tts: 'eleven_v3' },
      custom: [{ id: 'my-whisper', name: 'My Whisper', url: 'http://local:9000', auth: 'Authorization: Bearer {key}', note: 'asr' }],
      futureField: true,
    }, 'http://10.118.47.54:8000/')
    expect(doc.keys).toEqual({ elevenlabs: 'sk-x' })
    expect(doc.use).toEqual({ tts: 'elevenlabs' })
    expect(doc.model).toEqual({ tts: 'eleven_v3' })
    expect(doc.futureField).toBe(true)
    expect(doc.custom).toHaveLength(2)
    const tintin = doc.custom.find((s) => s.id === TINTIN_SERVICE_ID)
    expect(tintin.url).toBe('http://10.118.47.54:8000')
    expect(tintin.name).toBe('TinTin 服务端')
    expect(String(tintin.note)).toContain('/indextts/tts')
    expect(doc.custom.find((s) => s.id === 'my-whisper').url).toBe('http://local:9000')
  })

  it('重复注入不重复、改 URL 生效、服务自带 key 与未知字段保留', () => {
    const first = mergeTinTinService({}, 'http://a:1')
    const withKey = {
      ...first,
      custom: first.custom.map((s) => ({ ...s, key: 'person-key', extra: 'kept' })),
    }
    const second = mergeTinTinService(withKey, 'http://b:2')
    expect(second.custom).toHaveLength(1)
    expect(second.custom[0].url).toBe('http://b:2')
    expect(second.custom[0].key).toBe('person-key')
    expect(second.custom[0].extra).toBe('kept')
  })

  it('syncProvidersFile 落盘到 ~/.openfilm/providers.json，第二次为 no-op', () => {
    const home = tempDir()
    const first = syncProvidersFile({ homeDir: home, serverUrl: 'http://10.118.47.54:8000' })
    expect(first.changed).toBe(true)
    const stored = JSON.parse(readFileSync(first.path, 'utf8'))
    expect(stored.custom[0].id).toBe(TINTIN_SERVICE_ID)
    const second = syncProvidersFile({ homeDir: home, serverUrl: 'http://10.118.47.54:8000' })
    expect(second.changed).toBe(false)
  })
})

describe('studio-runtime', () => {
  it('parseStudioAddress 只收本机地址', () => {
    const line = 'Studio   http://127.0.0.1:4747/open?key=abc&to=%2Fprojects%2F1'
    expect(parseStudioAddress(line)).toBe('http://127.0.0.1:4747/open?key=abc&to=%2Fprojects%2F1')
    expect(parseStudioAddress('Studio   http://localhost:5000/open?key=x')).toBe('http://localhost:5000/open?key=x')
    expect(parseStudioAddress('Studio   http://evil.example:4747/open?key=x')).toBeNull()
    expect(parseStudioAddress('no address here')).toBeNull()
  })

  it('studioPageUrl 用 key 拼页面地址', () => {
    expect(studioPageUrl({ origin: 'http://127.0.0.1:4747', key: 'k 1' }))
      .toBe('http://127.0.0.1:4747/open?key=k%201')
    expect(studioPageUrl(null)).toBe('')
  })

  it('renderArgs 是 0.5.5 的 `openfilm film render`: 输出路径走 --out, 帧率走 --fps', () => {
    /* 0.4 的顶层 `openfilm render` 在 0.5.5 上报 Unknown option / 退出码 2; 位置参数是时间区间, 不是输出路径 */
    expect(renderArgs()).toEqual(['film', 'render'])
    expect(renderArgs({ out: 'out/final.mp4', fps: 29.97 })).toEqual(['film', 'render', '--out', 'out/final.mp4', '--fps', '29.97'])
    expect(renderArgs({ out: 'final.mp4' })).toEqual(['film', 'render', '--out', 'final.mp4'])
    expect(renderArgs({ fps: 0, out: '' })).toEqual(['film', 'render'])
  })

  it('readStudioRun 读 ~/.openfilm/run.json', () => {
    const home = tempDir()
    mkdirSync(join(home, '.openfilm'), { recursive: true })
    writeFileSync(join(home, '.openfilm', 'run.json'), JSON.stringify({ pid: 42, origin: 'http://127.0.0.1:4747', filmOrigin: 'http://localhost:4748', key: 'abc' }))
    expect(readStudioRun(home)).toEqual({ origin: 'http://127.0.0.1:4747', key: 'abc', pid: 42 })
    expect(readStudioRun(tempDir())).toBeNull()
  })

  it('resolveOpenfilmRuntime 从 TINTIN_BIN_DIR 的上一级定位运行时', () => {
    const root = tempDir()
    mkdirSync(join(root, 'openfilm', 'bin'), { recursive: true })
    mkdirSync(join(root, 'openfilm', 'node_modules', 'openfilm', 'bin'), { recursive: true })
    const nodeName = process.platform === 'win32' ? 'node.exe' : 'node'
    writeFileSync(join(root, 'openfilm', 'bin', nodeName), '')
    writeFileSync(join(root, 'openfilm', 'node_modules', 'openfilm', 'bin', 'openfilm.mjs'), '')
    const runtime = resolveOpenfilmRuntime({ env: { TINTIN_BIN_DIR: join(root, 'bin') } })
    expect(runtime?.root).toBe(root)
    expect(runtime?.source).toBe('bin')
    expect(runtime?.browsers).toBeNull()
    expect(resolveOpenfilmRuntime({ env: {} })).toBeNull()
    // Its own Studio home and port: the official OpenFilm app keeps ~/.openfilm
    // and port 4747, and its native page paints black in a plain window.
    const env = studioEnv(runtime, { DSH_HOME: join(root, 'dsh') })
    expect(env.OPENFILM_NO_BROWSER).toBe('1')
    expect(env.OPENFILM_HOME).toBe(join(root, 'dsh', 'openfilm-studio'))
    expect(env.OPENFILM_STUDIO_PORT).toBe('4788')
    expect(studioEnv(runtime, { OPENFILM_HOME: join(root, 'custom'), OPENFILM_STUDIO_PORT: '5000' })).toMatchObject({
      OPENFILM_HOME: join(root, 'custom'),
      OPENFILM_STUDIO_PORT: '5000',
    })
  })

  /* 实例对账(2026-10-23 裁决):指纹不符的陈旧服务在附着前被结束并以当前资源重启 */
  const fakeRuntime = (root: string) => ({
    root,
    node: join(root, 'openfilm', 'bin', 'node.exe'),
    cli: join(root, 'openfilm', 'node_modules', 'openfilm', 'bin', 'openfilm.mjs'),
    browsers: null,
  })
  const seedEditorDist = (root: string, marker: string) => {
    const dist = join(root, 'openfilm', 'node_modules', 'openfilm', 'studio', 'ui', 'dist', 'assets')
    mkdirSync(dist, { recursive: true })
    writeFileSync(join(root, 'openfilm', 'node_modules', 'openfilm', 'package.json'), JSON.stringify({ version: '1.2.3' }))
    writeFileSync(join(root, 'openfilm', 'node_modules', 'openfilm', 'studio', 'ui', 'dist', 'index.html'), marker)
    writeFileSync(join(dist, 'index-aaa.js'), '')
  }

  it('editorFingerprint 随 dist 内容变化,缺文件时为空', () => {
    const root = tempDir()
    seedEditorDist(root, '<html>v1</html>')
    const before = editorFingerprint(fakeRuntime(root))
    expect(before).toMatch(/^1\.2\.3-[0-9a-f]{16}$/)
    writeFileSync(join(root, 'openfilm', 'node_modules', 'openfilm', 'studio', 'ui', 'dist', 'index.html'), '<html>v2</html>')
    expect(editorFingerprint(fakeRuntime(root))).not.toBe(before)
    expect(editorFingerprint(fakeRuntime(tempDir()))).toBe('')
  })

  it('reconcileStudioInstance:无账本/指纹不符清场,相符与空指纹不动', async () => {
    const root = tempDir()
    seedEditorDist(root, '<html>v1</html>')
    const runtime = fakeRuntime(root)
    const fingerprint = editorFingerprint(runtime)
    const home = tempDir()
    const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
    try {
      // 无 run.json:不做任何事
      expect(await reconcileStudioInstance(home, fingerprint)).toBe(false)
      // 陈旧实例(无账本):杀 pid + supervisor,清 run.json
      writeFileSync(join(home, 'run.json'), JSON.stringify({ pid: 111, supervisor: 222, origin: 'http://127.0.0.1:4788', key: 'k' }))
      expect(await reconcileStudioInstance(home, fingerprint)).toBe(true)
      expect(kill).toHaveBeenCalledWith(222)
      expect(kill).toHaveBeenCalledWith(111)
      expect(existsSync(join(home, 'run.json'))).toBe(false)
      // 相符账本(无实测):附着即可,不清场
      writeFileSync(join(home, 'run.json'), JSON.stringify({ pid: 111, supervisor: 222, origin: 'http://127.0.0.1:4788', key: 'k' }))
      writeFileSync(join(home, 'run.tintin.json'), JSON.stringify({ fingerprint }))
      expect(await reconcileStudioInstance(home, fingerprint)).toBe(false)
      expect(existsSync(join(home, 'run.json'))).toBe(true)
      // 指纹算不出:不误杀
      expect(await reconcileStudioInstance(home, '')).toBe(false)
    } finally {
      kill.mockRestore()
    }
  })

  it('reconcileStudioInstance:账本被毒化(相符但实测不符)按陈旧清场', async () => {
    const root = tempDir()
    seedEditorDist(root, '<html><script src="/assets/index-owned.js"></script></html>')
    const home = tempDir()
    const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
    try {
      writeFileSync(join(home, 'run.json'), JSON.stringify({ pid: 111, supervisor: 222, origin: 'http://127.0.0.1:4788', key: 'k' }))
      writeFileSync(join(home, 'run.tintin.json'), JSON.stringify({ fingerprint: 'poisoned-but-matching' }))
      // 实测:服务页面伺服的是旧资产 → 账本相符也清场
      const fetchMock = vi.fn(async () => ({ text: async () => '<html><script src="/assets/index-OLD.js"></script></html>' }))
      vi.stubGlobal('fetch', fetchMock)
      try {
        expect(await reconcileStudioInstance(home, 'poisoned-but-matching', {
          verify: () => serverServesOwnedEditor('http://127.0.0.1:4788', 'k', '<html><script src="/assets/index-owned.js"></script></html>'),
        })).toBe(true)
        expect(existsSync(join(home, 'run.json'))).toBe(false)
        expect(existsSync(join(home, 'run.tintin.json'))).toBe(false)
      } finally {
        vi.unstubAllGlobals()
      }
      // 实测相符:不清场
      writeFileSync(join(home, 'run.json'), JSON.stringify({ pid: 111, supervisor: 222, origin: 'http://127.0.0.1:4788', key: 'k' }))
      writeFileSync(join(home, 'run.tintin.json'), JSON.stringify({ fingerprint: 'poisoned-but-matching' }))
      const fetchOwned = vi.fn(async () => ({ text: async () => '<html><script src="/assets/index-owned.js"></script></html>' }))
      vi.stubGlobal('fetch', fetchOwned)
      try {
        expect(await reconcileStudioInstance(home, 'poisoned-but-matching', {
          verify: () => serverServesOwnedEditor('http://127.0.0.1:4788', 'k', '<html><script src="/assets/index-owned.js"></script></html>'),
        })).toBe(false)
        expect(existsSync(join(home, 'run.json'))).toBe(true)
      } finally {
        vi.unstubAllGlobals()
      }
    } finally {
      kill.mockRestore()
    }
  })

  // 2026-11-19 报障回归(视频剪辑升级后无法打开):sidecar 缺失时先实测再定杀/附——
  // 双击竞态或相邻实例退出清账都会短暂缺账,按「无账本=杀」会把同版本活服务打死再
  // 冷启第二个(端口回落随机),客户端拿被杀实例地址 → 403/黑屏。
  it('reconcileStudioInstance:无账本但实测是自有编辑器 → 附着并补账,不清场', async () => {
    const root = tempDir()
    seedEditorDist(root, '<html><script src="/assets/index-owned.js"></script></html>')
    const home = tempDir()
    const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
    try {
      writeFileSync(join(home, 'run.json'), JSON.stringify({ pid: 111, supervisor: 222, origin: 'http://127.0.0.1:4788', key: 'k' }))
      const fetchOwned = vi.fn(async () => ({ text: async () => '<html><script src="/assets/index-owned.js"></script></html>' }))
      vi.stubGlobal('fetch', fetchOwned)
      try {
        expect(await reconcileStudioInstance(home, 'fp-1', {
          verify: () => serverServesOwnedEditor('http://127.0.0.1:4788', 'k', '<html><script src="/assets/index-owned.js"></script></html>'),
        })).toBe(false)
        expect(kill).not.toHaveBeenCalled()
        expect(existsSync(join(home, 'run.json'))).toBe(true)
        expect(readFileSync(join(home, 'run.tintin.json'), 'utf8')).toContain('fp-1')
      } finally {
        vi.unstubAllGlobals()
      }
      // 实测不符(毒化/陈旧)仍按原口径清场
      const fetchOld = vi.fn(async () => ({ text: async () => '<html><script src="/assets/index-OLD.js"></script></html>' }))
      vi.stubGlobal('fetch', fetchOld)
      try {
        expect(await reconcileStudioInstance(home, 'fp-1', {
          verify: () => serverServesOwnedEditor('http://127.0.0.1:4788', 'k', '<html><script src="/assets/index-owned.js"></script></html>'),
        })).toBe(true)
        expect(kill).toHaveBeenCalledWith(222)
        expect(kill).toHaveBeenCalledWith(111)
        expect(existsSync(join(home, 'run.json'))).toBe(false)
      } finally {
        vi.unstubAllGlobals()
      }
      // 无 verify 注入时保持旧行为:无账本=陈旧清场
      writeFileSync(join(home, 'run.json'), JSON.stringify({ pid: 333, supervisor: 444, origin: 'http://127.0.0.1:4788', key: 'k' }))
      expect(await reconcileStudioInstance(home, 'fp-1')).toBe(true)
      expect(kill).toHaveBeenCalledWith(444)
    } finally {
      kill.mockRestore()
    }
  })

  // adopt 前的地址活性探针:403(另一实例接管)拒收,其余(含不应答)不误杀
  it('adoptedUrlLiveness:403 拒收、2xx/3xx 放行、网络失败不误杀', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 403 })))
    try {
      expect(await adoptedUrlLiveness('http://127.0.0.1:4788/open?key=x')).toBe(false)
    } finally { vi.unstubAllGlobals() }
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 302 })))
    try {
      expect(await adoptedUrlLiveness('http://127.0.0.1:4788/open?key=x')).toBe(true)
    } finally { vi.unstubAllGlobals() }
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('connection refused') }))
    try {
      expect(await adoptedUrlLiveness('http://127.0.0.1:4788/open?key=x')).toBe(true)
    } finally { vi.unstubAllGlobals() }
  })

  it('serverServesOwnedEditor:比资产名,不应答按不符处理', async () => {
    const identity = '<html><script src="/assets/index-own.js"></script></html>'
    const same = vi.fn(async () => ({ text: async () => '<html>…<script type="module" src="/assets/index-own.js"></script>…</html>' }))
    vi.stubGlobal('fetch', same)
    try {
      expect(await serverServesOwnedEditor('http://127.0.0.1:4788', 'k 1', identity)).toBe(true)
      expect(same).toHaveBeenCalledWith('http://127.0.0.1:4788/open?key=k%201')
    } finally {
      vi.unstubAllGlobals()
    }
    const other = vi.fn(async () => ({ text: async () => '<html><script src="/assets/index-old.js"></script></html>' }))
    vi.stubGlobal('fetch', other)
    try {
      expect(await serverServesOwnedEditor('http://127.0.0.1:4788', 'k', identity)).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
    const down = vi.fn(async () => { throw new Error('ECONNREFUSED') })
    vi.stubGlobal('fetch', down)
    try {
      expect(await serverServesOwnedEditor('http://127.0.0.1:4788', 'k', identity)).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
    // 自有身份算不出:不判不符(宁可不杀)
    expect(await serverServesOwnedEditor('http://127.0.0.1:4788', 'k', '')).toBe(true)
  })

  it('resolveOpenfilmRuntime 归属校验:自有运行时优先于外部 TINTIN_OPENFILM_RUNTIME', () => {
    const nodeName = process.platform === 'win32' ? 'node.exe' : 'node'
    const seedRuntime = (root: string) => {
      mkdirSync(join(root, 'openfilm', 'bin'), { recursive: true })
      mkdirSync(join(root, 'openfilm', 'node_modules', 'openfilm', 'bin'), { recursive: true })
      writeFileSync(join(root, 'openfilm', 'bin', nodeName), '')
      writeFileSync(join(root, 'openfilm', 'node_modules', 'openfilm', 'bin', 'openfilm.mjs'), '')
    }
    // 自有(dev 工位)与外部 env 都可用:自有胜出 —— 陈旧 env 不得覆盖 app 自带运行时。
    // bundleDir 语义与 plugin.js 的 bundleRoot 一致:bundle 包目录(dirname 后是工位根)。
    const owned = tempDir()
    const foreign = tempDir()
    seedRuntime(foreign)
    const bundleDir = join(owned, 'dsh-tintin-bundle')
    const ownedResources = join(owned, 'dsh-plugin-desktop-tintin', 'tintin-resources')
    seedRuntime(ownedResources)
    const resolved = resolveOpenfilmRuntime({ env: { TINTIN_OPENFILM_RUNTIME: foreign }, bundleDir })
    expect(resolved?.root).toBe(ownedResources)
    expect(resolved?.source).toBe('dev')
    // 自有缺失时才落到外部 env
    const emptyBundle = join(tempDir(), 'dsh-tintin-bundle')
    const fallback = resolveOpenfilmRuntime({ env: { TINTIN_OPENFILM_RUNTIME: foreign }, bundleDir: emptyBundle })
    expect(fallback?.root).toBe(foreign)
    expect(fallback?.source).toBe('env')
  })
})

describe('libs-sync（离线 three.js）', () => {
  const seedRuntime = (version = '0.184.0') => {
    const root = tempDir()
    const src = join(root, 'openfilm-libs', 'three')
    mkdirSync(src, { recursive: true })
    writeFileSync(join(src, 'VERSION'), `${version}\n`)
    for (const rel of THREE_FILES) {
      mkdirSync(join(src, rel, '..'), { recursive: true })
      writeFileSync(join(src, rel), `// ${rel} ${version}`)
    }
    return root
  }

  it('首次安装、再次 current、版本变化重装', () => {
    const home = tempDir()
    const runtimeRoot = seedRuntime()
    const first = syncOpenfilmLibs({ dshHome: home, runtimeRoot })
    expect(first.status).toBe('installed')
    expect(readFileSync(join(threeLibDir(home), 'three.module.js'), 'utf8')).toContain('three.module.js')
    expect(syncOpenfilmLibs({ dshHome: home, runtimeRoot }).status).toBe('current')
    const bumped = seedRuntime('0.185.0')
    expect(syncOpenfilmLibs({ dshHome: home, runtimeRoot: bumped }).status).toBe('installed')
    expect(readFileSync(join(threeLibDir(home), 'VERSION'), 'utf8').trim()).toBe('0.185.0')
  })

  it('运行时未拉取时返回 missing-source，不落任何文件', () => {
    const home = tempDir()
    const result = syncOpenfilmLibs({ dshHome: home, runtimeRoot: tempDir() })
    expect(result.status).toBe('missing-source')
    expect(() => readFileSync(join(threeLibDir(home), 'three.module.js'))).toThrow()
  })
})

describe('library-sync（项目默认目录）', () => {
  const prefsOf = (home) => JSON.parse(readFileSync(join(home, '.openfilm', 'prefs.json'), 'utf8'))

  it('无选择时写入客户端默认目录、创建目录、保留其他键', () => {
    const home = tempDir()
    const library = join(tempDir(), 'tintin-workspace')
    mkdirSync(join(home, '.openfilm'), { recursive: true })
    writeFileSync(join(home, '.openfilm', 'prefs.json'), JSON.stringify({ proxies: { on: true }, projectsFolder: null }))
    const result = syncOpenfilmLibrary({ homeDir: home, libraryDir: library })
    expect(result.status).toBe('installed')
    expect(result.folder).toBe(resolve(library))
    expect(existsSync(library)).toBe(true)
    const prefs = prefsOf(home)
    expect(prefs.projectsFolder).toBe(resolve(library))
    expect(prefs.proxies).toEqual({ on: true })
    expect(syncOpenfilmLibrary({ homeDir: home, libraryDir: library }).status).toBe('current')
  })

  it('本集成设过的旧值可迁移到新目标，用户自选不覆盖', () => {
    const home = tempDir()
    mkdirSync(join(home, '.openfilm'), { recursive: true })
    writeFileSync(join(home, '.openfilm', 'prefs.json'), JSON.stringify({ projectsFolder: 'C:\old\ws', tintinProjectsFolder: 'C:\old\ws' }))
    const next = join(tempDir(), 'openfilm')
    expect(syncOpenfilmLibrary({ homeDir: home, libraryDir: next }).status).toBe('installed')
    expect(prefsOf(home).projectsFolder).toBe(resolve(next))
    expect(prefsOf(home).tintinProjectsFolder).toBe(resolve(next))
  })

  it('用户已选其他目录时不覆盖', () => {
    const home = tempDir()
    mkdirSync(join(home, '.openfilm'), { recursive: true })
    writeFileSync(join(home, '.openfilm', 'prefs.json'), JSON.stringify({ projectsFolder: 'D:\my-films' }))
    expect(syncOpenfilmLibrary({ homeDir: home, libraryDir: join(tempDir(), 'ws') }).status).toBe('kept')
    expect(prefsOf(home).projectsFolder).toBe('D:\my-films')
  })

  it('非绝对路径拒绝', () => {
    expect(syncOpenfilmLibrary({ homeDir: tempDir(), libraryDir: 'relative/path' }).status).toBe('invalid')
  })
})



describe('parseStudioProject', () => {
  it('读 CLI 的 project 行（含空格路径）', () => {
    const out = ['project  D:\My Films\launch video', 'Studio   http://127.0.0.1:4788/open?key=x', ''].join('\n')
    expect(parseStudioProject(out)).toBe('D:\My Films\launch video')
    expect(parseStudioProject('no project here')).toBeNull()
  })
})

describe('lastStudioProject / seedStudioRecents', () => {
  it('取最近打开且仍存在的项目，否则 null', () => {
    const home = tempDir()
    const project = join(tempDir(), 'film')
    mkdirSync(project, { recursive: true })
    writeFileSync(join(home, 'studio.json'), JSON.stringify({ recent: [{ path: project }, { path: 'D:/gone/film' }] }))
    expect(lastStudioProject(home)).toBe(project)
    expect(lastStudioProject(tempDir())).toBeNull()
    writeFileSync(join(home, 'studio.json'), JSON.stringify({ recent: [{ path: 'D:/gone/film' }] }))
    expect(lastStudioProject(home)).toBeNull()
  })

  it('隔离 home 首次从共享 home 种入 recent，已有则保留', () => {
    const source = tempDir()
    const target = tempDir()
    const project = join(tempDir(), 'film')
    mkdirSync(project, { recursive: true })
    writeFileSync(join(source, 'studio.json'), JSON.stringify({ recent: [{ id: 'a', path: project, openedAt: 1 }] }))
    const seeded = seedStudioRecents({ studioHome: target, sourceHome: source })
    expect(seeded.status).toBe('seeded')
    expect(JSON.parse(readFileSync(join(target, 'studio.json'), 'utf8')).recent[0].path).toBe(project)
    expect(seedStudioRecents({ studioHome: target, sourceHome: source }).status).toBe('kept')
  })

  it('共享 home 无可用项目时不写', () => {
    const target = tempDir()
    expect(seedStudioRecents({ studioHome: target, sourceHome: tempDir() }).status).toBe('empty')
    expect(() => readFileSync(join(target, 'studio.json'))).toThrow()
  })
})

describe('openfilm project files / import channels', () => {
  const channels = createOpenfilmChannels({ sync: () => {} })
  const makeProject = () => {
    const project = tempDir()
    writeFileSync(join(project, 'film.html'), '<section></section>')
    mkdirSync(join(project, 'assets'), { recursive: true })
    writeFileSync(join(project, 'assets', 'a.png'), 'png')
    mkdirSync(join(project, 'pages'), { recursive: true })
    writeFileSync(join(project, 'pages', 'title.html'), '<p>x</p>')
    /* Studio 的文件夹: 0.5 起 .openfilm(官方 PROJECT_DIR), .film 是升级前的 —— 两个都不进 @ 清单 */
    for (const own of ['.openfilm', '.film']) {
      mkdirSync(join(project, own, 'cache'), { recursive: true })
      writeFileSync(join(project, own, 'cache', 'x.png'), 'x')
    }
    mkdirSync(join(project, 'node_modules'), { recursive: true })
    writeFileSync(join(project, 'node_modules', 'x.js'), 'x')
    return project
  }

  it('lists film project files, skipping .openfilm/.film/node_modules', async () => {
    const project = makeProject()
    const result = await channels['openfilm:projectFiles']([{ project }])
    const paths = result.files.map((file) => file.path)
    expect(result.pages.map((page) => page.path)).toEqual(['film.html'])
    expect(result.pages[0].size).toBeGreaterThan(0)
    expect(paths).toContain('assets/a.png')
    expect(paths).toContain('pages/title.html')
    expect(result.files.find((file) => file.path === 'assets/a.png').size).toBe(3)
    expect(paths.some((file) => file.startsWith('.openfilm'))).toBe(false)
    expect(paths.some((file) => file.startsWith('.film'))).toBe(false)
    expect(paths.some((file) => file.startsWith('node_modules'))).toBe(false)
  })

  it('imports into assets/upload with a unique name', async () => {
    const project = makeProject()
    const source = join(tempDir(), 'logo.png')
    writeFileSync(source, 'logo')
    const first = await channels['openfilm:importFile']([{ project, sourcePath: source, name: 'logo.png' }])
    expect(first.path).toBe('assets/upload/logo.png')
    expect(existsSync(join(project, 'assets', 'upload', 'logo.png'))).toBe(true)
    const second = await channels['openfilm:importFile']([{ project, sourcePath: source, name: 'logo.png' }])
    expect(second.path).toBe('assets/upload/logo-2.png')
  })

  it('rejects a folder that is not a film project', async () => {
    const result = await channels['openfilm:projectFiles']([{ project: tempDir() }])
    expect(result.error).toMatch(/film\.html/)
  })

  it('saves a reference picture as .openfilm/refs/<turn>-<n>.jpg and validates input', async () => {
    const project = makeProject()
    const base64 = Buffer.from('fake-jpeg-bytes').toString('base64')
    const saved = await channels['openfilm:saveRefImage']([{ project, turnId: 'local-abc', n: 2, base64 }])
    expect(saved.path).toBe('.openfilm/refs/local-abc-2.jpg')
    expect(readFileSync(join(project, '.openfilm', 'refs', 'local-abc-2.jpg'), 'utf8')).toBe('fake-jpeg-bytes')
    // 非法输入：路径穿越被消毒成安全文件名（不报错也不越界）/ 坏序号 / 空图报错
    const sanitized = await channels['openfilm:saveRefImage']([{ project, turnId: '../evil', n: 1, base64 }])
    expect(sanitized.path).toBe('.openfilm/refs/evil-1.jpg')
    expect(existsSync(join(project, '.openfilm', 'refs', 'evil-1.jpg'))).toBe(true)
    expect((await channels['openfilm:saveRefImage']([{ project, turnId: 't', n: 0, base64 }])).error).toBeTruthy()
    expect((await channels['openfilm:saveRefImage']([{ project, turnId: 't', n: 1, base64: '' }])).error).toBeTruthy()
  })
})

describe('openfilm currentProject channel', () => {
  it('reads studio.json recent[0] as the current project without starting Studio', async () => {
    const home = tempDir()
    const proj = tempDir()
    writeFileSync(join(home, 'studio.json'), JSON.stringify({ recent: [{ path: proj }, { path: 'D:/gone/film' }] }))
    const previous = process.env.OPENFILM_HOME
    process.env.OPENFILM_HOME = home
    try {
      const channels = createOpenfilmChannels({ sync: () => {} })
      const result = await channels['openfilm:currentProject']([])
      expect(result.project).toBe(proj)
    } finally {
      if (previous === undefined) delete process.env.OPENFILM_HOME
      else process.env.OPENFILM_HOME = previous
    }
  })

  it('returns empty when no studio home exists', async () => {
    const home = tempDir()
    const previous = process.env.OPENFILM_HOME
    process.env.OPENFILM_HOME = join(home, 'missing')
    try {
      const channels = createOpenfilmChannels({ sync: () => {} })
      const result = await channels['openfilm:currentProject']([])
      expect(result.project).toBe('')
    } finally {
      if (previous === undefined) delete process.env.OPENFILM_HOME
      else process.env.OPENFILM_HOME = previous
    }
  })
})

describe('openfilm skills channel', () => {
  it('merges native skills with the server registry and installed state', async () => {
    const home = tempDir()
    mkdirSync(join(home, 'skills', 'installed-one'), { recursive: true })
    writeFileSync(join(home, 'skills', 'installed-one', 'SKILL.md'), '---\nname: installed-one\ndescription: x\n---\n\n# body\n')
    const previous = process.env.DSH_HOME
    process.env.DSH_HOME = home
    const calls: string[] = []
    const channels = createOpenfilmChannels({
      sync: () => {},
      httpRequest: async (method: string, path: string) => {
        calls.push(`${method} ${path}`)
        return { data: { ok: true, skills: [
          { id: 'installed-one', name: '本地技能', description: '已安装的服务端技能' },
          { id: 'remote-one', name: '服务端技能', description: '未安装' },
        ] } }
      },
    })
    try {
      const result = await channels['openfilm:skills']([])
      expect(calls).toEqual(['GET /skills'])
      expect(Array.isArray(result.native)).toBe(true)
      if (result.native.length) {
        expect(result.native[0].name).toBeTruthy()
        expect(result.native[0].cover).toMatch(/openfilm-skill-covers/)
      }
      expect(result.server.find((skill: any) => skill.id === 'installed-one')).toMatchObject({ installed: true, name: '本地技能' })
      expect(result.server.find((skill: any) => skill.id === 'remote-one')).toMatchObject({ installed: false })
    } finally {
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
    }
  })

  it('returns an empty server group without httpRequest', async () => {
    const result = await createOpenfilmChannels({ sync: () => {} })['openfilm:skills']([])
    expect(result.server).toEqual([])
  })
})

describe('tintin provider 接线（server.openfilmCompat，2026-11-09 用户裁决：一等 provider 取代假 OpenAI）', () => {
  it('mergeTinTinProvider 补未设置的动词、把假 OpenAI 的旧选择迁到 tintin；真 openai key 与人的其它选择不动', () => {
    expect(mergeTinTinProvider({ use: { asr: 'elevenlabs' }, keys: { elevenlabs: 'k' } }).use).toEqual({ asr: 'elevenlabs', tts: 'tintin', music: 'tintin', sfx: 'tintin', cutout: 'tintin', image: 'tintin', 'image-search': 'tintin', video: 'tintin' })
    expect(mergeTinTinProvider({ use: { tts: 'openai' }, keys: {} }).use.tts).toBe('tintin')
    expect(mergeTinTinProvider({ use: { tts: 'openai' }, keys: { openai: 'real' } }).use.tts).toBe('openai')
    const filled = mergeTinTinProvider({})
    expect(filled.use.tts).toBe('tintin')
    expect(filled.use.music).toBe('tintin')
    expect(filled.use.video).toBe('tintin')
  })

  it('syncProvidersAt openaiCompat=true 时隔离 home 补 use.asr 指向 tintin 且幂等；缺省不动 use', () => {
    const file = join(tempDir(), 'providers.json')
    expect(syncProvidersAt({ filePath: file, serverUrl: 'http://a:1', openaiCompat: true }).changed).toBe(true)
    const stored = JSON.parse(readFileSync(file, 'utf8'))
    expect(stored.use.asr).toBe('tintin')
    expect(stored.custom[0].id).toBe(TINTIN_SERVICE_ID)
    expect(syncProvidersAt({ filePath: file, serverUrl: 'http://a:1', openaiCompat: true }).changed).toBe(false)
    const plain = syncProvidersAt({ filePath: join(tempDir(), 'plain.json'), serverUrl: 'http://a:1' })
    expect(JSON.parse(readFileSync(plain.path, 'utf8')).use).toBeUndefined()
  })

  it('studioEnv 注入 TINTIN_SERVER_URL（tintin provider 的连接判据）；已注入时不重复', () => {
    const root = tempDir()
    const injected = studioEnv(null, { DSH_HOME: root }, { openaiCompatUrl: 'http://10.118.47.54:8000/' })
    expect(injected.TINTIN_SERVER_URL).toBe('http://10.118.47.54:8000')
    expect(injected.OPENAI_API_KEY).toBeUndefined()
    expect(injected.OPENFILM_OPENAI_URL).toBeUndefined()
    const keepEnv = studioEnv(null, { DSH_HOME: root, TINTIN_SERVER_URL: 'http://x:1' }, { openaiCompatUrl: 'http://x:1' })
    expect(keepEnv.TINTIN_SERVER_URL).toBe('http://x:1')
    const noCompat = studioEnv(null, { DSH_HOME: root }, { openaiCompatUrl: '' })
    expect(noCompat.TINTIN_SERVER_URL).toBeUndefined()
  })
})

describe('restoreOpenfilmLibraryPrefs（1119 裁决：官方家 prefs 注入撤销）', () => {
  const prefsOf = (home) => JSON.parse(readFileSync(join(home, '.openfilm', 'prefs.json'), 'utf8'))

  it('注入态（projectsFolder==标记）→ 两键都删,官方默认生效', () => {
    const home = tempDir()
    const ws = resolve(join(tempDir(), 'tintin-workspace'))
    mkdirSync(join(home, '.openfilm'), { recursive: true })
    writeFileSync(join(home, '.openfilm', 'prefs.json'), JSON.stringify({ projectsFolder: ws, tintinProjectsFolder: ws, proxies: { on: true } }))
    expect(restoreOpenfilmLibraryPrefs({ homeDir: home }).status).toBe('restored')
    const prefs = prefsOf(home)
    expect(prefs.projectsFolder).toBeUndefined()
    expect(prefs.tintinProjectsFolder).toBeUndefined()
    expect(prefs.proxies).toEqual({ on: true })
  })

  it('用户自选目录（projectsFolder≠标记）→ 只删标记,保留自选', () => {
    const home = tempDir()
    mkdirSync(join(home, '.openfilm'), { recursive: true })
    writeFileSync(join(home, '.openfilm', 'prefs.json'), JSON.stringify({ projectsFolder: 'D:\my-films', tintinProjectsFolder: 'C:\old\ws' }))
    expect(restoreOpenfilmLibraryPrefs({ homeDir: home }).status).toBe('released')
    const prefs = prefsOf(home)
    expect(prefs.projectsFolder).toBe('D:\my-films')
    expect(prefs.tintinProjectsFolder).toBeUndefined()
  })

  it('无标记键→完全不动（幂等）', () => {
    const home = tempDir()
    mkdirSync(join(home, '.openfilm'), { recursive: true })
    writeFileSync(join(home, '.openfilm', 'prefs.json'), JSON.stringify({ projectsFolder: 'D:\mine' }))
    expect(restoreOpenfilmLibraryPrefs({ homeDir: home }).status).toBe('absent')
    expect(prefsOf(home).projectsFolder).toBe('D:\mine')
  })
})

/* 无头壳门(2026-12-12 随 OpenFilm 0.5.5 升级):拉起 Studio 前先有无头壳。0.4→0.5.5 换了 Chromium 版本,升级
   机器的通道 home 里只有旧版;运行时在 45s 启动超时里自己走主源下载,被限速的链路每次都超时。 */
describe('ensureStudioBrowser（0.5.5 运行时画页面用的无头壳）', () => {
  const MIRROR = 'https://cdn.npmmirror.com/binaries/playwright'
  /* 假的 playwright-core cli.js:每次调用取 plan.json 的下一步(hang = 留一个 detached 孙进程后一直跑,ok = 落盘
     7 号无头壳,其余 = 退出码 3),并把 `<参数>@<下载源>` 追加进 calls.log */
  const FAKE_PLAYWRIGHT = `
const { appendFileSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { spawn } = require('node:child_process')
const { join } = require('node:path')
const here = __dirname
const directory = process.env.PLAYWRIGHT_BROWSERS_PATH
const log = join(here, 'calls.log')
appendFileSync(log, process.argv.slice(2).join(' ') + '@' + (process.env.PLAYWRIGHT_DOWNLOAD_HOST ?? 'primary') + '\\n')
const step = JSON.parse(readFileSync(join(here, 'plan.json'), 'utf8'))[readFileSync(log, 'utf8').trim().split('\\n').length - 1] ?? 'fail'
if (step === 'hang') {
  const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: true })
  writeFileSync(join(here, 'grandchild.pid'), String(grandchild.pid))
  setInterval(() => {}, 1000)
} else if (step === 'ok') {
  const dir = join(directory, 'chromium_headless_shell-7')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'INSTALLATION_COMPLETE'), '')
} else process.exitCode = 3
`
  /* 一份运行时布局:清单要 7 号无头壳,浏览器目录是空的 */
  const seedRuntime = () => {
    const root = tempDir()
    const playwright = join(root, 'openfilm', 'node_modules', 'playwright-core')
    mkdirSync(join(root, 'openfilm', 'bin'), { recursive: true })
    mkdirSync(join(root, 'openfilm', 'node_modules', 'openfilm', 'bin'), { recursive: true })
    /* 空的 node 占位:让 resolveOpenfilmRuntime 认这份假运行时(不落到开发机的 staging),真去执行会报错 */
    writeFileSync(join(root, 'openfilm', 'bin', process.platform === 'win32' ? 'node.exe' : 'node'), '')
    writeFileSync(join(root, 'openfilm', 'node_modules', 'openfilm', 'bin', 'openfilm.mjs'), '')
    mkdirSync(playwright, { recursive: true })
    writeFileSync(join(playwright, 'browsers.json'), JSON.stringify({ browsers: [{ name: 'chromium', revision: '7' }, { name: 'chromium-headless-shell', revision: '7' }] }))
    writeFileSync(join(playwright, 'cli.js'), FAKE_PLAYWRIGHT)
    const browsers = join(root, 'browsers')
    mkdirSync(browsers, { recursive: true })
    return {
      root,
      browsers,
      marker: join(browsers, 'chromium_headless_shell-7', 'INSTALLATION_COMPLETE'),
      runtime: { root, node: process.execPath, cli: join(root, 'openfilm', 'node_modules', 'openfilm', 'bin', 'openfilm.mjs'), browsers },
      plan: (steps: string[]) => writeFileSync(join(playwright, 'plan.json'), JSON.stringify(steps)),
      grandchildPid: () => Number(readFileSync(join(playwright, 'grandchild.pid'), 'utf8')),
      calls: () => (existsSync(join(playwright, 'calls.log')) ? readFileSync(join(playwright, 'calls.log'), 'utf8').trim().split('\n') : []),
    }
  }
  const landed = (marker: string) => {
    mkdirSync(dirname(marker), { recursive: true })
    writeFileSync(marker, '')
  }
  const gone = async (pid: number) => {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      try { process.kill(pid, 0) } catch { return true }
      await new Promise((done) => setTimeout(done, 100))
    }
    return false
  }

  it('studioBrowser 按运行时自带清单的版本认就位标记:别的版本不算;目录或清单说不清时不拦', () => {
    const test = seedRuntime()
    const env = { PLAYWRIGHT_BROWSERS_PATH: test.browsers }
    expect(studioBrowser(test.runtime, env)).toEqual({ ready: false, marker: test.marker, cli: join(test.root, 'openfilm', 'node_modules', 'playwright-core', 'cli.js') })
    landed(join(test.browsers, 'chromium_headless_shell-1228', 'INSTALLATION_COMPLETE'))
    expect(studioBrowser(test.runtime, env).ready).toBe(false)
    landed(test.marker)
    expect(studioBrowser(test.runtime, env).ready).toBe(true)
    expect(studioBrowser(test.runtime, { PLAYWRIGHT_BROWSERS_PATH: undefined }).ready).toBe(true)
    writeFileSync(join(test.root, 'openfilm', 'node_modules', 'playwright-core', 'browsers.json'), '{')
    expect(studioBrowser(test.runtime, env).ready).toBe(true)
  })

  it('已就位:立即放行,不拉起任何安装', async () => {
    const test = seedRuntime()
    test.plan(['fail'])
    landed(test.marker)
    await expect(ensureStudioBrowser(test.runtime, { PLAYWRIGHT_BROWSERS_PATH: test.browsers })).resolves.toEqual({ ready: true, waitedMs: 0 })
    expect(test.calls()).toEqual([])
  })

  it('没就位:自己从镜像装无头壳(就是运行时画页面要的那一个)', async () => {
    const test = seedRuntime()
    test.plan(['ok'])
    await expect(ensureStudioBrowser(test.runtime, { PLAYWRIGHT_BROWSERS_PATH: test.browsers })).resolves.toMatchObject({ ready: true })
    expect(test.calls()).toEqual([`install chromium-headless-shell@${MIRROR}`])
    expect(existsSync(test.marker)).toBe(true)
  })

  it('主进程的补齐先装好:等到标记就走,自己拉起的那一份整树停掉', async () => {
    const test = seedRuntime()
    test.plan(['hang'])
    const timer = setTimeout(() => landed(test.marker), 800)
    const startedAt = Date.now()
    await expect(ensureStudioBrowser(test.runtime, { PLAYWRIGHT_BROWSERS_PATH: test.browsers }, { timeoutMs: 8000 })).resolves.toMatchObject({ ready: true })
    clearTimeout(timer)
    expect(Date.now() - startedAt).toBeLessThan(4000)
    expect(await gone(test.grandchildPid())).toBe(true)
  })

  it('到上限还没好:照实报未就位,整树停掉自己拉起的安装,之后不再有任何落盘', async () => {
    const test = seedRuntime()
    test.plan(['hang'])
    const startedAt = Date.now()
    await expect(ensureStudioBrowser(test.runtime, { PLAYWRIGHT_BROWSERS_PATH: test.browsers }, { timeoutMs: 700 })).resolves.toMatchObject({ ready: false })
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(600)
    expect(await gone(test.grandchildPid())).toBe(true)
    expect(existsSync(test.marker)).toBe(false)
  })

  it('自己的安装先失败了:给主进程那一份 2s,然后照实报未就位', async () => {
    const test = seedRuntime()
    test.plan(['fail'])
    const startedAt = Date.now()
    await expect(ensureStudioBrowser(test.runtime, { PLAYWRIGHT_BROWSERS_PATH: test.browsers })).resolves.toMatchObject({ ready: false })
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(1800)
  })

  it('两个打开通道:无头壳没就位就报「尚未就位」,不进 Studio 启动', async () => {
    const test = seedRuntime()
    test.plan(['fail'])
    vi.stubEnv('TINTIN_BIN_DIR', join(test.root, 'bin'))
    vi.stubEnv('PLAYWRIGHT_BROWSERS_PATH', test.browsers)
    try {
      /* 运行时的 node.exe 不存在:真进了 startStudio 会报「OpenFilm CLI 启动失败」,而不是下面这句 */
      const channels = createOpenfilmChannels({ sync: () => {} })
      await expect(channels['openfilm:studio']({})).resolves.toEqual({ error: STUDIO_BROWSER_PENDING })
      mkdirSync(join(test.root, 'film'), { recursive: true })
      writeFileSync(join(test.root, 'film', 'film.html'), '')
      await expect(channels['openfilm:openProject']([{ project: join(test.root, 'film') }])).resolves.toEqual({ error: STUDIO_BROWSER_PENDING })
    } finally {
      vi.unstubAllEnvs()
    }
  }, 20_000)
})
