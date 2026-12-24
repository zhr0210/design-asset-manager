import { execFileSync } from 'node:child_process'
import path from 'node:path'

/** What a local macOS package needs: a seal over the whole bundle. It names no developer and is not notarized. */
export function needsAdhocSeal({ electronPlatformName, identity }, host = process.platform) {
  return host === 'darwin' && electronPlatformName === 'darwin' && (identity === null || identity === 'null')
}

/**
 * Packaging changes the bundle after Electron was signed, which leaves a broken seal when no identity is set.
 * macOS then calls a downloaded copy damaged. A signed release never comes through here.
 */
export default async function adhocSign(context) {
  const { electronPlatformName, appOutDir, packager } = context
  if (!needsAdhocSeal({ electronPlatformName, identity: packager.platformSpecificBuildOptions.identity })) return
  const app = path.join(appOutDir, `${packager.appInfo.productFilename}.app`)
  execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'pipe' })
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: 'pipe' })
  console.log('Sealed the unsigned macOS app with an ad-hoc signature.')
}
