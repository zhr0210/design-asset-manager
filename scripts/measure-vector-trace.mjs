import {build} from 'esbuild'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'
import sharp from 'sharp'
import {flatArt,alternateArt,sampleShape,compareTracing} from './test-support/vector-fixtures.mjs'
import {editorCommand,editTracedPath} from './test-support/vector-editor.mjs'

const ink=process.env.DAM_VERIFY_INKVEC
const editor=process.env.DAM_VERIFY_INKSCAPE
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const identity='adeb52c34f4315d95192b0f8cdb54e737f3c2ebae1e07298e969d7c4b6ad5f36'
if (!ink || !path.isAbsolute(ink) || digest(fs.readFileSync(ink))!==identity || !editor || !path.isAbsolute(editor)) {
  throw Error('This comparison needs the approved local non-restore Inkvec and an explicitly selected Inkscape')
}
const root=path.resolve('.scratch','vector-trials')
fs.mkdirSync(root,{recursive:true})
const dir=fs.mkdtempSync(path.join(root,'trial-'))
const home=path.join(dir,'profile')
const write=(name,data)=>fs.writeFileSync(path.join(dir,name),data,{flag:'wx'})
const version=editorCommand(editor,home,['--version']).stdout.trim()
console.log(path.relative(process.cwd(),dir),version)

await build({entryPoints:['src/main/image-tools/vector-worker.ts','src/main/image-tools/vector-worker-port.ts'],
  platform:'node',format:'cjs',bundle:true,packages:'external',outdir:dir,outExtension:{'.js':'.cjs'}})
const {runVectorWorker}=createRequire(import.meta.url)(path.join(dir,'vector-worker-port.cjs'))
const worker=path.join(dir,'vector-worker.cjs')
const report={inkvec:identity,editor:version,inkvecBytes:fs.statSync(ink).size,
  localModules:['vector-worker.cjs','vector-worker-port.cjs'].map(name=>fs.statSync(path.join(dir,name)).size),runs:[],edits:[]}
const shots=[]
for (const [name,painter] of Object.entries(process.argv.includes("--alternate") ? alternateArt : flatArt)) for (const noisy of [false,true]) {
  const source=sampleShape(painter,noisy),target=sampleShape(painter)
  const png=await sharp(source.data,{raw:{width:256,height:256,channels:4}}).png().toBuffer()
  const sample=name+(noisy?'-noise':'-clean')
  write(sample+'.png',png)
  shots.push({sample,png,noisy,target})
}

function checkInkvec(text) {
  const geometry=text.replace(/<metadata>[\s\S]*?<\/metadata>/g,'').replace(/<!--[\s\S]*?-->/g,'')
  const elements=geometry.match(/<(?:path|circle)\b[^<>]+\/>/g)??[]
  const frame=geometry.replace(/<(?:path|circle)\b[^<>]+\/>|<g id="[A-Za-z0-9_-]+">|<\/g>/g,'').replace(/\s/g,'')
  if (!/^<svgxmlns="http:\/\/www.w3.org\/2000\/svg"viewBox="(?:-0\.5-0\.5|00)256256"width="256"height="256"><\/svg>$/.test(frame) || !elements.length) throw Error('Inkvec returned a different viewport or non-path element')
  for(const shape of elements){
    if (/^<circle id="[A-Za-z0-9_-]+" cx="[0-9.]+" cy="[0-9.]+" r="[0-9.]+" fill="(?:none|#[a-fA-F0-9]{6})"(?: fill-opacity="[0-9.]+")?(?: stroke="#[a-fA-F0-9]{6}" stroke-width="[0-9.]+")?\/>$/.test(shape)) continue
    const residual=shape.replace(/ (?:id="[A-Za-z0-9_-]+"|d="[MLCQHVZmlcqhvsSz0-9,. -]+"|fill="#[a-fA-F0-9]{6}"|(?:fill-)?opacity="[0-9.]+"|fill-rule="evenodd")/g,'')
    if (residual!=='<path/>') throw Error('Unexpected Inkvec path attributes '+residual.slice(0,65))
  }
}
async function trace({sample,png},engine,denoise,key) {
  const start=performance.now()
  let document
  if (engine==='local') {
    const result=await runVectorWorker(worker,png,{colors:8,detail:'balanced',denoise},new AbortController().signal)
    document=result.document
    write(key+'.svg',document)
  } else {
    let input=sample+'.png'
    if (denoise) {
      input=key+'.png'
      write(input,await sharp(png).median(3).png().toBuffer())
    }
    const args=[input,'-o',key+'.svg','--mode','balanced','--colors','8','--min-area','4','--no-gradients','--no-detect-strokes','--cutout','--sr','off','--restore','off','-q']
    const p=spawnSync(ink,args,{timeout:10_000,cwd:dir,env:{HOME:home,TMPDIR:path.join(home,'tmp'),PATH:'/usr/bin:/bin',LANG:'en_US.UTF-8'}})
    if (p.status!==0) throw Error('Inkvec failed '+p.status)
    document=fs.readFileSync(path.join(dir,key+'.svg'),'utf8')
  }
  const ms=performance.now()-start
  const bytes=Buffer.byteLength(document)
  const circles=(document.match(/<circle /g)??[]).length
  const nodes=4*circles+Array.from(document.matchAll(/\sd="([^"]+)"/g),m=>(m[1].match(/[MLCQHVS]/gi)??[]).length).reduce((a,b)=>a+b,0)
  if (!nodes || nodes>50_000 || bytes>2*1024**2 || ms>10_000) throw Error('Generation budget exceeded')
  if (engine==='inkvec') checkInkvec(document)
  const pixels=await sharp(Buffer.from(document),{limitInputPixels:256*256}).ensureAlpha().raw().toBuffer()
  return {metrics:{nodes,circles,ms,bytes,hash:digest(document)},pixels}
}

const plans=[['local',false],['inkvec',false],['local',true],['inkvec',true]]
for (let round=0; round<3; round++) for (const shot of shots) {
  for (let index=0; index<plans.length; index++) {
    const [engine,denoise]=plans[(index+round)%plans.length]
    const key=[shot.sample,engine,Number(denoise),round].join('-')
    const entry={key,sample:shot.sample,input:digest(shot.png),round,engine,denoise,noisy:shot.noisy}
    try {
      const {metrics,pixels}=await trace(shot,engine,denoise,key)
      Object.assign(entry,metrics,compareTracing(shot.target,pixels))
    } catch(error) { entry.error=error.message }
    report.runs.push(entry)
    fs.appendFileSync(path.join(dir,'runs.ndjson'),JSON.stringify(entry)+'\n')
  }
}
for (const record of report.runs.filter(r=>!r.noisy&&!r.error&&!r.round)) {
  const key=record.key
  const edit={key}
  try {
    Object.assign(edit,await editTracedPath(editor,home,path.join(dir,key+'.svg'),path.join(dir,key+'-edited.svg')))
  } catch(error) { edit.error=error.message }
  report.edits.push(edit)
  fs.appendFileSync(path.join(dir,'edits.ndjson'),JSON.stringify(edit)+'\n')
}
for (const shot of shots) if (digest(fs.readFileSync(path.join(dir,shot.sample+'.png')))!==digest(shot.png)) throw Error('Input changed')
write('result.json',JSON.stringify(report,null,2))
console.log('trial count',report.runs.length,'generation errors',report.runs.filter(r=>r.error).length,'editor checks',report.edits.length,'editor errors',report.edits.filter(r=>r.error).length)
if (report.runs.some(r=>r.error) || report.edits.some(r=>r.error)) process.exitCode=1
