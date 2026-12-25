import type Database from 'better-sqlite3'
import { retrievalEncoders, type RetrievalQualification } from '../../shared/contracts/retrieval-workspace.contract'

const invalid = () => Error('RETRIEVAL_VECTOR_INVALID')
const sha = (value:unknown) => typeof value==='string' && /^[a-f0-9]{64}$/.test(value)

export function supportedEncoder(claim:RetrievalQualification) {
  return sha(claim.spaceId)&&sha(claim.fingerprint)&&claim.dimension===768&&
    claim.encoding==='float32-le'&&claim.normalization==='l2'&&claim.distance==='cosine'&&
    retrievalEncoders.some(e=>e.image===claim.imageRecipe&&e.text===claim.textRecipe)
}

export function sameEncoder(a:RetrievalQualification,b:RetrievalQualification) {
  return supportedEncoder(a)&&supportedEncoder(b)&&a.spaceId===b.spaceId&&a.fingerprint===b.fingerprint
}

export function validateRetrievalVectors(value:unknown,count:number):number[][] {
  if(!Array.isArray(value)||value.length!==count)throw invalid()
  for(const vector of value){
    if(!Array.isArray(vector)||vector.length!==768||vector.some(v=>typeof v!=='number'||!Number.isFinite(v)))throw invalid()
    const norm=Math.sqrt(vector.reduce((sum,v)=>sum+v*v,0))
    if(Math.abs(norm-1)>.002)throw invalid()
  }
  return value
}

export function decodeVector(bytes:Buffer) {
  if(!Buffer.isBuffer(bytes)||bytes.length!==768*4)throw invalid()
  const vector=Array.from({length:768},(_,i)=>bytes.readFloatLE(i*4))
  validateRetrievalVectors([vector],1)
  return vector
}

export function inspectCanonicalVectors(db:Database.Database) {
  const active=db.prepare("SELECT value FROM meta WHERE key='active'").pluck().get()
  const spaces=new Set<string>()
  for(const row of db.prepare<[],{id:string;qualification:string}>('SELECT id,qualification FROM spaces').iterate()){
    const claim=JSON.parse(row.qualification) as RetrievalQualification
    if(claim.spaceId!==row.id||!supportedEncoder(claim))throw invalid()
    spaces.add(row.id)
  }
  if(typeof active!=='string'||active&&!spaces.has(active))throw invalid()
  let count=0
  type Stored={space:string;view:string;input_sha:string;vector:Buffer}
  for(const row of db.prepare<[],Stored>('SELECT space,view,input_sha,vector FROM vectors').iterate()){
    if(!spaces.has(row.space)||!sha(row.view)||!sha(row.input_sha))throw invalid()
    decodeVector(row.vector)
    count++
  }
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='documents'").get())
    for(const row of db.prepare<[],{space:string;digest:string;vector:Buffer}>('SELECT space,digest,vector FROM documents').iterate()){
      if(!spaces.has(row.space)||!sha(row.digest))throw invalid()
      decodeVector(row.vector)
    }
  return count
}

/** The code of an expected failure. Anything else becomes one general code, so messages and paths stay private. */
export const publicCode = (error: unknown) => error instanceof Error && /^[A-Z][A-Z_0-9]{1,80}$/.test(error.message) ? error.message : 'RETRIEVAL_OPERATION_FAILED'
