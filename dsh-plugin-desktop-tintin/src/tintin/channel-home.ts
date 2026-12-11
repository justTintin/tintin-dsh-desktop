/**
 * The channel home: the data directory this launch uses. The film agent's run.json, patches and
 * preferences live below it, and the Host receives it as `DSH_HOME`.
 *
 * Ported from the former `desktop-channel-home.ts` (2026-12-11, upstream v2.0.24-next). The
 * framework no longer reads `DSH_HOME`: a directory chosen in the app wins, then
 * `DSH_DESKTOP_NEXT_HOME`, then `~/.dsh-tintin` (src/data-directory.ts). The channel resolves
 * its home the way the shell does, so its main-process modules and the Host never disagree.
 */
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import {
  DATA_DIRECTORY_VARIABLE,
  dataDirectoryLocationRoot,
  defaultDataDirectory,
  readDataDirectory,
  type DataDirectorySource,
} from '../data-directory.ts'

export interface TinTinChannelHomeResolution {
  /** The directory the bootstrap resolves for this launch. */
  readonly homeDir: string
  /** Where it came from: `desktop` when chosen in the app, else `environment` or `default`. */
  readonly source: DataDirectorySource
}

export interface TinTinChannelHomeOptions {
  readonly environment?: NodeJS.ProcessEnv
  readonly homeDirectory?: string
  /**
   * Where the in-app choice is recorded (see {@link tinTinLocationRoot}). Omitted where no choice
   * can exist — a test, or before the package root is known — which leaves the variable and the default.
   */
  readonly locationRoot?: string
}

/** Where a packaged copy records the in-app choice; a development tree keeps it below the package. */
export function tinTinLocationRoot(packaged: boolean, appData: () => string, packageRoot: string): string {
  return dataDirectoryLocationRoot(packaged, appData, packageRoot)
}

/** Resolve the channel home; the only disk access is the framework reader's own. */
export function tinTinChannelHome(options: TinTinChannelHomeOptions = {}): TinTinChannelHomeResolution {
  const environment = options.environment ?? process.env
  const environmentHome = environment[DATA_DIRECTORY_VARIABLE] || undefined
  if (options.locationRoot !== undefined) {
    const location = readDataDirectory(options.locationRoot, environmentHome, options.homeDirectory)
    return { homeDir: location.home, source: location.source }
  }
  return environmentHome
    ? { homeDir: resolve(environmentHome), source: 'environment' }
    : { homeDir: defaultDataDirectory(options.homeDirectory ?? homedir()), source: 'default' }
}
