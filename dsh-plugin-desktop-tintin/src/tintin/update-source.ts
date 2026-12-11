/**
 * The channel's update source. The mirrored src/updates.ts asks the fixed version service of the
 * upstream Desktop channels. TinTin publishes its installers on its own Gitea Releases with build
 * stamps (`0.2.2-rc.5-20261211-2217`) that the service's grammar rejects, so both calls that file
 * makes — the version check and the installer download — go to the channel's own modules instead.
 * Signatures follow the two upstream functions call for call, so everything else in updates.ts
 * (state machine, progress, prepare/install handoff) stays the mirrored code.
 */
import type { UpdateCheckOptions, UpdateCheckResult } from '../../../dsh-plugin-desktop/src/update-checker.ts'
import { UpdateDownloadError, type DownloadDesktopUpdateOptions } from '../../../dsh-plugin-desktop/src/update-download.ts'
import { checkForTintinDesktopUpdate, tintinInstallerAssetName } from './tintin-update-check.ts'
import { downloadTintinUpdateArtifact, resolveTintinUpdateAsset } from './tintin-update-download.ts'

/** What src/updates.ts passes to the check: the upstream options with the channel named as a plain string. */
export type TintinCheckOptions = Omit<UpdateCheckOptions, 'channel' | 'currentChannel'> & {
  channel: string
  currentChannel?: string
}

/** The upstream download options, with the same loosened channel. */
export type TintinDownloadOptions = Omit<DownloadDesktopUpdateOptions, 'channel'> & { channel?: string }

async function check(options: TintinCheckOptions): Promise<UpdateCheckResult | null> {
  return checkForTintinDesktopUpdate(options)
}

async function download(options: TintinDownloadOptions): Promise<string> {
  const { platform, version, destinationPath, request, signal, onProgress } = options
  const release = await resolveTintinUpdateAsset(version, async (url, init) => (await request(url, init)).response, signal)
  if (release === null) throw new UpdateDownloadError('invalid-options', `No TinTin installer release matches ${version}.`)
  return downloadTintinUpdateArtifact({
    platform: platform as 'win32',
    url: release.url,
    destinationPath,
    request,
    ...(signal === undefined ? {} : { signal }),
    // The service's digest wins when it published one; otherwise the release's own sidecar.
    expectedSha256: options.expectedSha256 ?? release.sha256,
    ...(onProgress === undefined ? {} : { onProgress }),
  })
}

export const TINTIN_UPDATE_SOURCE = { check, download } as const
export { tintinInstallerAssetName }
