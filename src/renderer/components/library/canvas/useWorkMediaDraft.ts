import {useEffect,useRef,useState} from 'react'
import type {WorkMediaScope, WorkMediaSnapshot, WorkMediaWrite} from '../../../../shared/contracts/work-media.contract'
import {validateWorkSourceUrl} from '../../../../shared/contracts/work-media.contract'
import {currentWorkspaceDraft,flushWorkspaceDrafts,holdWorkspaceDraft,removeWorkspaceDraft,suspendRecoveredWorkspaceDraft} from '../../../workspace-drafts'
import {connectTransitionParticipant} from '../../../workspace-transition-participant'
import {mediaDraftId,type WorkMediaActions} from './work-media-api'
import {adoptVideo,fromMedia,keepDraft,resolveDifference,sameSettings,savedVideo,type MediaDifference,type VideoDraft,type VideoSettings} from './work-media-draft'

type Operation='save'|'capture'|'remove'
const describe=(error:unknown)=>error instanceof Error?error.message:'视频参考暂不可用，请重试。'
export function useWorkMediaDraft(scope:WorkMediaScope,actions:WorkMediaActions,close:()=>void,onDirty?:(dirty:boolean)=>void){
  const draftScope={libraryIdentity:scope.libraryIdentity,generation:scope.generation,kind:'work-media' as const,entityId:mediaDraftId(scope)}
  const [draft,setDraft]=useState<VideoDraft|undefined>(()=>{
    const local=currentWorkspaceDraft(draftScope)
    return local&&{value:local.value as VideoSettings,base:local.base as VideoDraft['base']}
  })
  const [snapshot,setSnapshot]=useState<WorkMediaSnapshot>()
  const [busy,setBusy]=useState(false),[status,setStatus]=useState(''),[error,setError]=useState('')
  const [sourceError,setSourceError]=useState('')
  const [playback,setPlayback]=useState<'loading'|'ready'|'failed'>('loading')
  const playbackActive=useRef(false)
  const video=useRef<HTMLVideoElement>(null),composing=useRef(false),running=useRef(false),live=useRef(false)
  const active=useRef(draft)
  const dirty=draft&&!sameSettings(draft.value,draft.base.value)
  const waiting=Boolean(draft?.base.pending)
  const resolving=Boolean(draft?.base.differences?.length)
  const conflict=Boolean(draft&&snapshot&&draft.base.revision!==snapshot.revision)
  const wrongSource=Boolean(draft&&snapshot&&draft.base.sourceGeneration&&draft.base.sourceGeneration!==snapshot.sourceGeneration)
  const blocked=busy||waiting||resolving||wrongSource||conflict||Boolean(sourceError)

  function install(next:VideoDraft){
    active.current=next
    setDraft(next)
    if(keepDraft(next))holdWorkspaceDraft(draftScope,next.value,next.base)
    else if(currentWorkspaceDraft(draftScope))removeWorkspaceDraft(draftScope)
  }
  function update(patch:Partial<VideoSettings>){
    const current=active.current
    if(!current||running.current||current.base.pending||current.base.differences?.length||wrongSource)return
    const value={...current.value,...patch}
    if(sameSettings(value,current.value))return
    install({value,base:patch.selectedFrameId?{...current.base,missingSelection:false}:current.base})
    setStatus('')
    setError('')
  }
  function setSource(text:string){
    if(/[?#]/.test(text)||/^[^/]*\/\/[^/]*@/.test(text)){
      setSourceError('来源网址不能包含账号、查询参数或认证信息。请重新输入公开页面地址。')
      return
    }
    setSourceError('')
    update({sourceUrl:text})
  }
  function samplePosition(){
    const el=video.current
    if(!el||!playbackActive.current||el.seeking||!Number.isFinite(el.currentTime)||el.currentTime>=el.duration)return
    update({positionTicks:Math.round(el.currentTime*1e7)})
  }
  function apply(next:VideoDraft){
    playbackActive.current=false
    install(next)
    const el=video.current
    if(el&&Number.isFinite(el.duration)&&next.value.positionTicks/1e7<el.duration)
      el.currentTime=next.value.positionTicks/1e7
  }
  function adopt(){
    if(!snapshot||!draft||wrongSource||resolving||waiting||running.current)return
    apply(adoptVideo(scope,draft,snapshot))
    setError('')
    setStatus('已载入最新帧列表，保留本机修改。请核对后保存。')
  }
  function resolve(change:MediaDifference,local:boolean){
    if(!draft||running.current)return
    apply(resolveDifference(draft,change,local))
  }
  function discardOrphan(index:number){
    if(!draft||running.current)return
    install({...draft,base:{...draft.base,orphaned:draft.base.orphaned?.filter((_,i)=>i!==index)}})
  }
  function receive(saved:WorkMediaSnapshot,failure?:string){
    if(saved.assetId!==scope.assetId)throw Error('视频身份已变化，请重新打开。')
    setSnapshot(saved)
    const held=active.current
    if(!held){install(savedVideo(scope,saved));return}
    if(held.base.sourceGeneration&&held.base.sourceGeneration!==saved.sourceGeneration){
      setError('视频原件版本已变化，原草稿只供核对。')
      return
    }
    const pending=held.base.pending
    if(!pending)return
    const found=saved.frames.find(frame=>frame.requestId===pending.requestId&&
      frame.requestedTicks===pending.requestedTicks&&frame.sourceGeneration===pending.sourceGeneration)
    if(found){
      apply(savedVideo(scope,saved,held.base))
      setError('')
      setStatus('已核对捕获结果，参考帧已保存。')
    }else{
      install({...held,base:{...held.base,pending:undefined,retry:saved.revision===pending.revision?pending:undefined}})
      setError((failure?failure+' ':'')+'未找到本次捕获的参考帧。请核对当前帧列表和时间，再决定是否捕获。')
    }
  }
  async function read(){
    const response=await actions.read(scope)
    if(!response.success)throw Error(response.error)
    return response.value
  }
  function lock(value:boolean){running.current=value;setBusy(value)}
  async function refresh(){
    if(running.current)return
    lock(true)
    setStatus('')
    setError('')
    try{
      const fresh=await read()
      if(live.current)receive(fresh)
    }catch(cause){if(live.current)setError(describe(cause))}
    finally{if(live.current)lock(false)}
  }
  useEffect(()=>{
    live.current=true
    let current=true
    void read().then(saved=>{
      if(current)receive(saved)
    }).catch(cause=>{if(current)setError(describe(cause))})
    const pause=()=>video.current?.pause()
    window.addEventListener('blur',pause)
    document.addEventListener('visibilitychange',pause)
    const stop=connectTransitionParticipant(()=>running.current||composing.current)
    return()=>{
      current=false
      live.current=false
      pause()
      stop()
      window.removeEventListener('blur',pause)
      document.removeEventListener('visibilitychange',pause)
      if(running.current)void actions.cancel().catch(()=>{})
      onDirty?.(false)
    }
  },[])
  useEffect(()=>{onDirty?.(Boolean(draft&&keepDraft(draft))||busy)},[draft,busy,onDirty])

  async function requestClose(){
    if(composing.current)return
    if(running.current){setError('请先取消或等待视频操作完成。');return}
    samplePosition()
    video.current?.pause()
    lock(true)
    try{
      await flushWorkspaceDrafts()
      if(!live.current)return
      suspendRecoveredWorkspaceDraft(draftScope)
      running.current=false
      close()
    }catch(cause){if(live.current)setError('草稿暂存失败，输入保留。'+describe(cause))}
    finally{if(live.current)lock(false)}
  }
  async function send(current:WorkMediaSnapshot,command:WorkMediaWrite['command']){
    const result=await actions.write({...scope,sessionToken:current.sessionToken,expectedRevision:current.revision,command})
    if(!result.success)throw Error(result.error)
    if(!live.current||result.value.assetId!==current.assetId||result.value.sourceGeneration!==current.sourceGeneration)
      throw Error('视频来源已变化，操作结果待核对。')
    setSnapshot(result.value)
    return result.value
  }
  async function operate(kind:Operation,frameId?:string){
    if(!snapshot||!active.current||running.current||composing.current||blocked)return
    if(kind==='capture'&&playback!=='ready')return
    samplePosition()
    lock(true)
    setError('')
    setStatus('')
    video.current?.pause()
    let saving:VideoSettings|undefined
    let current=snapshot
    try{
      const {value}=active.current
      if(!sameSettings(value,active.current.base.value)||kind==='save'){
        saving={...value,sourceUrl:validateWorkSourceUrl(value.sourceUrl)}
        const {positionTicks,sourceUrl,selectedFrameId,frames}=saving
        current=await send(current,{kind:'save',sourceUrl,positionTicks,selectedFrameId,frames})
        install(savedVideo(scope,current,active.current.base))
        saving=undefined
      }
      if(kind==='capture'){
        const held=active.current
        const requestedTicks=held.value.positionTicks
        const retry=held.base.retry
        const pending=retry&&retry.requestedTicks===requestedTicks&&retry.revision===current.revision&&retry.sourceGeneration===current.sourceGeneration
          ?retry:{requestId:'frame-request:'+crypto.randomUUID(),requestedTicks,revision:current.revision,sourceGeneration:current.sourceGeneration}
        install({...held,base:{...held.base,pending,retry:undefined}})
        await flushWorkspaceDrafts()
        if(!live.current)return
        receive(await send(current,{kind:'capture',requestId:pending.requestId,requestedTicks}))
      }else if(kind==='remove'&&frameId){
        const saved=await send(current,{kind:'remove',frameId})
        const next=savedVideo(scope,saved,active.current.base)
        if(frameId===current.selectedFrameId)next.base.missingSelection=true
        install(next)
        setStatus('已移除参考帧，原视频和已交付副本保留。')
      }else setStatus('已保存来源、帧顺序、备注和播放位置。')
    }catch(cause){
      if(!live.current)return
      setError(describe(cause))
      try{
        const fresh=await read()
        if(!live.current)return
        if(saving&&fresh.revision>current.revision&&fresh.sourceGeneration===current.sourceGeneration&&
          sameSettings(saving,fromMedia(scope,fresh))){
          setSnapshot(fresh)
          install(savedVideo(scope,fresh,active.current.base))
          setError('')
          setStatus('已核对当前内容，修改已保存。后续操作未执行。')
        }else receive(fresh,describe(cause))
      }catch{
        if(live.current)setError('暂时无法核对操作结果，已保留本机输入，请恢复连接后重新读取。')
      }
    }finally{if(live.current)lock(false)}
  }
  async function cancel(){
    try{
      const reply=await actions.cancel()
      if(live.current)setStatus(reply.success?reply.value.message:reply.error)
    }catch{if(live.current)setError('取消结果未确认，正在等待视频操作结束。')}
  }
  return {video,composing,draft,snapshot,error,setError,sourceError,status,busy,dirty,conflict,wrongSource,waiting,
    blocked,resolving,playback,setPlayback,playbackActive,samplePosition,refresh,requestClose,operate,cancel,update,setSource,adopt,resolve,discardOrphan}
}
