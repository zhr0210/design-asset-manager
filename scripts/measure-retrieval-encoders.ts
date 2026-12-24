import {createHash} from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {createVisualAdmission} from '../src/main/visual-ai/visual-admission'
import {createLocalAiDeviceSampler} from '../src/main/local-ai-resources/device-sampler'
import {bindPythonDependencies} from '../src/main/services/ai-runtime/python-environment-binding'
import {packages,prepareFiles,inspectFiles} from './test-support/retrieval-packages'
import {compareProbes,measureEncoder,probeSamples} from './test-support/retrieval-probe'

type Family=keyof typeof packages
type Setup={python:string;source:string}
const sampler=createLocalAiDeviceSampler()
const admission=createVisualAdmission({memory:sampler.memory,devices:sampler.read})
const stop=new AbortController()
const cancel=()=>stop.abort()
process.once('SIGTERM',cancel)
process.once('SIGINT',cancel)
const signal=AbortSignal.any([stop.signal,AbortSignal.timeout(600000)])

function parse(args:string[]) {
  const inputs=new Map<Family,Setup>()
  for(let i=0;i<args.length;i+=3){
    const name=args[i]==='--gemma'?'gemma':args[i]==='--siglip'?'siglip':null
    const python=args[i+1],source=args[i+2]
    if(!name||inputs.has(name)||!python||!source||!path.isAbsolute(python)||!path.isAbsolute(source))throw Error('PROBE_ARGUMENTS')
    inputs.set(name,{python,source})
  }
  return inputs
}
async function identity(name:Family,python:string){
  const spec=packages[name]
  const hash=createHash('sha256').update('dam-encoder-probe-v1-cpu-f32-le-768-l2-cosine').update(JSON.stringify(spec))
  hash.update(await fs.readFile(python)).update(await fs.readFile(spec.runner))
  const dependencies=['torch-','transformers-','numpy-','pillow-','tokenizers-','psutil-','safetensors-']
  if(name==='gemma')dependencies.push('sentence_transformers-','packaging-')
  await bindPythonDependencies(python,hash,dependencies,signal)
  return hash.digest('hex')
}
async function evaluate(name:Family,{source,python}:Setup) {
  const spec=packages[name],runner=path.resolve(spec.runner)
  try{await inspectFiles(spec.files,source,signal)}catch{throw Error('PROBE_SOURCE')}
  const home=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'dam-encoder-')))
  const directory=path.join(home,'model')
  try{
    const start=performance.now()
    const wait=AbortSignal.any([signal,AbortSignal.timeout(5000)])
    const stage=await admission.reserveLocalWork('index',128*1024**2,wait)
    let space:string
    try{
      await prepareFiles(spec.files,source,directory,signal)
      space=await identity(name,python)
    }finally{stage.release()}
    const stagedMs=performance.now()-start
    const samples=await probeSamples()
    const context={home,directory,runner,python,admission,signal}
    const build=await measureEncoder(context,space,samples)
    if(await identity(name,python)!==space)throw Error('PROBE_RUNTIME_CHANGED')
    const reopened=await measureEncoder(context,space,samples)
    if(await identity(name,python)!==space || reopened.built!==0 || build.built!==reopened.reused)throw Error('PROBE_REOPEN')
    return {result:reopened,report:{
      state:'MEASURED',repository:spec.repository,revision:spec.revision,space,
      recipe:{text:spec.text,image:spec.image,dimension:768,encoding:'float32-le',normalization:'l2',distance:'cosine'},
      stagedBytes:spec.files.reduce((n,f)=>f.bytes+n,0),stagedMs,vectorBytes:build.vectorBytes,
      initial:{built:build.built,...build.metrics,checks:build.checks},
      reopened:{reused:reopened.reused,...reopened.metrics,checks:reopened.checks}
    }}
  }finally{
    await fs.rm(home,{recursive:true,force:true})
  }
}

async function main(){
  const inputs=parse(process.argv.slice(3))
  await sampler.refresh()
  const report:Record<string,unknown>={kind:'offline-probe',qualification:false,
    siglip:{state:'NOT_RUN'},gemma:{state:'NOT_RUN'},comparison:{state:'NOT_RUN'},holdout:'NOT_RUN',blindReviews:'NOT_RUN'}
  const completed=new Map<Family,Awaited<ReturnType<typeof measureEncoder>>>()
  for(const name of ['siglip','gemma'] as const){
    const input=inputs.get(name)
    if(!input)continue
    signal.throwIfAborted()
    try{
      const {report:observation,result}=await evaluate(name,input)
      report[name]=observation
      completed.set(name,result)
    }catch(e){
      report[name]={state:'FAILED',code:publicCode(e)}
      process.exitCode=1
    }
  }
  signal.throwIfAborted()
  const old=completed.get('siglip'),next=completed.get('gemma')
  if(old&&next)report.comparison=compareProbes(old,next)
  console.log(JSON.stringify(report))
}
function publicCode(e:unknown){
  return signal.aborted?'PROBE_CANCELLED':e instanceof Error&&/^(?:PROBE|VISUAL|LOCAL|AI)_[A-Z_]+$/.test(e.message)?
    e.message:'PROBE_FAILED'
}

try{await main()}catch(e){
  console.error(JSON.stringify({state:'FAILED',code:publicCode(e)}))
  process.exitCode=1
}finally{
  await sampler.stop()
  process.removeListener('SIGTERM',cancel)
  process.removeListener('SIGINT',cancel)
}
