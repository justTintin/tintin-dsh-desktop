/**
 * 原生「保存文件 / 选择文件夹」对话框的 IPC 处理器（TinTin 通道专属）。
 *
 * 2026-12-11 随上游 v2.0.24-next 迁入，自旧框架壳的 electron-shell-generation.ts 逐分支沿用：
 * Next 壳不再有通用 IPC 桥，`dshDesktopSaveFilePicker` / `dshDesktopFolderPicker` 改由通道
 * 自己的 preload 包装层（src/tintin/tintin-preload-app.ts）暴露，处理器落到这里。只服务
 * 主窗口主框架：发送方必须是引导交接的主窗口自己的 webContents、其主框架、`dsh-app://app/` 源。
 */
import type { BrowserWindow, Dialog, IpcMain, OpenDialogOptions, SaveDialogOptions, WebContents } from 'electron'
import { join } from 'node:path'
import { DESKTOP_PICK_FOLDER_CHANNEL, type DesktopPickFolderRequest } from './pick-folder-contract.ts'
import { DESKTOP_SAVE_FILE_PICKER_CHANNEL, type DesktopSaveFilePickerRequest } from './save-file-picker-contract.ts'

/** 应用页文档的源（src/main.ts 的 APP_URL）。 */
export const APP_DOCUMENT_ORIGIN = 'dsh-app://app/'

/** 一次调用里处理器用到的发送方身份。 */
export interface DialogSenderEvent {
  readonly sender: WebContents
  readonly senderFrame: { readonly url: string } | null
}

/** 发送方校验用到的窗口身份：是否还在、它自己的 webContents 与主框架。 */
export interface MainWindowIdentity {
  readonly isDestroyed: () => boolean
  readonly webContents: { readonly mainFrame: { readonly url: string } }
}

/**
 * 发送方是否就是应用页文档本身：主窗口自己的 webContents、它的主框架、应用页源。
 * 子框架、别的窗口（设置/恢复壳、登录窗、对话框）与其它源一律拒绝。
 */
export function isAppDocumentSender(event: DialogSenderEvent, mainWindow: MainWindowIdentity | null): boolean {
  if (mainWindow === null || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return false
  const frame = event.senderFrame
  return frame !== null && frame === mainWindow.webContents.mainFrame && frame.url.startsWith(APP_DOCUMENT_ORIGIN)
}

export interface TinTinDialogChannelOptions {
  readonly ipcMain: Pick<IpcMain, 'handle'>
  readonly dialog: Pick<Dialog, 'showSaveDialog' | 'showOpenDialog'>
  /** 系统下载目录：调用方只给裸文件名时保存对话框的默认落点。 */
  readonly downloadsDirectory: () => string
  /** 引导经 attachTinTinMainWindow 交接的主窗口；没有则为 null。 */
  readonly mainWindow: () => MainWindowIdentity | null
  /** webContents → 所属窗口（注入 Electron 的 BrowserWindow.fromWebContents）。 */
  readonly windowOf: (contents: WebContents) => BrowserWindow | null
}

function asRecord(params: unknown): Record<string, unknown> {
  return params !== null && typeof params === 'object' && !Array.isArray(params) ? params as Record<string, unknown> : {}
}

/** Register the two dialog channels; call once per process. */
export function registerTinTinDialogChannels(options: TinTinDialogChannelOptions): void {
  const assertSender = (event: DialogSenderEvent, name: string): void => {
    if (!isAppDocumentSender(event, options.mainWindow())) throw new Error(`dsh-plugin-desktop-tintin: untrusted ${name} sender`)
  }
  options.ipcMain.handle(DESKTOP_SAVE_FILE_PICKER_CHANNEL, async (event, params: unknown) => {
    assertSender(event, 'save-file picker')
    const p = asRecord(params) as unknown as DesktopSaveFilePickerRequest
    const dialogOptions: SaveDialogOptions = { title: typeof p.title === 'string' && p.title ? p.title : 'Save' }
    if (typeof p.defaultPath === 'string' && p.defaultPath) {
      // 裸文件名（调用方只给文件名）→ 默认落系统下载目录（2026-10-12 用户裁决：
      // 点下载=弹保存对话框、默认 Windows 下载路径）
      dialogOptions.defaultPath = /[\\/]/.test(p.defaultPath) ? p.defaultPath : join(options.downloadsDirectory(), p.defaultPath)
    }
    if (Array.isArray(p.filters)) dialogOptions.filters = [...p.filters]
    const win = options.windowOf(event.sender)
    const ret = win ? await options.dialog.showSaveDialog(win, dialogOptions) : await options.dialog.showSaveDialog(dialogOptions)
    return ret.canceled || !ret.filePath ? null : ret.filePath
  })
  options.ipcMain.handle(DESKTOP_PICK_FOLDER_CHANNEL, async (event, params: unknown) => {
    assertSender(event, 'pick-folder')
    const p = asRecord(params) as unknown as DesktopPickFolderRequest
    // OpenFilm 的 openfilm:native:pick-folder 同款语义：title/defaultPath + openDirectory/createDirectory，取消=null
    const dialogOptions: OpenDialogOptions = {
      title: typeof p.title === 'string' && p.title ? p.title : '选择文件夹',
      properties: ['openDirectory', 'createDirectory'],
    }
    if (typeof p.defaultPath === 'string' && p.defaultPath) dialogOptions.defaultPath = p.defaultPath
    const win = options.windowOf(event.sender)
    const ret = win ? await options.dialog.showOpenDialog(win, dialogOptions) : await options.dialog.showOpenDialog(dialogOptions)
    return ret.canceled || !ret.filePaths.length ? null : ret.filePaths[0]!
  })
}
