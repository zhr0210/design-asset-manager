import fs from 'node:fs/promises'
import path from 'node:path'
import {createHash} from 'node:crypto'
import sharp from 'sharp'
import {checkRetrievalSubjects,readSubjectImages,subjectQuestions} from '../../src/main/retrieval-workspace/subject-checks'
import {decodeVector} from '../../src/main/retrieval-workspace/vector-storage'
import {runComparison, type Task} from './retrieval-experiment'
import {runEncoder,type ProbeContext,type ProbeRequest} from './encoder-process'

const digest=(data:Buffer)=>createHash('sha256').update(data).digest('hex')
const encode=(image:Buffer)=>image.toString('base64')
export async function probeSamples(){
  const subjects=await readSubjectImages(path.resolve('ai-service/tools/retrieval_worker.py'))
  const references=await Promise.all(subjects.map(image=>sharp(image).resize(164).jpeg({quality:80}).toBuffer()))
  const controls=await Promise.all(Array.from({length:12},(_,i)=>
    sharp({create:{width:144,height:112,channels:3,background:{r:i*21,g:255-i*20,b:50+(i%4)*55}}}).jpeg().toBuffer()))
  return {images:[...subjects,...controls],references}
}

async function cached(file:string) {
  try{
    const stat=await fs.lstat(file)
    if(!stat.isFile()||stat.size!==768*4+32)throw Error('PROBE_CACHE')
    const bytes=await fs.readFile(file)
    const vector=bytes.subarray(32)
    if(bytes.subarray(0,32).toString('hex')!==cacheDigest(file,vector))throw Error('PROBE_CACHE')
    return decodeVector(vector)
  }catch(e){
    if((e as NodeJS.ErrnoException).code==='ENOENT')return null
    throw e
  }
}

function cacheDigest(file:string,vector:Buffer){
  return createHash('sha256').update(path.basename(path.dirname(file))).update(path.basename(file)).update(vector).digest('hex')
}

export async function measureEncoder(context:ProbeContext,space:string,samples:Awaited<ReturnType<typeof probeSamples>>){
  if(!/^[a-f0-9]{64}$/.test(space))throw Error('PROBE_SPACE')
  const directory=path.join(context.home,'vectors',space)
  await fs.mkdir(directory,{recursive:true,mode:0o700})
  const views=samples.images.map(digest),referenceViews=samples.references.map(digest)
  const rows=await Promise.all(views.map(view=>cached(path.join(directory,view))))
  const missing=rows.flatMap((v,i)=>v?[]:[i])
  const requests:ProbeRequest[]=[]
  for(let i=0;i<missing.length;i+=4)requests.push({
    kind:'images',images:missing.slice(i,i+4).map(index=>encode(samples.images[index]))
  })
  const batches=requests.length
  for(const [,texts] of subjectQuestions)requests.push({kind:'texts',texts:[...texts]})
  requests.push({kind:'images',images:samples.references.map(encode)})
  const {responses,...metrics}=await runEncoder(context,requests)
  context.signal.throwIfAborted()
  const updates=responses.slice(0,batches).flat()
  for(const [position,index] of missing.entries()){
    const file=path.join(directory,views[index])
    const bytes=Buffer.alloc(4*768)
    updates[position].forEach((v,i)=>bytes.writeFloatLE(v,i*4))
    decodeVector(bytes)
    await fs.writeFile(file,Buffer.concat([Buffer.from(cacheDigest(file,bytes),'hex'),bytes]),{flag:'wx',mode:0o600})
    rows[index]=await cached(file)
  }
  const images=views.map((view,i)=>({id:'subject-'+i,view,space,vector:rows[i]!}))
  let next=batches
  const checks=await checkRetrievalSubjects(images.slice(0,2).map(row=>row.vector),async ()=>responses[next++])
  const queries=responses.slice(batches).flat()
  return {space,views,referenceViews,images,queries,metrics,checks,reused:rows.length-missing.length,
    textQueries:queries.length-samples.references.length,imageQueries:samples.references.length,
    vectorBytes:rows.length*(768*4+32),built:missing.length}
}

type Observation=Awaited<ReturnType<typeof measureEncoder>>
export function compareProbes(a:Observation,b:Observation) {
  if(a.space===b.space || JSON.stringify([a.views,a.referenceViews])!==JSON.stringify([b.views,b.referenceViews]))
    throw Error('PROBE_COMPARISON')
  const assets=a.images.map(({id,view},i)=>({id,view,title:'control '+i,fileType:'jpg',createdAt:'2026-12-01',
    tagAliases:i<2?subjectQuestions.map(([,texts])=>texts[i]):[]}))
  const encodeAt=(result:Observation,i:number)=>({images:result.images,encoded:{space:result.space,vector:result.queries[i]}})
  const questions=[...subjectQuestions.flatMap(([stratum,texts])=>texts.map(query=>({stratum,query}))),
    ...a.referenceViews.map(()=>({stratum:'image' as const,query:''}))]
  const tasks:Task[]=questions.map(({stratum,query},i)=>({
    id:String(i),series:'subject'+i%2,views:[assets[i%2].view],stratum,split:'tune',targets:[assets[i%2].id],
    input:{assets,permitted:new Set(assets.map(x=>x.id)),...encodeAt(a,i),
      request:{mode:stratum==='image'?'image':'semantic',query,tagScope:'confirmed-only'}},
    candidate:encodeAt(b,i)
  }))
  const semantic=runComparison(tasks,'encoder','tune')
  for(const task of tasks)if(task.stratum!=='image')task.input.request.mode='hybrid'
  const hybrid=runComparison(tasks,'encoder','tune')
  return {...semantic,hybrid}
}
