import { statfs } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export interface MacLocalVolumeQualification {
  kind: 'qualified' | 'unsupported' | 'not-assessed'
  /** By name: macOS assigns the numbers in the order file systems load, so they differ between Macs. */
  fileSystem?: 'apfs' | 'hfs'
  scopeIdentity?: string
  qualificationGeneration?: string
  maxComponentUtf8Bytes?: number
  maxCompletePathUtf16Units?: number
  atomicReplace?: 'qualified' | 'unsupported' | 'not-assessed'
  durableCommit?: 'qualified' | 'unsupported' | 'not-assessed'
  mountBoundary?: 'qualified' | 'unsupported' | 'not-assessed'
  availableBytes?: number
}

/** The volume name may contain spaces, so everything after the capacity column belongs to the mount point. */
export function dfMountPoint(output: string) {
  return output.trim().split('\n').pop()?.match(/\s\d+%\s+(\/.*)$/u)?.[1]
}

/** Real macOS volume evidence; unknown mount output fails closed. The two system tools are asked once more before that. */
export async function qualifyMacLocalVolume(directory: string, scopeIdentity: string): Promise<MacLocalVolumeQualification> {
  if (process.platform !== 'darwin') return { kind: 'unsupported' }
  const first = await inspectVolume(directory, scopeIdentity)
  return first.kind === 'qualified' ? first : inspectVolume(directory, scopeIdentity)
}

async function inspectVolume(directory: string, scopeIdentity: string): Promise<MacLocalVolumeQualification> {
  try {
    const volume = await statfs(directory)
    if (!Number.isSafeInteger(volume.bsize) || volume.bsize <= 0 || !Number.isSafeInteger(volume.bavail) || volume.bavail < 0) return { kind: 'not-assessed' }
    const { stdout: dfOutput } = await execFileAsync('/bin/df', ['-P', directory])
    const mountPoint = dfMountPoint(String(dfOutput))
    if (!mountPoint) return { kind: 'not-assessed' }
    const { stdout } = await execFileAsync('/sbin/mount', [])
    const mounts = String(stdout).split('\n').map((line) => {
      const match = line.match(/ on (.+) \(([^)]*)\)$/u)
      return match ? { mountPoint: match[1], flags: match[2] } : null
    }).filter((value): value is { mountPoint: string; flags: string } => Boolean(value))
    const mount = mounts.find((candidate) => candidate.mountPoint === mountPoint)
    const fileSystem = mount?.flags.match(/^(apfs|hfs)(?:,|$)/u)?.[1] as 'apfs' | 'hfs' | undefined
    if (!mount || !fileSystem || !/\blocal\b/iu.test(mount.flags) || /\b(?:read-only|rdonly)\b/iu.test(mount.flags)) return { kind: 'unsupported' }
    const availableBytes = volume.bavail * volume.bsize
    if (!Number.isSafeInteger(availableBytes)) return { kind: 'not-assessed' }
    return { kind: 'qualified', fileSystem, scopeIdentity, qualificationGeneration: `runtime:mac:${mount.mountPoint.replace(/[^A-Za-z0-9._~-]/gu, '-')}`, maxComponentUtf8Bytes: 255, maxCompletePathUtf16Units: 4096, atomicReplace: 'qualified', durableCommit: 'qualified', mountBoundary: 'qualified', availableBytes }
  } catch {
    return { kind: 'not-assessed' }
  }
}
