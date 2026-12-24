import fs from 'node:fs'
import path from 'node:path'
import adhocSign from './adhoc-sign.mjs'
import { setAppUuid } from './macos-app-uuid.mjs'

/** electron-builder runs this before it signs, so both a signed release and a local package get their own identity. */
export default async function afterPack(context) {
  const { electronPlatformName, appOutDir, packager } = context
  if (electronPlatformName === 'darwin') {
    const name = packager.appInfo.productFilename
    const executable = path.join(appOutDir, `${name}.app`, 'Contents', 'MacOS', name)
    const file = fs.readFileSync(executable)
    setAppUuid(file, packager.appInfo.id)
    fs.writeFileSync(executable, file)
  }
  await adhocSign(context)
}
