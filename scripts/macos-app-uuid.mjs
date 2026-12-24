import { createHash } from 'node:crypto'

const MACHO_64 = 0xfeedfacf, UNIVERSAL = 0xcafebabe, LC_UUID = 0x1b

/**
 * macOS keeps the local network permission under the UUID of the main executable. Every app made from the same Electron
 * release carries the same one, so permission given to one of them lands on another and DAM is refused without a question.
 * The value depends on the app and not on the build: an update keeps the permission.
 */
function appUuid(appId, cpuType) {
  const bytes = createHash('sha256').update(`${appId}\0${cpuType}`).digest().subarray(0, 16)
  bytes[6] = bytes[6] & 0x0f | 0x80
  bytes[8] = bytes[8] & 0x3f | 0x80
  return bytes
}

/** Where each architecture of a Mach-O executable keeps its UUID. */
function uuidSlots(file) {
  const starts = file.readUInt32BE(0) === UNIVERSAL
    ? Array.from({ length: file.readUInt32BE(4) }, (_, i) => file.readUInt32BE(8 + i * 20 + 8)) : [0]
  return starts.map(start => {
    if (file.readUInt32LE(start) !== MACHO_64) throw Error('MACOS_EXECUTABLE_UNSUPPORTED')
    const cpuType = file.readUInt32LE(start + 4)
    let at = start + 32
    for (let left = file.readUInt32LE(start + 16); left > 0; left--) {
      if (file.readUInt32LE(at) === LC_UUID) return { at: at + 8, cpuType }
      at += file.readUInt32LE(at + 4)
    }
    throw Error('MACOS_EXECUTABLE_UUID_MISSING')
  })
}

/** Changes the executable in place; its signature must be made again afterwards. */
export function setAppUuid(file, appId) {
  for (const { at, cpuType } of uuidSlots(file)) appUuid(appId, cpuType).copy(file, at)
}

export function hasAppUuid(file, appId) {
  return uuidSlots(file).every(({ at, cpuType }) => appUuid(appId, cpuType).equals(file.subarray(at, at + 16)))
}
