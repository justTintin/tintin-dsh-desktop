// tests/tintin-channel-seams.spec.ts — 通道与 Next 引导之间的接缝(数据目录交接 / 日志桥 / 主窗口交接 /
// 原生对话框 IPC / 首启播种),即上游 v2.0.24-next 换框架后 TinTin 主进程能力重新接线的那一层。
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tinTinChannelHome, tinTinLocationRoot } from '../src/tintin/channel-home.ts'
import { APP_DOCUMENT_ORIGIN, isAppDocumentSender, registerTinTinDialogChannels, type DialogSenderEvent } from '../src/tintin/dialog-channels.ts'
import { runtimeFilmBrowsersDir } from '../src/tintin/film-browsers.ts'
import { seedTinTinDefaults } from '../src/tintin/first-boot.ts'
import { DATA_DIRECTORY_VARIABLE } from '../src/data-directory.ts'
import { DESKTOP_PICK_FOLDER_CHANNEL } from '../src/tintin/pick-folder-contract.ts'
import { DESKTOP_SAVE_FILE_PICKER_CHANNEL } from '../src/tintin/save-file-picker-contract.ts'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
const temporary = (prefix: string) => { const root = mkdtempSync(join(tmpdir(), prefix)); roots.push(root); return root }

describe('the channel home follows the framework data directory', () => {
  it('is ~/.dsh-tintin below the user home, or the variable when it is set', () => {
    const { homeDir, source } = tinTinChannelHome({ environment: {}, homeDirectory: 'C:\\users\\tintin' })
    expect(homeDir).toBe(join('C:\\users\\tintin', '.dsh-tintin'))
    expect(source).toBe('default')
    const chosen = tinTinChannelHome({ environment: { [DATA_DIRECTORY_VARIABLE]: join(tmpdir(), 'elsewhere') }, homeDirectory: 'C:\\users\\tintin' })
    expect(chosen.homeDir).toBe(join(tmpdir(), 'elsewhere'))
    expect(chosen.source).toBe('environment')
  })
  it('is the directory chosen in the app when one is recorded, and records where it came from', () => {
    const root = temporary('tintin-home-choice-')
    const chosen = join(root, 'chosen-home')
    mkdirSync(chosen)
    const locationRoot = tinTinLocationRoot(true, () => root, join(root, 'dev'))
    // Packaged copies record the choice below the app-data directory, development trees below the package.
    expect(locationRoot).toBe(join(root, 'TinTin', 'home'))
    expect(tinTinLocationRoot(false, () => root, join(root, 'dev'))).toBe(join(root, 'dev', '.desktop-next', 'home'))
    expect(tinTinChannelHome({ locationRoot, environment: {}, homeDirectory: root }).source).toBe('default')
    mkdirSync(locationRoot, { recursive: true })
    writeFileSync(join(locationRoot, 'desktop-next-location.json'), JSON.stringify({ home: chosen }))
    expect(tinTinChannelHome({ locationRoot, environment: { [DATA_DIRECTORY_VARIABLE]: join(root, 'variable') }, homeDirectory: root }))
      .toEqual({ homeDir: chosen, source: 'desktop' })
  })
  it('is where the film agent browsers download', () => {
    const { homeDir } = tinTinChannelHome({ environment: {}, homeDirectory: 'C:\\users\\tintin' })
    expect(runtimeFilmBrowsersDir({ homeDirectory: 'C:\\users\\tintin' })).toBe(join(homeDir, 'playwright-browsers'))
    // A caller that already resolved the home hands it over rather than resolving a second one.
    expect(runtimeFilmBrowsersDir({ homeDir: join('D:', 'elsewhere') })).toBe(join('D:', 'elsewhere', 'playwright-browsers'))
  })
})

// The bridge keeps process-wide state; each case loads it afresh, as a launch does.
async function bridge() {
  vi.resetModules()
  return await import('../src/tintin/runtime-bridge.ts')
}

describe('the runtime bridge', () => {
  it('keeps what was logged before the bootstrap attached and replays it', async () => {
    const runtime = await bridge()
    expect(runtime.diagnosticLog({ source: 'tintin-test', event: 'early' })).toBeUndefined()
    const record = vi.fn()
    runtime.attachTinTinRuntime({ home: join(tmpdir(), 'home-a'), record })
    expect(record).toHaveBeenCalledTimes(1)
    expect(record.mock.calls[0]![0]).toMatchObject({ source: 'tintin-test', event: 'early' })
    runtime.diagnosticLog({ source: 'tintin-test', event: 'late' })
    expect(record).toHaveBeenCalledTimes(2)
    // A sink that throws never turns a log line into a failure.
    runtime.attachTinTinRuntime({ home: join(tmpdir(), 'home-a'), record: () => { throw new Error('sink is gone') } })
    expect(() => runtime.diagnosticLog({ source: 'tintin-test', event: 'after-sink-failure' })).not.toThrow()
  })
  it('runs a startup listener at hand-over, and at once when it registers after it', async () => {
    const runtime = await bridge()
    const before = vi.fn()
    runtime.onTinTinRuntimeAttached(before)
    expect(before).not.toHaveBeenCalled()
    runtime.attachTinTinRuntime({ home: join(tmpdir(), 'home-b'), record: () => {} })
    expect(before).toHaveBeenCalledOnce()
    const after = vi.fn()
    runtime.onTinTinRuntimeAttached(after)
    expect(after).toHaveBeenCalledOnce()
    expect(after.mock.calls[0]![0].home).toBe(join(tmpdir(), 'home-b'))
    // Each hand-over reaches a listener once.
    runtime.attachTinTinRuntime({ home: join(tmpdir(), 'home-c'), record: () => {} })
    expect(after).toHaveBeenCalledOnce()
    expect(before).toHaveBeenCalledOnce()
    expect(runtime.attachedChannelHome()).toBe(join(tmpdir(), 'home-c'))
  })
  it('hands each main window to the channel, and to no one until the channel asked', async () => {
    const runtime = await bridge()
    const window = { on: vi.fn() }
    expect(() => runtime.attachTinTinMainWindow(window as never)).not.toThrow()
    const listener = vi.fn()
    runtime.onTinTinMainWindow(listener)
    runtime.attachTinTinMainWindow(window as never)
    runtime.attachTinTinMainWindow(window as never)
    expect(listener).toHaveBeenCalledTimes(2)
    // A later registration replaces the earlier one: one handler owns the windows.
    const later = vi.fn()
    runtime.onTinTinMainWindow(later)
    runtime.attachTinTinMainWindow(window as never)
    expect(later).toHaveBeenCalledOnce()
    expect(listener).toHaveBeenCalledTimes(2)
  })
})

describe('the native dialog channels', () => {
  /** A main window whose webContents is the application document, as the bootstrap creates it. */
  function mainWindow(url = `${APP_DOCUMENT_ORIGIN}index.html`) {
    const frame = { url }
    const contents = { mainFrame: frame }
    return { window: { webContents: contents, isDestroyed: () => false }, frame, contents }
  }
  const event = (contents: unknown, frame: unknown): DialogSenderEvent => ({ sender: contents as never, senderFrame: frame as never })

  it('accepts only the main window itself, its main frame and the application document', () => {
    const { window, frame, contents } = mainWindow()
    expect(isAppDocumentSender(event(contents, frame), window)).toBe(true)
    // A subframe of the application document, another window's contents, a destroyed window, no frame.
    expect(isAppDocumentSender(event(contents, { url: `${APP_DOCUMENT_ORIGIN}frame.html` }), window)).toBe(false)
    expect(isAppDocumentSender(event({ mainFrame: frame }, frame), window)).toBe(false)
    expect(isAppDocumentSender(event(contents, null), window)).toBe(false)
    expect(isAppDocumentSender(event(contents, frame), { ...window, isDestroyed: () => true })).toBe(false)
    expect(isAppDocumentSender(event(contents, frame), null)).toBe(false)
    // The right frame under another origin: the Settings/Recovery shell, a Platform page, the web.
    const foreign = (url: string) => ({ window: { webContents: contents, isDestroyed: () => false }, contents, frame: { url } })
    expect(isAppDocumentSender(event(contents, { url: 'dsh-app://shell/index.html' }), foreign('dsh-app://shell/index.html').window)).toBe(false)
    expect(isAppDocumentSender(event(contents, { url: 'https://example.com/' }), foreign('https://example.com/').window)).toBe(false)
    // A look-alike origin is not the application document either.
    expect(isAppDocumentSender(event(contents, { url: 'dsh-app://app.evil/index.html' }), foreign('dsh-app://app.evil/index.html').window)).toBe(false)
  })

  function fixture(options: { cancelled?: boolean; files?: string[]; filePath?: string; main?: ReturnType<typeof mainWindow> } = {}) {
    const main = options.main ?? mainWindow()
    const handlers = new Map<string, (event: unknown, params: unknown) => Promise<unknown>>()
    const showSaveDialog = vi.fn(async (_window: unknown, _dialogOptions: unknown) => ({ canceled: options.cancelled ?? false, filePath: options.filePath ?? 'D:\\downloads\\clip.mp4' }))
    const showOpenDialog = vi.fn(async (_window: unknown, _dialogOptions: unknown) => ({ canceled: options.cancelled ?? false, filePaths: options.files ?? ['D:\\films\\export'] }))
    registerTinTinDialogChannels({
      ipcMain: { handle: (channel, handler) => { handlers.set(channel, handler as never) } },
      dialog: { showSaveDialog, showOpenDialog } as never,
      downloadsDirectory: () => 'D:\\downloads',
      mainWindow: () => main.window,
      windowOf: () => 'the-window' as never,
    })
    // A sender that names no frame sends no frame: `null` is a value here, not "use the main one".
    const invoke = (channel: string, params?: unknown, sender: { contents?: unknown; frame?: unknown } = {}) =>
      handlers.get(channel)!({ sender: sender.contents ?? main.contents, senderFrame: 'frame' in sender ? sender.frame : main.frame }, params)
    return { main, handlers, invoke, showSaveDialog, showOpenDialog }
  }

  it('refuses a sender that is not the application document before any dialog opens', async () => {
    const { invoke, showSaveDialog, showOpenDialog, main } = fixture()
    const other = mainWindow('dsh-app://shell/index.html')
    for (const channel of [DESKTOP_SAVE_FILE_PICKER_CHANNEL, DESKTOP_PICK_FOLDER_CHANNEL]) {
      await expect(invoke(channel, {}, { contents: other.contents, frame: other.frame })).rejects.toThrow(/untrusted .* sender/u)
      await expect(invoke(channel, {}, { frame: null })).rejects.toThrow(/untrusted .* sender/u)
    }
    // The right frame on another window's webContents is still not the main window.
    await expect(invoke(DESKTOP_SAVE_FILE_PICKER_CHANNEL, {}, { contents: {} })).rejects.toThrow(/untrusted save-file picker sender/u)
    expect(showSaveDialog).not.toHaveBeenCalled()
    expect(showOpenDialog).not.toHaveBeenCalled()
    expect(main.frame.url).toBe(`${APP_DOCUMENT_ORIGIN}index.html`)
  })

  it('saves to the path the user chose, and to the Downloads directory for a bare file name', async () => {
    const { invoke, showSaveDialog } = fixture()
    expect(await invoke(DESKTOP_SAVE_FILE_PICKER_CHANNEL, { title: '导出', defaultPath: 'cut-final.mp4', filters: [{ name: 'Video', extensions: ['mp4'] }] }))
      .toBe('D:\\downloads\\clip.mp4')
    expect(showSaveDialog).toHaveBeenLastCalledWith('the-window', {
      title: '导出', defaultPath: join('D:\\downloads', 'cut-final.mp4'), filters: [{ name: 'Video', extensions: ['mp4'] }],
    })
    // A full path stays as given; a missing title, a non-object or a list falls back without throwing.
    await invoke(DESKTOP_SAVE_FILE_PICKER_CHANNEL, { defaultPath: 'E:\\films\\draft.mp4' })
    expect(showSaveDialog.mock.calls[1]![1]).toEqual({ title: 'Save', defaultPath: 'E:\\films\\draft.mp4' })
    await invoke(DESKTOP_SAVE_FILE_PICKER_CHANNEL, ['nope'])
    expect(showSaveDialog.mock.calls[2]![1]).toEqual({ title: 'Save' })
    expect(await invoke(DESKTOP_SAVE_FILE_PICKER_CHANNEL, undefined)).toBe('D:\\downloads\\clip.mp4')
  })

  it('answers null when the user cancels either dialog', async () => {
    const { invoke } = fixture({ cancelled: true })
    expect(await invoke(DESKTOP_SAVE_FILE_PICKER_CHANNEL, {})).toBeNull()
    expect(await invoke(DESKTOP_PICK_FOLDER_CHANNEL, {})).toBeNull()
    const empty = fixture({ files: [] })
    expect(await empty.invoke(DESKTOP_PICK_FOLDER_CHANNEL, {})).toBeNull()
  })

  it('picks one folder with the OpenFilm semantics', async () => {
    const { invoke, showOpenDialog } = fixture()
    expect(await invoke(DESKTOP_PICK_FOLDER_CHANNEL, { title: '导出到', defaultPath: 'D:\\films' })).toBe('D:\\films\\export')
    expect(showOpenDialog).toHaveBeenLastCalledWith('the-window', {
      title: '导出到', properties: ['openDirectory', 'createDirectory'], defaultPath: 'D:\\films',
    })
    await invoke(DESKTOP_PICK_FOLDER_CHANNEL)
    expect(showOpenDialog.mock.calls[1]![1]).toEqual({ title: '选择文件夹', properties: ['openDirectory', 'createDirectory'] })
  })

  it('stops serving a main window once the bootstrap has replaced it', async () => {
    const first = mainWindow()
    const { invoke } = fixture({ main: first })
    const second = mainWindow()
    second.window.isDestroyed = () => false
    // The dialog channel reads the window the bootstrap hands over now, not the one that existed at registration.
    const handlers = new Map<string, (event: unknown, params: unknown) => Promise<unknown>>()
    let current: ReturnType<typeof mainWindow>['window'] = first.window
    registerTinTinDialogChannels({
      ipcMain: { handle: (channel, handler) => { handlers.set(channel, handler as never) } },
      dialog: { showSaveDialog: async () => ({ canceled: true, filePath: '' }), showOpenDialog: async () => ({ canceled: true, filePaths: [] }) } as never,
      downloadsDirectory: () => 'D:\\downloads', mainWindow: () => current as never, windowOf: () => null,
    })
    await expect(handlers.get(DESKTOP_SAVE_FILE_PICKER_CHANNEL)!({ sender: first.contents, senderFrame: first.frame }, {})).resolves.toBeNull()
    current = second.window
    await expect(handlers.get(DESKTOP_SAVE_FILE_PICKER_CHANNEL)!({ sender: first.contents, senderFrame: first.frame }, {})).rejects.toThrow(/untrusted/u)
  })
})

describe('the first-boot seed', () => {
  it('writes the bridge store into the home the bootstrap resolved, once, and only a real legacy address', () => {
    const root = temporary('tintin-seed-')
    const home = join(root, 'home')
    // No legacy client config: the store is written with an empty URL, for the first-boot wizard to fill in.
    seedTinTinDefaults(join(root, 'appdata'), home)
    expect(JSON.parse(readFileSync(join(home, 'tintin', 'config.json'), 'utf8'))).toEqual({ server: { url: '' } })
    // A URL the user configured later always wins.
    writeFileSync(join(home, 'tintin', 'config.json'), JSON.stringify({ server: { url: 'https://mine.example' } }))
    seedTinTinDefaults(join(root, 'appdata'), home)
    expect(JSON.parse(readFileSync(join(home, 'tintin', 'config.json'), 'utf8'))).toEqual({ server: { url: 'https://mine.example' } })
    // The legacy client's server.json seeds a fresh home.
    const legacy = join(root, 'appdata', 'tintin-client-electron', 'config')
    mkdirSync(legacy, { recursive: true })
    writeFileSync(join(legacy, 'server.json'), JSON.stringify({ server: { url: 'https://legacy.example/' } }))
    const fresh = join(root, 'fresh')
    seedTinTinDefaults(join(root, 'appdata'), fresh)
    expect(JSON.parse(readFileSync(join(fresh, 'tintin', 'config.json'), 'utf8'))).toEqual({ server: { url: 'https://legacy.example' } })
    // A home that cannot be created (its parent is a file) is reported, never thrown: provisioning must not block startup.
    writeFileSync(join(root, 'blocker'), 'a file')
    expect(() => seedTinTinDefaults(undefined, join(root, 'blocker', 'home'))).not.toThrow()
    expect(existsSync(join(root, 'blocker', 'home'))).toBe(false)
  })
})
