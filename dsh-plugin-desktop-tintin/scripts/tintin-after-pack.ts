/**
 * Electron Builder's afterPack for the channel (the directory build and the NSIS installer share
 * it): the framework's verification of the packaged archive runs first and unchanged, then a lite
 * package is marked. The NSIS script (build/installer.nsh) reads the marker after installation and
 * runs resources\download-binaries.ps1 (2026-11-16 用户裁决：最小包装后联网补齐).
 *
 * The marker sits in resources\, outside app.asar, so the archive the framework just verified is
 * not touched.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import afterPack from './verify-packaged.ts'

interface PackContext {
  appOutDir: string
  electronPlatformName: string
}

/** File name of the lite marker, relative to the application's resources directory. */
export const LITE_MARKER = '.tintin-lite'

/**
 * Write the lite marker into a packed application when the build is a lite one.
 * @param resources - The packed application's resources directory.
 * @returns Whether the marker was written.
 */
export function markLitePackage(resources: string): boolean {
  if (process.env.DSH_PACKAGE_LITE !== '1') return false
  if (!existsSync(resources)) return false
  mkdirSync(resources, { recursive: true })
  writeFileSync(join(resources, LITE_MARKER), 'lite package: media binaries and the OpenFilm runtime download after install\n')
  return true
}

export default async function tinTinAfterPack(context: PackContext): Promise<void> {
  await afterPack(context as Parameters<typeof afterPack>[0])
  if (context.electronPlatformName === 'win32' && markLitePackage(join(context.appOutDir, 'resources'))) {
    console.log('[lite] 已写入 lite 包标记: resources\\' + LITE_MARKER)
  }
  await Promise.resolve()
}
