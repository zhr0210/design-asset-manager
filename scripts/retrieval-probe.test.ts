import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {createVisualAdmission} from '../src/main/visual-ai/visual-admission'
import {packages,prepareFiles} from './test-support/retrieval-packages'
import {runEncoder} from './test-support/encoder-process'
import {probeSamples,measureEncoder,compareProbes} from './test-support/retrieval-probe'

const digest=(data:string)=>createHash('sha256').update(data).digest('hex')
const controller=()=>new AbortController()
const permit=()=>createVisualAdmission({memory:()=>({total:16*1024**3,free:12*1024**3})})
const python=execFileSync(process.platform==='win32'?'python':'python3',['-I','-B','-c','import sys;print(sys.executable)'],{encoding:'utf8'}).trim()
async function isolated(fn:(home:string)=>Promise<void>){
  const home=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'probe-')))
  try{await fn(home)}finally{await fs.rm(home,{recursive:true,force:true})}
}
test('the two 768-dimensional encoders pin different bytes and text/image recipes',()=>{
  assert.equal(packages.gemma.files.length,13)
  assert.equal(packages.siglip.files.length,7)
  for(const spec of Object.values(packages)) {
    assert.match(spec.revision,/^[a-f0-9]{40}$/)
    assert.equal(new Set(spec.files.map(item=>item.name)).size,spec.files.length)
    for(const item of spec.files) {
      assert.match(item.sha256,/^[a-f0-9]{64}$/)
      assert.ok(item.bytes>0)
      assert.doesNotMatch(item.name,/\.py|pkl|\.bin|\.\./)
      assert.ok(!packages[spec===packages.siglip?'gemma':'siglip'].files.some(x=>x.sha256===item.sha256))
    }
  }
  assert.match(packages.gemma.text,/SearchQuery/)
  assert.notEqual(packages.gemma.image,packages.siglip.image)
  assert.notEqual(packages.gemma.text,packages.siglip.text)
})
test('only regular approved bytes enter isolation, no extra scripts, missing or changed inputs fail closed',()=>isolated(async home=>{
  const source=path.join(home,'in'),sub=path.join(source,'1_Pooling'),signal=controller().signal
  await fs.mkdir(sub,{recursive:true})
  const model=path.join(source,'model.safetensors')
  const items=[{name:'model.safetensors',bytes:3,sha256:digest('abc')},{name:'1_Pooling/config.json',bytes:2,sha256:digest('{}')}]
  await fs.writeFile(model,'abc')
  await fs.writeFile(path.join(source,'unexpected.py'),'raise RuntimeError("unexpected code")')
  const stage=(id:string)=>prepareFiles(items,source,path.join(home,id),signal)
  await assert.rejects(stage('missing'))
  await fs.writeFile(path.join(sub,'config.json'),'{}')
  await stage('good')
  assert.deepEqual((await fs.readdir(path.join(home,'good'))).sort(),['1_Pooling','model.safetensors'])
  await fs.writeFile(model,'abd')
  await assert.rejects(stage('changed'))
  assert.equal(await fs.readFile(path.join(home,'good','model.safetensors'),'utf8'),'abc')
  await fs.unlink(model)
  await fs.symlink(path.join(home,'good','model.safetensors'),model)
  await assert.rejects(stage('link'))
  await fs.unlink(model)
  await fs.writeFile(model,'abc')
  await fs.rename(sub,path.join(home,'external'))
  await fs.symlink(path.join(home,'external'),sub,'junction')
  await assert.rejects(stage('directory-link'))
  await assert.rejects(prepareFiles(items,source,path.join(home,'aborted'),AbortSignal.abort()))
}))
const fixture=String.raw`
import sys,json,os,time
mode=sys.argv[1]
metrics={"rssBytes":1024,"peakRamBytes":2048}
def send(**values): print(json.dumps({**values,"metrics":metrics}),flush=True)
if os.environ.get("HOME")!=os.getcwd() or "DAM_TEST_UNRELATED" in os.environ: sys.exit(1)
if mode=="hang": time.sleep(20)
if mode=="over": metrics["peakRamBytes"]=12*1024**3
send(kind="loaded",dimension=768,loadMs=1)
for line in sys.stdin:
    msg=json.loads(line)
    if msg["kind"]=="stop": break
    if mode=="invalid": print("should-never-be-public",flush=True); sys.exit(1)
    def row(i): return [int(x==i%2) for x in range(767 if mode=="short" else 768)]
    send(kind="result",id="wrong" if mode=="stale" else msg["id"],vectors=[row(i) for i,_ in enumerate(msg[msg["kind"]])])
if mode=="exit": sys.exit(3)
`
async function controlled(home:string,mode:string,abort=controller(),admission=permit()){
  const runner=path.join(home,'controlled.py')
  await fs.writeFile(runner,fixture)
  const context={python,runner,directory:mode,home,admission,signal:abort.signal}
  return runEncoder(context,[{kind:'texts',texts:['one','two']}])
}
test('actual child close is required after success, wrong id, mixed output, invalid dimension, budget or failed exit',()=>isolated(async home=>{
  const admission=permit()
  for(const mode of ['valid','stale','invalid','short','over','exit']) {
    const result=controlled(home,mode,controller(),admission)
    if(mode==='valid') {
      const {responses,peakBytes}=await result
      assert.equal(responses[0].length,2)
      assert.equal(peakBytes,2048)
    } else await assert.rejects(result,(e:Error)=>/^PROBE_[A-Z_]+$/.test(e.message))
    assert.equal(admission.inspect().requests,0)
    assert.equal(admission.resourceStatus().residentBytes,0)
  }
}))
test('aborting an unresponsive child drains both permits without waiting for a reply',()=>isolated(async home=>{
  const admission=permit(),abort=controller()
  const result=controlled(home,'hang',abort,admission)
  const timeout=setTimeout(()=>abort.abort(),250)
  try{await assert.rejects(result)}finally{clearTimeout(timeout)}
  assert.equal(admission.inspect().requests,0)
  assert.equal(admission.resourceStatus().residentBytes,0)
}))
test('reopen uses only matching persisted images, repeats fresh queries, rejects a second space with different subjects',()=>isolated(async home=>{
  const samples=await probeSamples()
  const runner=path.join(home,'controlled.py')
  await fs.writeFile(runner,fixture)
  const context={python,runner,directory:'valid',home,admission:permit(),signal:controller().signal}
  const first=await measureEncoder(context,'a'.repeat(64),samples)
  assert.equal(first.reused,0)
  const second=await measureEncoder(context,'a'.repeat(64),samples)
  assert.equal(second.reused,samples.images.length)
  assert.equal(second.textQueries,6)
  assert.equal(second.imageQueries,2)
  const other=await measureEncoder(context,'b'.repeat(64),samples)
  assert.equal(other.reused,0)
  assert.equal(compareProbes(first,other).variant.zh.recall,1)
  assert.throws(()=>compareProbes(first,second))
  const changed=await measureEncoder(context,'b'.repeat(64),{...samples,images:[Buffer.from('changed'),...samples.images.slice(1)]})
  assert.equal(changed.reused,samples.images.length-1)
  assert.throws(()=>compareProbes(first,changed))
  await fs.writeFile(path.join(home,'vectors','a'.repeat(64),first.views[0]),Buffer.alloc(768*4))
  await assert.rejects(measureEncoder(context,'a'.repeat(64),samples))
}))

test('CLI does not inspect a default model or publish inputs or paths even after explicit failure',()=>isolated(async home=>{
  const script=path.resolve('scripts/run-ts-test.mjs')
  const probe=path.resolve('scripts/measure-retrieval-encoders.ts')
  const child=await import('node:child_process')
  const invoke=(args:string[])=>child.spawnSync(process.execPath,[script,probe,...args],{
    env:{HOME:home,USERPROFILE:home,PATH:process.env.PATH,TMPDIR:home,SYSTEMROOT:process.env.SYSTEMROOT},
    encoding:'utf8',timeout:15000
  })
  const empty=invoke([])
  assert.equal(empty.status,0)
  const report=JSON.parse(empty.stdout)
  assert.equal(report.qualification,false)
  for(const key of ['siglip','gemma','comparison'])assert.equal(report[key].state,'NOT_RUN')
  const bad=invoke(['--gemma',python,path.join(home,'synthetic-missing')])
  assert.ifError(bad.error)
  assert.equal(bad.status,1)
  assert.ok(!bad.stdout.includes(home)&&!bad.stderr.includes(home))
  assert.deepEqual(JSON.parse(bad.stdout).gemma,{state:'FAILED',code:'PROBE_SOURCE'})
  assert.equal(invoke(['--siglip',python,'relative']).status,1)
  assert.ok(!(await fs.readdir(home)).some(name=>name.startsWith('dam-encoder-')))
}))
