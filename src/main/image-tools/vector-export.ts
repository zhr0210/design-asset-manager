import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { verifyVector } from './vector-document'

const changed = () => Error('文件夹或待写入内容已变化，请重新选择。')
async function ensureSeparate(dir:string) {
  for (let p=dir;;p=path.dirname(p)) {
    for (const signal of ['.dam','backup.json']) {
      try {
        await fs.lstat(path.join(p,signal))
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code==='ENOENT') continue
        throw changed()
      }
      throw Error('请在素材库和备份以外的文件夹导出。')
    }
    if (p===path.dirname(p)) break
  }
}

export async function publishVector(folder: string, name: string, document: string, beforeCommit: () => Promise<void>, signal?: AbortSignal) {
  if (!path.isAbsolute(folder) || /[\\/:*?"<>|\x00-\x1f]/.test(name) || !name.endsWith('.svg') ||
      name.startsWith('.') || name.length > 150) throw changed()
  verifyVector(document)
  const dir = await fs.realpath(folder)
  const parent = await fs.lstat(dir,{bigint:true})
  if (!parent.isDirectory() || dir!==path.resolve(folder)) throw changed()
  await ensureSeparate(dir)
  const target = path.join(dir,name)
  const partial = path.join(dir,'.dam-vector-'+randomUUID()+'.part')
  const handle = await fs.open(partial,'wx+',0o600)
  const created = await handle.stat({bigint:true}).catch(async error=>{await handle.close();throw error})
  let published=false
  let cleanupPending=false
  const intact = async () => {
    const [current,stage] = await Promise.all([fs.lstat(dir,{bigint:true}),fs.lstat(partial,{bigint:true})])
    return parent.dev===current.dev && parent.ino===current.ino && current.isDirectory() &&
      stage.isFile() && stage.dev===created.dev && stage.ino===created.ino
  }
  try {
    const data = Buffer.from(document)
    await handle.writeFile(data)
    await handle.sync()
    const written = await handle.stat({bigint:true})
    await beforeCommit()
    await ensureSeparate(dir)
    if (!await intact()) throw changed()
    const readback = Buffer.alloc(data.length+1)
    const {bytesRead} = await handle.read(readback,0,readback.length,0)
    if (bytesRead!==data.length || !readback.subarray(0,bytesRead).equals(data)) throw changed()
    const state = await handle.stat({bigint:true})
    if (state.nlink!==1n || state.size!==BigInt(data.length) || written.mtimeNs!==state.mtimeNs ||
        written.ctimeNs!==state.ctimeNs || !await intact()) throw changed()
    if (signal?.aborted) throw Error('本次描摹操作已取消。')
    try {
      await fs.link(partial,target)
      published=true
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code==='EEXIST') throw Error('所选文件夹已有同名文件，请更换文件夹。')
      throw Error('未能创建独立文件，请检查剩余空间和文件夹是否支持硬链接。')
    }
  } finally {
    try {
      try {await handle.close()} finally {
        if (await intact()) await fs.unlink(partial)
        else cleanupPending=true
      }
    } catch {
      if (!published) throw Error('未完成导出，文件夹中可能还有临时文件，请核对后再试。')
      cleanupPending=true
    }
  }
  return {cleanupPending}
}
