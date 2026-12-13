import fs from 'node:fs/promises'
import {constants} from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import {randomUUID,createHash} from 'node:crypto'
import type {VisualAdmission} from '../visual-ai/visual-admission'
import type {RetrievalScope,QueryFileReview} from '../../shared/contracts/retrieval-workspace.contract'
import {readBoundedPreviewBytes} from '../library-lifecycle/bounded-preview-reader'

const lifetime=5*60_000
const maxBytes=4*1024**2
const expired=()=>Error('RETRIEVAL_QUERY_IMAGE_EXPIRED')

async function readSelection(file:string,check:()=>void){
  if(!['.png','.jpg','.jpeg','.webp'].includes(path.extname(file).toLowerCase()))throw Error('RETRIEVAL_IMAGE_UNSUPPORTED')
  const before=await fs.lstat(file).catch(()=>null)
  check()
  if(!before||!before.isFile()||before.isSymbolicLink())throw Error('RETRIEVAL_SOURCE_CHANGED')
  if(before.size<1||before.size>maxBytes)throw Error('RETRIEVAL_QUERY_FILE_TOO_LARGE')
  try{
    const reader=await fs.open(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0))
    try{
      const held=await reader.stat()
      check()
      if(held.ino!==before.ino||held.dev!==before.dev||held.size!==before.size||held.ctimeMs!==before.ctimeMs)throw Error()
      const bytes=await readBoundedPreviewBytes(reader,maxBytes)
      const after=await reader.stat(),named=await fs.lstat(file)
      if(bytes.length!==before.size||after.mtimeMs!==held.mtimeMs||after.ctimeMs!==held.ctimeMs||
        named.isSymbolicLink()||named.ino!==held.ino||named.dev!==held.dev)throw Error()
      return bytes
    }finally{await reader.close()}
  }catch{
    check()
    throw Error('RETRIEVAL_SOURCE_CHANGED')
  }
}

async function checkSingleFrame(bytes:Uint8Array){
  const metadata=await sharp(bytes,{limitInputPixels:50_000_000}).metadata().catch(()=>null)
  if(!metadata||!['png','webp','jpeg'].includes(metadata.format)||
    metadata.width*metadata.height>50_000_000||(metadata.pages??1)!==1)throw Error('RETRIEVAL_IMAGE_UNSUPPORTED')
  if(metadata.format==='png'){
    // libpng can report the first page only, including for animated PNG.
    const png=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength)
    for(let i=8;i+12<=png.length;i+=12+png.readUInt32BE(i)){
      const chunk=png.toString('ascii',i+4,i+8)
      if(chunk==='IDAT')break
      if(chunk==='acTL')throw Error('RETRIEVAL_IMAGE_UNSUPPORTED')
    }
  }
}

export function createQueryFileGrants(d:{admission:VisualAdmission;select():Promise<string|null>;
  canSelect?():Promise<boolean>
  current():{state:string;identity:string|null;generation:string|null}}) {
  interface Grant {
    id:string
    pickerId:string
    owner:string
    scope:RetrievalScope
    bytes:Uint8Array
    expires:number
    users:number
    authorization:AbortController
    permit:{release():void}
    timer:ReturnType<typeof setTimeout>
  }
  const grants=new Map<string,Grant>()
  const pending=new Map<string,{pickerId:string;controller:AbortController}>()
  const validScope=(scope:RetrievalScope)=>{
    const c=d.current()
    return c.state==='ready'&&c.identity===scope.libraryIdentity&&c.generation===scope.generation
  }
  const releaseMaterial=(grant:Grant)=>{
    if(!grant.users&&grant.authorization.signal.aborted){
      grant.bytes=new Uint8Array()
      grant.permit.release()
    }
  }
  const revoke=(grant:Grant)=>{
    if(!grants.delete(grant.id))return
    clearTimeout(grant.timer)
    grant.authorization.abort(expired())
    releaseMaterial(grant)
  }
  const prune=()=>{
    for(const grant of grants.values())if(grant.expires<=Date.now()||!validScope(grant.scope))revoke(grant)
  }
  const cancelPicker=(owner:string)=>{
    pending.get(owner)?.controller.abort(expired())
    pending.delete(owner)
  }
  return {
    cancelSelection(owner:string,pickerId:string){
      if(pending.get(owner)?.pickerId===pickerId)cancelPicker(owner)
      for(const grant of grants.values())if(grant.owner===owner&&grant.pickerId===pickerId)revoke(grant)
    },
    async select(owner:string,scope:RetrievalScope,pickerId:string=randomUUID()):Promise<QueryFileReview|null>{
      prune()
      if(!validScope(scope))throw expired()
      cancelPicker(owner)
      const selection=new AbortController()
      pending.set(owner,{pickerId,controller:selection})
      const check=()=>{
        if(selection.signal.aborted||!validScope(scope))throw expired()
      }
      const checkEligibility=async()=>{
        if(d.canSelect){
          const ready=await d.canSelect()
          check()
          if(!ready)throw Error('RETRIEVAL_NOT_QUALIFIED')
        }
      }
      try{
        if(d.canSelect)await checkEligibility()
        check()
        const file=await d.select().catch(()=>{throw Error('RETRIEVAL_QUERY_FILE_UNAVAILABLE')})
        check()
        if(!file)return null
        const signal=AbortSignal.any([selection.signal,AbortSignal.timeout(60_000)])
        const permit=await d.admission.reserveLocalWork('media',32*1024**2,signal)
        let bytes:Uint8Array
        try{
          check()
          await checkEligibility()
          check()
          bytes=await readSelection(file,check)
          check()
          await checkSingleFrame(bytes)
        }finally{permit.release()}
        check()
        prune()
        const prior=[...grants.values()].find(item=>item.owner===owner)
        if(!prior&&grants.size>=4)throw Error('RETRIEVAL_QUERY_BUSY')
        const id='query-file:'+randomUUID(),expires=Date.now()+lifetime
        const material=d.admission.retainQueryMaterial(bytes.length)
        const grant:Grant={id,pickerId,owner,scope:{...scope},bytes,expires,users:0,authorization:new AbortController(),
          permit:material,timer:setTimeout(()=>revoke(grant),lifetime)}
        grant.timer.unref?.()
        if(prior)revoke(prior)
        grants.set(id,grant)
        return {grant:id,name:path.basename(file),bytes:bytes.length,expiresAt:expires,
          inputSha256:createHash('sha256').update(bytes).digest('hex')}
      }finally{
        if(pending.get(owner)?.controller===selection)pending.delete(owner)
      }
    },
    async use<T>(owner:string,scope:RetrievalScope,id:string,action:(bytes:Uint8Array,signal:AbortSignal)=>Promise<T>):Promise<T>{
      prune()
      const grant=grants.get(id)
      if(!grant||grant.owner!==owner||grant.scope.libraryIdentity!==scope.libraryIdentity||
        grant.scope.generation!==scope.generation||!validScope(scope))throw expired()
      grant.users++
      try{
        const result=await action(grant.bytes,grant.authorization.signal)
        prune()
        grant.authorization.signal.throwIfAborted()
        return result
      }finally{grant.users--;releaseMaterial(grant)}
    },
    release(owner:string,id:string){
      const grant=grants.get(id)
      if(grant?.owner===owner)revoke(grant)
    },
    revoke(owner:string){
      cancelPicker(owner)
      for(const grant of grants.values())if(grant.owner===owner)revoke(grant)
    },
    clear(){
      for(const owner of pending.keys())cancelPicker(owner)
      for(const grant of grants.values())revoke(grant)
    }
  }
}
export type QueryFileGrants=ReturnType<typeof createQueryFileGrants>
