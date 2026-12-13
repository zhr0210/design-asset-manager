import {readTraceRecord,verifyTraceMetadata} from './vector-provenance'
import {MAX_VECTOR_BYTES} from '../image-tools/vector-document'
import { inspectCanonicalVectors } from '../retrieval-workspace/vector-storage'
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import Database from 'better-sqlite3'
import { createManagedOriginalName, MANAGED_ORIGINAL_BUCKET } from '../capture-intake/capture-storage-names'
import { safePreviewFileName } from '../capture-intake/sharp-system-preview.adapter'
import type { SupportedCaptureFormat } from '../capture-intake/capture-intake.types'
import { createExclusiveLibraryLockTracer } from './exclusive-library-lock.tracer'
import { readLibraryManifestDeclaration } from './library-manifest.tracer'
import { inspectLibraryControlStore } from './library-open-control-store.internal'
import { openReadonlyLibraryDatabase, sqliteRecoverySidecarsAbsent } from './readonly-library-database.internal'
import { assertLibraryDataSchema } from './library-materialization.internal'
import { CONTROL_DIRECTORY_NAME, LIBRARY_DATABASE_FILE, MANIFEST_FILE, ORIGINALS_DIRECTORY_NAME,
  PREVIEW_DIRECTORY_NAME, STAGING_DIRECTORY_NAME } from './library-layout.internal'

const control = CONTROL_DIRECTORY_NAME
const manifest = control + '/' + MANIFEST_FILE
const main = control + '/' + LIBRARY_DATABASE_FILE
const lock = control + '/exclusive-library-lock.sqlite'
const retrieval = control + '/.dam-asset-retrieval.json'
const previews = control + '/' + PREVIEW_DIRECTORY_NAME
const bucket = ORIGINALS_DIRECTORY_NAME + '/' + MANAGED_ORIGINAL_BUCKET
const invalid = () => Error('LIBRARY_BACKUP_UNVERIFIED')
type Entry = { name:string; bytes:number; sha256:string }
type Archive = { version:1; originals:number; vectors:number; entries:Entry[] }
interface CopyChecks {
  availableBytes?():bigint
  beforeCopy?(index:number):void
}
interface Member {
  assetId:string;trace?:ReturnType<typeof readTraceRecord>
  name:string; format:SupportedCaptureFormat; object:string; ref:string; preview:string
  previewId:string; bytes:number; digest:string; state:string
}

const hash = (bytes:Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const objectName = (index:number) => 'objects/' + String(index).padStart(8,'0')
async function regular(root:string, name:string) {
  const file = path.join(root,name)
  const stat = await fs.lstat(file,{bigint:true})
  if (!stat.isFile() || stat.nlink !== 1n || (await fs.realpath(file)).normalize('NFC') !== file.normalize('NFC')) throw invalid()
  return stat
}
async function smallFile(root:string,name:string,max:number) {
  const stat = await regular(root,name)
  if (stat.size>BigInt(max)) throw invalid()
  return fs.readFile(path.join(root,name))
}
async function describe(root:string,name:string):Promise<Entry> {
  const stat = await regular(root,name)
  const file = await fs.open(path.join(root,name),constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const digest = createHash('sha256')
    let bytes = 0
    for await (const chunk of file.createReadStream({autoClose:false})) {
      digest.update(chunk)
      bytes += chunk.length
    }
    const after = await file.stat({bigint:true})
    if (stat.ino!==after.ino || stat.dev!==after.dev || stat.mtimeNs!==after.mtimeNs || BigInt(bytes)!==stat.size) throw invalid()
    return {name,bytes,sha256:digest.digest('hex')}
  } finally { await file.close() }
}
async function inspect(root:string) {
  const value = readLibraryManifestDeclaration(new Uint8Array(await smallFile(root,manifest,16384)))
  if (value.kind!=='compatible' || value.declaration.managedOriginalsRelativePath!==ORIGINALS_DIRECTORY_NAME) throw invalid()
  const {declaration} = value
  await regular(root,main)
  const db = openReadonlyLibraryDatabase(path.join(root,main))
  try {
    const store = inspectLibraryControlStore(db,declaration)
    if (store.kind!=='compatible' || db.prepare('PRAGMA foreign_key_check').get()) throw invalid()
    assertLibraryDataSchema(db)
    const members = db.prepare(`SELECT p.design_asset_identity AS assetId,c.lifecycle_state AS state, c.original_storage_object_identity AS object,
      r.received_file_name AS name,r.source_format AS format,r.source_bytes AS bytes,r.source_generation AS digest,
      c.managed_original_ref AS ref,c.grid_thumbnail_ref AS preview,c.preview_generation_identity AS previewId
      FROM asset_candidates c JOIN capture_requests r ON r.capture_request_identity=c.capture_request_identity
      LEFT JOIN promotion_links p ON p.candidate_identity=c.candidate_identity
      ORDER BY c.candidate_identity`).all() as Member[]
    for (const row of members) if (row.format==='svg') {
      row.trace=readTraceRecord(db,declaration.libraryIdentity,row.assetId)
      if (row.bytes!==row.trace.bytes || row.digest!=='sha256:'+row.trace.info.digest) throw invalid()
    }
    return {members,identity:declaration.libraryIdentity,generation:store.generation}
  } finally { db.close() }
}
async function inventory(root:string):Promise<Archive> {
  const {members,identity}=await inspect(root)
  const entries:Entry[]=[]
  for (const name of [manifest,main,lock]) entries.push(await describe(root,name))
  const staging=path.join(root,control,STAGING_DIRECTORY_NAME)
  if ((await fs.realpath(staging))!==staging || (await fs.readdir(staging)).length) throw invalid()
  for (const row of members) {
    if (row.state!=='promoted' || !['jpeg','png','webp','mp4','svg'].includes(row.format) ||
      !row.previewId || row.preview!=='preview:'+row.previewId) throw invalid()
    const name=createManagedOriginalName(row.name,row.format,row.object)
    if (row.ref!=='managed-original:'+MANAGED_ORIGINAL_BUCKET+'/'+name) throw invalid()
    const original=await describe(root,bucket+'/'+name)
    if (original.bytes!==row.bytes || 'sha256:'+original.sha256!==row.digest) throw invalid()
    const preview=await describe(root,previews+'/'+safePreviewFileName(row.previewId,row.format))
    if (row.format==='svg') {
      if (!row.trace || preview.sha256!==row.trace.info.previewDigest) throw invalid()
      verifyTraceMetadata(row.trace.info,await smallFile(root,original.name,MAX_VECTOR_BYTES))
    }
    entries.push(original,preview)
  }
  let vectors=0
  const files=await fs.readdir(path.join(root,control))
  if (files.includes(path.basename(retrieval))) {
    const registry=JSON.parse((await smallFile(root,retrieval,4096)).toString())
    if (registry.identity!==identity || registry.version!==1 || !/^asset-vectors-[a-f0-9-]{36}\.sqlite$/.test(registry.canonical) ||
      !/^asset-vector-index-[a-f0-9-]{36}\.sqlite$/.test(registry.index) || registry.canonical!=='asset-vectors-'+registry.storeId+'.sqlite') throw invalid()
    const canonical=control+'/'+registry.canonical
    await regular(root,canonical)
    // The canonical store uses WAL. SQLite may create sidecars even on a read-only
    // connection, so inspect an isolated copy after the writer has drained.
    const file=path.join(root,canonical)
    if (!sqliteRecoverySidecarsAbsent(file)) throw invalid()
    const scratch=await fs.mkdtemp(path.join(os.tmpdir(),'dam-backup-vectors-'))
    let connection:Database.Database|undefined
    try {
      const snapshot=path.join(scratch,'canonical.sqlite')
      await fs.copyFile(file,snapshot,constants.COPYFILE_EXCL|constants.COPYFILE_FICLONE)
      const db=connection=new Database(snapshot,{readonly:true,fileMustExist:true})
      if (db.pragma('application_id',{simple:true})!==0x44414d56 || db.pragma('quick_check',{simple:true})!=='ok' ||
        db.prepare("SELECT value FROM meta WHERE key='identity'").pluck().get()!==identity ||
        db.prepare("SELECT value FROM meta WHERE key='storeId'").pluck().get()!==registry.storeId) throw invalid()
      vectors=inspectCanonicalVectors(db)
    } finally {
      connection?.close()
      await fs.rm(scratch,{recursive:true,force:true})
    }
    if (!sqliteRecoverySidecarsAbsent(file)) throw invalid()
    entries.push(await describe(root,retrieval),await describe(root,canonical))
  } else if (files.some(f=>/^asset-vectors-.*\.sqlite$/.test(f))) throw invalid()
  return {version:1,originals:members.length,vectors,entries}
}

async function copyFile(source:string,dest:string,entry:Entry,root:string,name:string) {
  await fs.copyFile(source,dest,constants.COPYFILE_EXCL)
  await fs.chmod(dest,0o600)
  const copied=await describe(root,name)
  if (copied.bytes!==entry.bytes || copied.sha256!==entry.sha256) throw invalid()
}
async function publish(source:string,parent:string,kind:'backup'|'restore',archive:Archive,checks:CopyChecks) {
  const destination=await fs.realpath(parent)
  if (destination===source || destination.startsWith(source+path.sep)) throw invalid()
  for (let dir=destination; ;dir=path.dirname(dir)) {
    if (await fs.lstat(path.join(dir,control,MANIFEST_FILE)).then(()=>true,(e:NodeJS.ErrnoException)=>{
      if(e.code!=='ENOENT')throw e
      return false
    })) throw invalid()
    if (path.dirname(dir)===dir) break
  }
  const metadata=Buffer.from(JSON.stringify(archive))
  const size=archive.entries.reduce((sum,item)=>sum+BigInt(item.bytes),BigInt(metadata.length))
  const space=await fs.statfs(destination,{bigint:true})
  if (size>(checks.availableBytes?.()??space.bavail*space.bsize)) throw Error('LIBRARY_BACKUP_SPACE')
  const target=await fs.mkdtemp(path.join(destination,'.dam-copy-'))
  const directoryName=(kind==='backup'?'DAM-Backup-':'DAM-Restored-')+randomUUID()
  try {
    const dirs=kind==='backup'?['objects']:[bucket,previews,control+'/'+STAGING_DIRECTORY_NAME]
    for (const dir of dirs) await fs.mkdir(path.join(target,dir),{recursive:true,mode:0o700})
    for (const [i,entry] of archive.entries.entries()) {
      checks.beforeCopy?.(i)
      const from=kind==='backup'?entry.name:objectName(i),to=kind==='backup'?objectName(i):entry.name
      await regular(source,from)
      await copyFile(path.join(source,from),path.join(target,to),entry,target,to)
    }
    if (kind==='backup') {
      await fs.writeFile(path.join(target,'backup.json'),metadata,{flag:'wx',mode:0o600})
      await fs.writeFile(path.join(target,'backup.sha256'),hash(metadata),{flag:'wx',mode:0o600})
      if (hash(await fs.readFile(path.join(target,'backup.json')))!==hash(metadata)) throw invalid()
    } else {
      if (JSON.stringify(await inventory(target))!==metadata.toString()) throw invalid()
    }
    await fs.rename(target,path.join(destination,directoryName))
    return {kind,directoryName,originals:archive.originals,vectors:archive.vectors,sha256:hash(metadata)}
  } catch (error) {
    await fs.rm(target,{recursive:true,force:true})
    throw error
  }
}

export async function backupClosedLibrary(root:string,parent:string,checks:CopyChecks={}) {
  const source=await fs.realpath(root)
  const info=await inspect(source)
  const authority=createExclusiveLibraryLockTracer({controlDirectory:path.join(source,control),
    libraryIdentity:info.identity,libraryGeneration:info.generation})
  const acquired=await authority.acquire()
  if(acquired.kind!=='acquired')throw invalid()
  try {
    const result=await acquired.lock.lease.runWhileHeld(async()=>{
      const archive=await inventory(source)
      return publish(source,parent,'backup',archive,checks)
    })
    if(result.kind!=='completed')throw invalid()
    return result.value
  } finally {await acquired.lock.release()}
}

export async function restoreLibraryArchive(root:string,parent:string,checks:CopyChecks={}) {
  const source=await fs.realpath(root)
  const metadata=await smallFile(source,'backup.json',128*1024*1024)
  if (hash(metadata)!==(await smallFile(source,'backup.sha256',64)).toString()) throw invalid()
  const archive=JSON.parse(metadata.toString()) as Archive
  if (archive.version!==1 || !Array.isArray(archive.entries) || archive.entries.length<3) throw invalid()
  for (const entry of archive.entries) {
    if (typeof entry.name!=='string' || !Number.isSafeInteger(entry.bytes) || entry.bytes<0 || !/^[a-f0-9]{64}$/.test(entry.sha256)) throw invalid()
    const folder=path.posix.dirname(entry.name)
    if (folder===previews && !/\.(jpg|png|webp)$/.test(entry.name)) throw invalid()
    if (![manifest,main,lock,retrieval].includes(entry.name) && !/^\.dam\/asset-vectors-[a-f0-9-]{36}\.sqlite$/.test(entry.name) &&
      (![bucket,previews].includes(folder) || !/^[^<>:"/\\|?*\x00-\x1f]+\.(jpg|png|webp|mp4|svg)$/.test(path.posix.basename(entry.name)))) throw invalid()
  }
  return publish(source,parent,'restore',archive,checks)
}
