/**
 * TinTin's application-page preload (channel-only addition): the framework's `preload-app.ts`
 * plus the bridges the Next shell no longer exposes.
 *
 * Upstream v2.0.24-next replaced the compatibility shell, whose `preload.ts` carried the
 * bridges below; TinTin's host bundle and client UI still consume them
 * (dsh-tintin-bundle/client.js, dsh-tintin-client-ui/client.js, both fileUrl.ts helpers):
 *   dshDesktopSaveFilePicker / dshDesktopFolderPicker — src/tintin/dialog-channels.ts
 *   dshDesktopOpenFilm / dshDesktopBrowserView            — src/tintin/main-hook.ts
 * `__DSH_HOST_PATHS__` and `__DSH_DIRECTORY_PICKER__` come from the framework preload imported
 * first. The framework's own `dshDesktop`, `dshDesktopBoot`, `desktopNext` are untouched.
 *
 * The build writes this entry as lib/preload-app.cjs, the preload the main window loads.
 */
import '../preload-app.ts'

import { contextBridge, ipcRenderer } from 'electron'
import { DESKTOP_SAVE_FILE_PICKER_CHANNEL, type DesktopSaveFilePickerRequest } from './save-file-picker-contract.ts'
import { DESKTOP_PICK_FOLDER_CHANNEL, type DesktopPickFolderRequest } from './pick-folder-contract.ts'
import type { DesktopOpenFilmBridge, OpenFilmBounds, OpenFilmSelection, OpenFilmStudioRef } from './openfilm-view-contract.ts'
import type { BrowserViewBounds, DesktopBrowserViewBridge } from './browser-view-contract.ts'

// A sandboxed preload can only require('electron')/builtins — a relative-chunk
// import ("module not found") kills the whole preload. Keep these literals in
// sync with ./openfilm-view-contract.ts, which the main process imports.
const OPENFILM_VIEW_CHANNEL = 'dsh-desktop:openfilm-view'
const OPENFILM_SELECTION_EVENT = 'dsh-desktop:openfilm-selection'
const OPENFILM_REFER_EVENT = 'dsh-desktop:openfilm-refer'
const OPENFILM_COMMAND_EVENT = 'dsh-desktop:openfilm-command'
const OPENFILM_HOST_HOVER = 'dsh-desktop:openfilm-host-hover'

// Native save-file dialog for client-plugin renderers that run outside the
// Electron main process (the TinTin host bundle is a plain-node Harness child
// and cannot open dialogs itself). Consumed as
// `window.dshDesktopSaveFilePicker.pick(params)` → absolute path or null.
contextBridge.exposeInMainWorld('dshDesktopSaveFilePicker', Object.freeze({
  pick: (params?: DesktopSaveFilePickerRequest): Promise<string | null> =>
    ipcRenderer.invoke(DESKTOP_SAVE_FILE_PICKER_CHANNEL, params ?? {}),
}))
// Native directory dialog (OpenFilm Studio 同款,2026-11-14 封面导出批): consumed as
// `window.dshDesktopFolderPicker.pick(params)` → absolute directory or null. Same
// main-frame sender checks apply.
contextBridge.exposeInMainWorld('dshDesktopFolderPicker', Object.freeze({
  pick: (params?: DesktopPickFolderRequest): Promise<string | null> =>
    ipcRenderer.invoke(DESKTOP_PICK_FOLDER_CHANNEL, params ?? {}),
}))
// Native OpenFilm Studio view (TinTin channel, B 方案): a WebContentsView over the
// stage area; the renderer drives its lifecycle and receives Studio's selection/refs.
const openFilmView: DesktopOpenFilmBridge = {
  open: (url: string) => ipcRenderer.invoke(OPENFILM_VIEW_CHANNEL, { action: 'open', url }),
  show: (bounds: OpenFilmBounds) => ipcRenderer.invoke(OPENFILM_VIEW_CHANNEL, { action: 'show', bounds }),
  hide: () => ipcRenderer.invoke(OPENFILM_VIEW_CHANNEL, { action: 'hide' }),
  close: () => ipcRenderer.invoke(OPENFILM_VIEW_CHANNEL, { action: 'close' }),
  onSelection: (listener: (selection: OpenFilmSelection) => void) => {
    const handler = (_event: unknown, selection: OpenFilmSelection): void => { listener(selection) }
    ipcRenderer.on(OPENFILM_SELECTION_EVENT, handler)
    return () => { ipcRenderer.removeListener(OPENFILM_SELECTION_EVENT, handler) }
  },
  onRefer: (listener: (ref: OpenFilmStudioRef) => void) => {
    const handler = (_event: unknown, ref: OpenFilmStudioRef): void => { listener(ref) }
    ipcRenderer.on(OPENFILM_REFER_EVENT, handler)
    return () => { ipcRenderer.removeListener(OPENFILM_REFER_EVENT, handler) }
  },
  command: (command: unknown) => {
    ipcRenderer.send(OPENFILM_COMMAND_EVENT, command)
  },
  onHover: (listener: (ref: OpenFilmStudioRef | null) => void) => {
    const handler = (_event: unknown, ref: OpenFilmStudioRef | null): void => { listener(ref ?? null) }
    ipcRenderer.on(OPENFILM_HOST_HOVER, handler)
    return () => { ipcRenderer.removeListener(OPENFILM_HOST_HOVER, handler) }
  },
  focus: () => ipcRenderer.invoke(OPENFILM_VIEW_CHANNEL, { action: 'focus' }),
  hasShellChat: (restartIfStale?: boolean) => ipcRenderer.invoke(OPENFILM_VIEW_CHANNEL, { action: 'has-shell', restartIfStale }),
}
contextBridge.exposeInMainWorld('dshDesktopOpenFilm', Object.freeze(openFilmView))

// Embedded browser view (TinTin channel, 2026-10-19 方案 4 same native-view pattern):
// the renderer hosts a placeholder and drives the browser UI view lifecycle.
// Literals kept in sync with ./browser-view-contract.ts (main process imports it).
const BROWSER_VIEW_CHANNEL = 'dsh-desktop:browser-view'
const browserView: DesktopBrowserViewBridge = {
  open: () => ipcRenderer.invoke(BROWSER_VIEW_CHANNEL, { action: 'open' }),
  show: (bounds: BrowserViewBounds) => ipcRenderer.invoke(BROWSER_VIEW_CHANNEL, { action: 'show', bounds }),
  hide: () => ipcRenderer.invoke(BROWSER_VIEW_CHANNEL, { action: 'hide' }),
  close: () => ipcRenderer.invoke(BROWSER_VIEW_CHANNEL, { action: 'close' }),
}
contextBridge.exposeInMainWorld('dshDesktopBrowserView', Object.freeze(browserView))
