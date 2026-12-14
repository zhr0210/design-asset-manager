import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import type {VisualAdmission, ResidencyPermit} from '../../src/main/visual-ai/visual-admission'
import {RETRIEVAL_RESIDENT_BYTES,RETRIEVAL_COMPUTE_BYTES} from '../../src/main/retrieval-workspace/retrieval-model-library'
import {validateRetrievalVectors} from '../../src/main/retrieval-workspace/vector-storage'

export interface ProbeContext {
  python:string;runner:string;directory:string;home:string;admission:VisualAdmission;signal:AbortSignal
}
export type ProbeRequest={kind:'texts';texts:string[]}|{kind:'images';images:string[]}
const size=(r:ProbeRequest)=>r.kind==='texts'?r.texts.length:r.images.length

// One private, bounded run. There is no library client or command to select a worker.
export async function runEncoder(ctx:ProbeContext,requests:ProbeRequest[]) {
  const signal=AbortSignal.any([ctx.signal,AbortSignal.timeout(180000)])
  if(!requests.length || requests.length>16 || requests.some(q=>size(q)<1||size(q)>8))throw Error('PROBE_REQUEST')
  const data=requests.map((q,id)=>JSON.stringify({...q,id:String(id)}))
  if(data.reduce((n,v)=>n+Buffer.byteLength(v),0)>4*1024**2)throw Error('PROBE_REQUEST')
  const resident=ctx.admission.reserveResident('retrieval-probe:'+randomUUID(),RETRIEVAL_RESIDENT_BYTES,signal)
  let compute:{release():void}|undefined
  try {
    compute=await ctx.admission.reserveLocalWork('retrieval',RETRIEVAL_COMPUTE_BYTES,AbortSignal.any([signal,AbortSignal.timeout(5000)]))
    signal.throwIfAborted()
    return await execute(ctx,signal,requests,data,resident)
  } finally {compute?.release();resident.release()}
}

function execute(ctx:ProbeContext,signal:AbortSignal,requests:ProbeRequest[],data:string[],resident:ResidencyPermit) {
  const start=performance.now()
  const child=spawn(ctx.python,['-I','-B',ctx.runner,ctx.directory],{
    cwd:ctx.home,windowsHide:true,stdio:['pipe','pipe','pipe'],shell:false,
    env:{PATH:process.env.PATH,SYSTEMROOT:process.env.SYSTEMROOT,LANG:'en_US.UTF-8',HOME:ctx.home,USERPROFILE:ctx.home,
      TMPDIR:ctx.home,TMP:ctx.home,TEMP:ctx.home,XDG_CACHE_HOME:ctx.home,HF_HOME:ctx.home,
      HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',HF_HUB_DISABLE_TELEMETRY:'1',TOKENIZERS_PARALLELISM:'false',
      OMP_NUM_THREADS:'2',MKL_NUM_THREADS:'2',CUDA_VISIBLE_DEVICES:''}
  })
  let failure='',partial='',out=0,stderr=0,peakBytes=0,loadMs=-1,coldMs=0,sent=0,stop=0
  const responses:number[][][]=[],durations:number[]=[]
  const fail=(reason='PROBE_PROTOCOL')=>{
    if(failure)return
    failure=reason
    resident.setPhase('releasing')
    if(child.exitCode===null)child.kill('SIGKILL')
  }
  const abort=()=>fail('PROBE_CANCELLED')
  const send=()=>{
    sent=performance.now()
    if(responses.length<data.length)child.stdin.write(data[responses.length]+'\n')
    else {
      stop=sent
      resident.setPhase('releasing')
      child.stdin.end('{"kind":"stop"}\n')
    }
  }
  const receive=(line:string)=>{
    const msg=JSON.parse(line)
    if(msg.kind==='failed'||msg.kind==='error')return fail('PROBE_EXECUTION')
    const {rssBytes,peakRamBytes}=msg.metrics
    if(!Number.isSafeInteger(rssBytes)||rssBytes<1||!Number.isSafeInteger(peakRamBytes)||peakRamBytes<rssBytes)return fail()
    resident.observe(rssBytes,peakRamBytes)
    peakBytes=Math.max(peakBytes,peakRamBytes)
    if(peakBytes>RETRIEVAL_RESIDENT_BYTES)return fail('PROBE_MEMORY')
    if(msg.kind==='metrics')return
    if(msg.kind==='loaded' && loadMs===-1 && msg.dimension===768 && Number.isSafeInteger(msg.loadMs) && msg.loadMs>=0) {
      loadMs=msg.loadMs
      coldMs=performance.now()-start
      resident.setPhase('executing')
    }else if(msg.kind==='result' && loadMs>=0 && !stop && msg.id===String(responses.length)){
      responses.push(validateRetrievalVectors(msg.vectors,size(requests[responses.length])))
      durations.push(performance.now()-sent)
    }else return fail()
    send()
  }
  const ended=new Promise<void>(resolve=>child.once('close',code=>{
    if(code!==0||!stop||partial.length)failure||='PROBE_EXIT'
    resolve()
  }))
  child.on('error',()=>fail('PROBE_SPAWN'))
  child.stdin.on('error',()=>fail('PROBE_INPUT'))
  child.stderr.on('data',(chunk:Buffer)=>{if((stderr+=chunk.length)>1024**2)fail('PROBE_OUTPUT')})
  child.stdout.setEncoding('utf8')
  child.stdout.on('data',(chunk:string)=>{
    if((out+=Buffer.byteLength(chunk))>4*1024**2)return fail('PROBE_OUTPUT')
    const lines=(partial+chunk).split('\n')
    partial=lines.pop()!
    try {for(const line of lines)if(!failure)receive(line)}catch{fail()}
  })
  signal.addEventListener('abort',abort,{once:true})
  if(signal.aborted)abort()
  return ended.then(()=>{
    signal.removeEventListener('abort',abort)
    if(failure)throw Error(failure)
    if(signal.aborted)throw Error('PROBE_CANCELLED')
    return {responses,peakBytes,loadMs,coldMs,durations,releaseMs:performance.now()-stop}
  })
}
