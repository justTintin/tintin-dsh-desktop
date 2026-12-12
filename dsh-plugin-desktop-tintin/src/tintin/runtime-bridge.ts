/**
 * What the mirrored bootstrap hands the channel's own modules once it has created its runtime
 * (the `attachTinTinRuntime` seam in src/main.ts). The channel's entry runs before the bootstrap,
 * so records logged until then are kept and replayed: a failure before the runtime exists is not
 * lost (铁律 3: 关键失败路径必须打点).
 */
import type { BrowserWindow } from 'electron'
import type { LogInput } from '../log-record.ts'

export interface TinTinRuntimeBridge {
  /** The data directory this launch uses; the Host receives it as `DSH_HOME`. */
  readonly home: string
  /** The shell's diagnostic log sink. */
  readonly record: (input: LogInput) => void
}

/** Records kept before the bootstrap attaches; enough for a startup failure, bounded for a process that never attaches. */
const EARLY_RECORD_LIMIT = 500

let attached: TinTinRuntimeBridge | undefined
const early: LogInput[] = []
const attachedListeners: Array<(bridge: TinTinRuntimeBridge) => void> = []

function safeRecord(bridge: TinTinRuntimeBridge, input: LogInput): void {
  try { bridge.record(input) } catch { /* Observability must not change application behavior. */ }
}

/**
 * Run once the bootstrap has resolved its data directory: startup work that must land in that
 * directory and before the Host boots (the first-boot seed, the Playwright browsers location).
 * A listener that already missed the handover runs at once.
 */
export function onTinTinRuntimeAttached(listener: (bridge: TinTinRuntimeBridge) => void): void {
  if (attached === undefined) attachedListeners.push(listener)
  else listener(attached)
}

/** Hand the channel the bootstrap's runtime and replay what was logged before it existed. */
export function attachTinTinRuntime(bridge: TinTinRuntimeBridge): void {
  attached = bridge
  for (const input of early.splice(0)) safeRecord(bridge, input)
  for (const listener of attachedListeners.splice(0)) listener(bridge)
}

/** The shell's diagnostic log, as the former `developer-logging.ts` wrote it: one pipeline, never a private file. */
export function diagnosticLog(input: LogInput): void {
  if (attached === undefined) {
    if (early.length < EARLY_RECORD_LIMIT) early.push(input)
    return
  }
  safeRecord(attached, input)
}

/** The data directory the bootstrap resolved for this launch; undefined until it has. */
export function attachedChannelHome(): string | undefined {
  return attached?.home
}

let mainWindowListener: ((window: BrowserWindow) => void) | undefined

/**
 * Receive each main window the bootstrap creates (the `attachTinTinMainWindow` seam in
 * src/main.ts openMain). This module carries no side effects, so the bootstrap stays importable
 * on its own — as the upstream lifecycle tests import it — whether or not the channel's hook loaded.
 * @param listener - The channel's handler; the latest registration wins.
 */
export function onTinTinMainWindow(listener: (window: BrowserWindow) => void): void {
  mainWindowListener = listener
}

/** Hand a created main window to the channel; nothing happens when no handler was registered. */
export function attachTinTinMainWindow(window: BrowserWindow): void {
  mainWindowListener?.(window)
}
