import fs from 'node:fs/promises'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {spawn,type ChildProcessWithoutNullStreams} from 'node:child_process'
import {StringDecoder} from 'node:string_decoder'
import type Database from 'better-sqlite3'
import sharp from 'sharp'
import {bindPythonDependencies} from '../services/ai-runtime/python-environment-binding'
import type {VisualAdmission,ResidencyPermit} from '../visual-ai/visual-admission'
import {RETRIEVAL_RESIDENT_BYTES,RETRIEVAL_COMPUTE_BYTES,publicCode,type RetrievalArtifact,type RetrievalModelLibrary} from './retrieval-model-library'
import type {RetrievalQualification,RetrievalWorkspaceStatus} from '../../shared/contracts/retrieval-workspace.contract'
import {createRetrievalRunnerArchive} from './retrieval-runner-archive'

import {checkRetrievalSubjects,dot,readSubjectImages} from './subject-checks'
import {validateRetrievalVectors} from './vector-storage'
export {validateRetrievalVectors} from './vector-storage'
interface Binding {python:string;modelId:string|null;fingerprint:string|null}
export function createRetrievalRuntime(d:{database:Database.Database;runner:string;archiveRoot?:string;models:RetrievalModelLibrary;admission:VisualAdmission;selectPython():Promise<string|null>;changed():void}) {
  d.database.exec('CREATE TABLE IF NOT EXISTS retrieval_runtime(singleton INTEGER PRIMARY KEY CHECK(singleton=1),record TEXT NOT NULL)')
  d.database.exec('CREATE TABLE IF NOT EXISTS retrieval_validation_reports(id TEXT PRIMARY KEY,record TEXT NOT NULL)')
  const archive=d.archiveRoot?createRetrievalRunnerArchive(d.database,d.archiveRoot):undefined
  let activeRunner=d.runner
  const binding=():Binding|null=>{const row=d.database.prepare('SELECT record FROM retrieval_runtime WHERE singleton=1').pluck().get();return typeof row==='string'?JSON.parse(row):null}
  const save=(value:Binding)=>d.database.prepare('INSERT INTO retrieval_runtime VALUES(1,?) ON CONFLICT(singleton) DO UPDATE SET record=excluded.record').run(JSON.stringify(value))
  let state:RetrievalWorkspaceStatus['runtime']['state']=binding()?'inactive':'unconfigured',error:string|null=null,
    child:ChildProcessWithoutNullStreams|undefined,resident:ResidencyPermit|undefined,active:RetrievalArtifact|undefined,
    peakRamBytes:number|null=null,loadMs:number|null=null,fingerprint:string|null=null,
    pending:{id:string;count:number;resolve(v:number[][]):void;reject(e:Error):void}|undefined,
    closing=Promise.resolve(),activation:Promise<void>|undefined,
    stopTimer:ReturnType<typeof setTimeout>|undefined,idleTimer:ReturnType<typeof setTimeout>|undefined,
    suspended=false,usingEncoder=false,
    validation:{id:string;abort:AbortController;done:Promise<void>}|undefined
  const stamps=new Map<string,string>()
  const stopping=new WeakSet<ChildProcessWithoutNullStreams>()
  const status=():RetrievalWorkspaceStatus['runtime']=>({state,modelId:binding()?.modelId??null,spaceId:active?.qualification?.spaceId??null,error,peakRamBytes,loadMs,pythonSelected:Boolean(binding()?.python)})
  const currentSpace=():RetrievalQualification|null=>{const c=binding();if(!c?.fingerprint||!c.modelId||suspended)return null
    const model=d.models.summary().models.find(v=>v.id===c.modelId&&v.trusted)
    return model?.qualification?.fingerprint===c.fingerprint?model.qualification:null}
  function qualificationForSpace(spaceId:string){
    if(!binding()?.fingerprint||suspended)return null
    const archived=archive?.binding(spaceId)
    const model=d.models.summary().models.find(item=>item.trusted&&
      (archived?item.id===archived.modelId:item.qualification?.spaceId===spaceId))
    return model?(archived?.qualification??model.qualification??null):null
  }
  const changed=()=>d.changed()
  const releaseIncrement=(permit:{release():void})=>{if(child&&state==='unknown')void closing.then(()=>permit.release());else permit.release()}
  const idle = () => !usingEncoder && !pending && !activation
  function touch(){clearTimeout(idleTimer);if(child&&state==='ready'&&idle()){resident?.setPhase('idle');const mode=d.admission.resourceStatus().policy.mode
    idleTimer=setTimeout(()=>{if(idle())void stop().catch(()=>{})},mode==='quiet'?0:mode==='accelerated'?300000:45000);idleTimer.unref?.()}}
  function observed(metrics:any){if(!Number.isSafeInteger(metrics?.rssBytes)||!Number.isSafeInteger(metrics?.peakRamBytes)||metrics.rssBytes<1||metrics.peakRamBytes<metrics.rssBytes)throw Error('RETRIEVAL_RESOURCE_INVALID')
    peakRamBytes=Math.max(peakRamBytes??0,metrics.peakRamBytes);resident?.observe(metrics.rssBytes,metrics.peakRamBytes)
    if(peakRamBytes>RETRIEVAL_RESIDENT_BYTES)throw Error('RETRIEVAL_RESOURCE_ESTIMATE_EXCEEDED')}
  async function stamp(file:string){const interpreter=file===binding()?.python;const s=interpreter?await fs.stat(file):await fs.lstat(file);if(!s.isFile()||(!interpreter&&s.isSymbolicLink()))throw Error('LOCAL_MODEL_CHANGED');return `${s.dev}:${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}:${interpreter?await fs.realpath(file):file}`}
  async function runtimeFingerprint(python:string,artifact:RetrievalArtifact,signal:AbortSignal,runner=d.runner) {
    const digest=createHash('sha256').update('siglip2-cpu-f32-224-original-text64-l2-v1').update(artifact.artifactFingerprint)
    digest.update(await fs.readFile(python)).update(await fs.readFile(runner))
    await bindPythonDependencies(python,digest,['torch-','transformers-','numpy-','pillow-','tokenizers-','psutil-'],signal)
    return digest.digest('hex')
  }
  async function stop(){
    clearTimeout(idleTimer)
    if(!child)return
    const owned=child
    if(!stopping.has(owned)){
      stopping.add(owned);resident?.setPhase('releasing');state='stopping';changed()
      try{owned.stdin.end(JSON.stringify({kind:'stop'})+'\n')}catch{/* Only close proves release. */}
      stopTimer=setTimeout(()=>{try{owned.kill()}catch{}},250);stopTimer.unref?.()
    }
    let cancel:ReturnType<typeof setTimeout>|undefined
    await Promise.race([closing,new Promise<void>(resolve=>{cancel=setTimeout(resolve,2500)})]);clearTimeout(cancel)
    if(child===owned){state='unknown';error='RETRIEVAL_PROCESS_EXIT_UNCONFIRMED';resident?.markUnconfirmed();changed();throw Error(error)}
  }
  async function start(artifact:RetrievalArtifact,python:string,signal:AbortSignal,runner=d.runner) {
    if(child){if(active?.id===artifact.id&&fingerprint===await runtimeFingerprint(python,artifact,signal,runner)&&state==='ready')return;await stop()}
    signal.throwIfAborted();if(child)throw Error('RETRIEVAL_PROCESS_EXIT_UNCONFIRMED')
    if(suspended)throw Error('VISUAL_ADMISSION_SUSPENDED')
    fingerprint=await runtimeFingerprint(python,artifact,signal,runner);activeRunner=runner
    resident=d.admission.reserveResident('retrieval-runtime',RETRIEVAL_RESIDENT_BYTES,signal)
    active=artifact;peakRamBytes=null;loadMs=null;state='loading';error=null;changed()
    let loadedResolve!:()=>void,loadedReject!:(error:Error)=>void
    const loaded=new Promise<void>((resolve,reject)=>{loadedResolve=resolve;loadedReject=reject})
    let resolveOwnedClose!: () => void
    closing = new Promise<void>(resolve => { resolveOwnedClose = resolve })
    const ownedResident = resident
    let owned: ChildProcessWithoutNullStreams
    try {
      owned = spawn(python,['-I','-B',runner,artifact.directory],{shell:false,windowsHide:true,stdio:['pipe','pipe','pipe'],env:{PATH:process.env.PATH,SYSTEMROOT:process.env.SYSTEMROOT,LANG:'en_US.UTF-8',OMP_NUM_THREADS:'2'}})
    } catch (failure) {
      ownedResident.release()
      resident = undefined
      active = undefined
      state = 'failed'
      error = 'RETRIEVAL_RUNTIME_UNAVAILABLE'
      resolveOwnedClose()
      throw failure
    }
    child=owned
    const decoder=new StringDecoder('utf8');let output='',stderr=0
    const fail=(code:string)=>{
      // Ending stdin/killing a cancelled worker can emit EPIPE and late output.
      // Its requested shutdown is already tracked; only close proves release.
      // An unrelated/failed running worker still retains its actual failure.
      if(child!==owned||stopping.has(owned))return
      error=code;state='failed';loadedReject(Error(code));pending?.reject(Error(code));pending=undefined;try{owned.kill()}catch{};changed()
    }
    owned.on('error',()=>fail('RETRIEVAL_RUNTIME_UNAVAILABLE'))
    owned.stdin.on('error',()=>fail('RETRIEVAL_STREAM_FAILED'));owned.stdout.on('error',()=>fail('RETRIEVAL_STREAM_FAILED'));owned.stderr.on('error',()=>fail('RETRIEVAL_STREAM_FAILED'))
    owned.stderr.on('data',(chunk:Buffer)=>{stderr+=chunk.length;if(stderr>1024**2)fail('RETRIEVAL_OUTPUT_TOO_LARGE')})
    owned.stdout.on('data',(chunk:Buffer)=>{
      if(child!==owned||stopping.has(owned))return
      output+=decoder.write(chunk);if(Buffer.byteLength(output)>1024**2){fail('RETRIEVAL_OUTPUT_TOO_LARGE');return}
      for(;;){const end=output.indexOf('\n');if(end<0)break;const line=output.slice(0,end);output=output.slice(end+1)
        try{const message=JSON.parse(line);if(message.metrics)observed(message.metrics)
          if(message.kind==='loaded'){if(message.dimension!==768||!Number.isSafeInteger(message.loadMs))throw Error('RETRIEVAL_SPACE_UNSUPPORTED');loadMs=message.loadMs;state='ready';loadedResolve()}
          else if(message.kind==='result'&&pending&&pending.id===message.id){const p=pending,vectors=validateRetrievalVectors(message.vectors,p.count);pending=undefined;p.resolve(vectors)}
          else if(message.kind==='error'&&pending&&pending.id===message.id){const p=pending;pending=undefined;p.reject(Error(publicCode(Error(message.code))))}
          else if(message.kind==='failed')fail('RETRIEVAL_RUNTIME_FAILED')
          else if(message.kind!=='metrics')throw Error('RETRIEVAL_PROTOCOL_FAILED')
        }catch(e){fail(publicCode(e))}
      }
    })
    owned.once('close', () => {
      ownedResident.release()
      resolveOwnedClose()
      loadedReject(Error(error ?? 'RETRIEVAL_RUNTIME_EXITED'))
      if (child !== owned) return
      clearTimeout(stopTimer)
      clearTimeout(idleTimer)
      child = undefined
      resident = undefined
      active = undefined
      stamps.clear()
      state = error ? 'failed' : 'inactive'
      pending?.reject(Error(error ?? 'RETRIEVAL_RUNTIME_EXITED'))
      pending = undefined
      changed()
    })
    let timeout:ReturnType<typeof setTimeout>|undefined
    const abort=()=>{fail('RETRIEVAL_CANCELLED')}
    signal.addEventListener('abort',abort,{once:true})
    try{await Promise.race([loaded,new Promise<never>((_,reject)=>{timeout=setTimeout(()=>reject(Error('RETRIEVAL_LOAD_TIMEOUT')),120000)})]);signal.throwIfAborted()
      for(const file of [python,runner,...artifact.release.files.map(f=>path.join(artifact.directory,f.name))])stamps.set(file,await stamp(file))
      changed()
    }catch(e){error=publicCode(e);await stop();throw e}
    finally{clearTimeout(timeout);signal.removeEventListener('abort',abort)}
  }
  async function request(kind:'texts'|'images',values:string[],signal:AbortSignal) {
    if(!child||state!=='ready'||pending||signal.aborted)throw Error('RETRIEVAL_RUNTIME_BUSY')
    clearTimeout(idleTimer)
    resident?.setPhase('executing')
    const owned=child
    const result=new Promise<number[][]>((resolve,reject)=>{
      const id=randomUUID();pending={id,count:values.length,resolve,reject}
      try{owned.stdin.write(JSON.stringify({kind,id,[kind]:values})+'\n')}catch{pending=undefined;reject(Error('RETRIEVAL_STREAM_FAILED'))}
    })
    const abort=()=>{void stop().catch(()=>{});pending?.reject(Error('RETRIEVAL_CANCELLED'));pending=undefined}
    signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort()
    try{const value=await result;signal.throwIfAborted();return value}finally{signal.removeEventListener('abort',abort);touch()}
  }
  async function current(signal:AbortSignal,requestedSpace?:string):Promise<RetrievalArtifact> {
    const c=binding();if(!c?.modelId||!c.fingerprint||suspended)throw Error('RETRIEVAL_NOT_QUALIFIED')
    // Trust is checked anew even when weights remain resident.
    const archived=requestedSpace?await archive?.resolve(requestedSpace):null
    const model=d.models.summary().models.find(v=>archived?v.id===archived.binding.modelId:requestedSpace?v.qualification?.spaceId===requestedSpace:v.id===c.modelId)
    const qualification=archived?.binding.qualification??model?.qualification
    if(!model?.trusted||!qualification||!requestedSpace&&qualification.fingerprint!==c.fingerprint)throw Error('RETRIEVAL_NOT_QUALIFIED')
    const expected=qualification.fingerprint,modelId=model.id,python=archived?.binding.python??c.python,runner=archived?.runner??d.runner
    const preserve=async(artifact:RetrievalArtifact)=>archive&&!archived?archive.preserve({modelId,python,artifactFingerprint:artifact.artifactFingerprint,qualification},d.runner,signal):runner
    if(child&&active?.id===modelId&&active.qualification?.spaceId===qualification.spaceId&&state==='ready'){
      for(const [file,prior] of stamps)if(await stamp(file)!==prior){await stop();throw Error('LOCAL_MODEL_CHANGED')}
      if(await runtimeFingerprint(python,active,signal,activeRunner)!==expected){await stop();throw Error('LOCAL_MODEL_CHANGED')}
      await preserve(active)
      return active
    }
    if(activation){await activation;signal.throwIfAborted();return current(signal,requestedSpace)}
    const task=(async()=>{const artifact=await d.models.resolve(modelId,signal)
      if(archived&&archived.binding.artifactFingerprint!==artifact.artifactFingerprint)throw Error('LOCAL_MODEL_CHANGED')
      artifact.qualification=qualification
      if(await runtimeFingerprint(python,artifact,signal,runner)!==expected)throw Error('LOCAL_MODEL_CHANGED')
      const pinned=await preserve(artifact)
      if(await runtimeFingerprint(python,artifact,signal,pinned)!==expected)throw Error('LOCAL_MODEL_CHANGED')
      await start(artifact,python,signal,pinned)})()
    activation=task
    try{await task;return active!}finally{if(activation===task)activation=undefined}
  }
  const queue = new Map<AbortController, Promise<void>>()
  async function embed(kind: 'texts' | 'images', values: string[], signal: AbortSignal,
    priority: 'foreground' | 'background' = 'foreground', spaceId?: string) {
    if (values.length < 1 || values.length > 8 || values.some(v => typeof v !== 'string' || v.length < 1 ||
        v.length > (kind === 'texts' ? 4096 : 6 * 1024 ** 2))) throw Error('RETRIEVAL_INPUT_INVALID')
    if (suspended || !binding()?.fingerprint) throw Error('RETRIEVAL_NOT_QUALIFIED')
    if (validation || queue.size >= 4) throw Error('RETRIEVAL_RUNTIME_BUSY')
    const controller = new AbortController(), cancel = () => controller.abort()
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted) cancel()
    let finish!: () => void
    queue.set(controller, new Promise<void>(resolve => { finish = resolve }))
    try {
      const permit = await d.admission.reserveLocalWork('retrieval', RETRIEVAL_COMPUTE_BYTES, controller.signal, priority)
      usingEncoder = true
      clearTimeout(idleTimer)
      try {
        controller.signal.throwIfAborted()
        const artifact = await current(controller.signal, spaceId)
        controller.signal.throwIfAborted()
        return { vectors: await request(kind, values, controller.signal), space: artifact.qualification! }
      } catch (failure) {
        if (child && (controller.signal.aborted || state === 'failed')) await stop()
        throw failure
      } finally { usingEncoder = false; releaseIncrement(permit) }
    } finally {
      queue.delete(controller)
      signal.removeEventListener('abort', cancel)
      finish()
      touch()
    }
  }
  const subjectImages=()=>readSubjectImages(d.runner)
  const api={
    status,currentSpace,qualificationForSpace,subjectImages,
    async selectRuntime(){if(activation||pending||validation||queue.size)throw Error('RETRIEVAL_RUNTIME_BUSY');const python=await d.selectPython();if(!python)return
      const real=path.resolve(python);await fs.realpath(real);if(!path.isAbsolute(python))throw Error('RETRIEVAL_RUNTIME_UNAVAILABLE')
      await stop();const prior=binding();save({python:real,modelId:prior?.modelId??null,fingerprint:null});state='inactive';changed()},
    async verifyUse(id:string){
      const c=binding();if(!c?.python)throw Error('RETRIEVAL_PYTHON_REQUIRED')
      if(suspended)throw Error('VISUAL_ADMISSION_SUSPENDED')
      if(validation||activation||pending||queue.size)throw Error('RETRIEVAL_RUNTIME_BUSY')
      const prior=c,abort=new AbortController()
      let finish!:()=>void
      validation={id,abort,done:new Promise<void>(resolve=>{finish=resolve})}
      const deadline=setTimeout(()=>abort.abort(),120000)
      const signal=abort.signal;state='checking';error=null;changed()
      let compute:{release():void}|undefined
      try{
        compute=await d.admission.reserveLocalWork('retrieval',RETRIEVAL_COMPUTE_BYTES,signal)
        usingEncoder=true
        clearTimeout(idleTimer)
        signal.throwIfAborted()
        const artifact=await d.models.resolve(id,signal)
        signal.throwIfAborted()
        await start(artifact,c.python,signal)
        const images=await subjectImages()
        const imageVectors=await request('images',images.map(v=>v.toString('base64')),signal)
        const {languages,imageChecks,subjectScores}=await checkRetrievalSubjects(imageVectors,texts=>request('texts',texts,signal))
        const additionalChecks:RetrievalQualification['languages']=[],colourScores:Record<string,number[][]>={}
        const colours=await Promise.all(['#ed1010','#1010ed'].map(color=>sharp({create:{width:224,height:224,channels:3,background:color}}).jpeg().toBuffer()))
        const colourVectors=await request('images',colours.map(v=>v.toString('base64')),signal)
        for(const [language,texts] of [['zh',['一张纯红色的图片','一张纯蓝色的图片']],['en',['a solid red image','a solid blue image']],['mixed',['红色 red image','蓝色 blue image']]] as const){
          const vectors=await request('texts',[...texts],signal);colourScores[language]=vectors.map(v=>colourVectors.map(image=>dot(v,image)))
          additionalChecks.push({language,correct:vectors.filter((v,i)=>dot(v,colourVectors[i])>dot(v,colourVectors[1-i])).length,total:2})
        }
        d.database.prepare('INSERT INTO retrieval_validation_reports VALUES(?,?)').run(randomUUID(),JSON.stringify({fingerprint,modelId:id,testedAt:new Date().toISOString(),recipe:'public-subjects-and-colour-report-v1',languages,imageChecks,additionalChecks,subjectScores,colourScores}))
        d.database.prepare('DELETE FROM retrieval_validation_reports WHERE rowid NOT IN (SELECT rowid FROM retrieval_validation_reports ORDER BY rowid DESC LIMIT 20)').run()
        if(languages.some(v=>v.correct!==v.total))throw Error('RETRIEVAL_CAPABILITY_FAILED')
        if(imageChecks.correct!==imageChecks.total)throw Error('RETRIEVAL_CAPABILITY_FAILED')
        const qualification:RetrievalQualification={fingerprint:fingerprint!,spaceId:createHash('sha256').update(fingerprint!+'siglip2-768-l2-cosine-v1').digest('hex'),dimension:768,
          encoding:'float32-le',normalization:'l2',distance:'cosine',imageRecipe:'siglip2-rgb-224-v1',textRecipe:'siglip2-original-text-64-v1',languages,
          validationRecipe:'public-subjects-and-colour-report-v1',imageChecks,additionalChecks,testedAt:new Date().toISOString(),peakRamBytes:peakRamBytes!}
        signal.throwIfAborted()
        const pinned=await archive?.preserve({modelId:id,python:c.python,artifactFingerprint:artifact.artifactFingerprint,qualification},d.runner,signal)
        if(await runtimeFingerprint(c.python,artifact,signal,pinned??d.runner)!==qualification.fingerprint)throw Error('LOCAL_MODEL_CHANGED')
        signal.throwIfAborted();d.models.recordQualification(id,qualification);artifact.qualification=qualification;active=artifact
        save({python:c.python,modelId:id,fingerprint:fingerprint!});state='ready';error=null;changed()
      }catch(e){error=publicCode(e);await stop();save(prior);state='failed';changed();throw e}
      finally{
        usingEncoder=false
        if(compute)releaseIncrement(compute)
        clearTimeout(deadline)
        validation=undefined
        finish()
        touch()
      }
    },
    cancelValidation(){validation?.abort.abort()},
    embedTexts:(texts:string[],signal:AbortSignal,priority?:'foreground'|'background',spaceId?:string)=>embed('texts',texts,signal,priority,spaceId),
    embedImages:(images:Uint8Array[],signal:AbortSignal,priority?:'foreground'|'background',spaceId?:string)=>embed('images',images.map(v=>Buffer.from(v).toString('base64')),signal,priority,spaceId),
    async releaseIdle(){if(!idle())return false;await stop();return true},
    async rebalance(){if(d.admission.resourceStatus().pressure&&idle())await stop()},
    async suspendAndDrain(){
      suspended=true
      const current=validation
      current?.abort.abort()
      for(const controller of queue.keys())controller.abort()
      await current?.done
      await Promise.all(queue.values())
      await stop()
    },
    resume(){suspended=false},
    async revoke(id:string){
      d.models.trust(id,false)
      archive?.revoke(id)
      const current=validation
      if(binding()?.modelId===id||active?.id===id||current?.id===id){
        current?.abort.abort()
        for(const controller of queue.keys())controller.abort()
        await current?.done
        await Promise.all(queue.values())
        await stop()
      }
    },
  }
  const pressureTimer=setInterval(()=>{void api.rebalance().catch(()=>{})},2000);pressureTimer.unref?.()
  return api
}
export type RetrievalRuntime=ReturnType<typeof createRetrievalRuntime>
