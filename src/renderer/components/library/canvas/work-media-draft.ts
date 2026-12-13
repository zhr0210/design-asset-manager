import type {WorkMediaScope, WorkMediaSnapshot} from '../../../../shared/contracts/work-media.contract'

type Note = {id:string; note:string}
export interface VideoSettings {
  setId:string
  assetId:string
  positionTicks:number
  selectedFrameId:string|null
  sourceUrl:string
  frames:Note[]
}
export type CaptureIntent = {requestId:string;requestedTicks:number;revision:number;sourceGeneration:string}
export type MediaDifference =
  | {kind:'note';id:string;local:string;remote:string}
  | {kind:'sourceUrl';local:string;remote:string}
  | {kind:'positionTicks';local:number;remote:number}
  | {kind:'selectedFrameId';local:string|null;remote:string|null}
  | {kind:'order';local:string[];remote:string[]}
export interface VideoBase {
  value:VideoSettings
  revision:number
  sourceGeneration?:string
  pending?:CaptureIntent
  retry?:CaptureIntent
  orphaned?:Note[]
  differences?:MediaDifference[]
  missingSelection?:boolean
}
export type VideoDraft = {value:VideoSettings;base:VideoBase}
export const fromMedia = (scope:WorkMediaScope,saved:WorkMediaSnapshot):VideoSettings=>({
  setId:scope.setId,assetId:scope.assetId,sourceUrl:saved.sourceUrl,positionTicks:saved.positionTicks,
  selectedFrameId:saved.selectedFrameId,frames:saved.frames.map(({id,note})=>({id,note}))
})
export function savedVideo(scope:WorkMediaScope,saved:WorkMediaSnapshot,prior?:VideoBase):VideoDraft {
  const value=fromMedia(scope,saved)
  const base:VideoBase={value,revision:saved.revision,sourceGeneration:saved.sourceGeneration,
    orphaned:prior?.orphaned,missingSelection:prior?.missingSelection&&!value.selectedFrameId}
  return {value,base}
}
export const sameSettings=(a:VideoSettings,b:VideoSettings)=>
  a.assetId===b.assetId&&a.setId===b.setId&&a.positionTicks===b.positionTicks&&a.sourceUrl===b.sourceUrl&&
  a.selectedFrameId===b.selectedFrameId&&a.frames.length===b.frames.length&&
  a.frames.every((f,i)=>f.id===b.frames[i].id&&f.note===b.frames[i].note)
export const keepDraft=({value,base}:VideoDraft)=>Boolean(base.pending||base.retry||base.differences?.length||
  base.orphaned?.length||base.missingSelection||!sameSettings(value,base.value))

function ordered(frames:Note[],ids:string[]) {
  const byId=new Map(frames.map(frame=>[frame.id,frame]))
  const slots=new Set(ids)
  let i=0
  return frames.map(item=>slots.has(item.id)?byId.get(ids[i++])!:item)
}

export function adoptVideo(scope:WorkMediaScope,draft:VideoDraft,saved:WorkMediaSnapshot):VideoDraft{
  const local=draft.value,old=draft.base.value
  const {base}=savedVideo(scope,saved,draft.base)
  const remote=base.value
  const value={...remote}
  const differences:MediaDifference[]=[]
  const previous=new Map(old.frames.map(f=>[f.id,f.note]))
  const localNotes=new Map(local.frames.map(f=>[f.id,f.note]))
  const active=new Set(remote.frames.map(f=>f.id))
  value.frames=remote.frames.map(frame=>{
    const {id,note}=frame
    const edited=localNotes.get(id)
    if(edited===undefined||edited===previous.get(id)||edited===note)return frame
    if(note===previous.get(id))return {id,note:edited}
    differences.push({kind:'note',id,local:edited,remote:note})
    return frame
  })
  const lost=local.frames.filter(f=>!active.has(f.id)&&previous.get(f.id)!==f.note)
  if(lost.length)base.orphaned=[...(base.orphaned??[]),...lost]

  const common=(items:Note[])=>items.map(f=>f.id).filter(id=>active.has(id)&&localNotes.has(id)&&previous.has(id))
  const first=common(old.frames),mine=common(local.frames),theirs=common(remote.frames)
  const different=(a:string[],b:string[])=>a.some((id,index)=>id!==b[index])
  if(different(mine,first)&&different(mine,theirs)){
    if(different(theirs,first))differences.push({kind:'order',local:mine,remote:theirs})
    else value.frames=ordered(value.frames,mine)
  }
  if(local.sourceUrl!==old.sourceUrl&&local.sourceUrl!==remote.sourceUrl){
    if(remote.sourceUrl===old.sourceUrl)value.sourceUrl=local.sourceUrl
    else differences.push({kind:'sourceUrl',local:local.sourceUrl,remote:remote.sourceUrl})
  }
  if(local.positionTicks!==old.positionTicks&&local.positionTicks!==remote.positionTicks){
    if(remote.positionTicks===old.positionTicks)value.positionTicks=local.positionTicks
    else differences.push({kind:'positionTicks',local:local.positionTicks,remote:remote.positionTicks})
  }
  if(local.selectedFrameId&&!active.has(local.selectedFrameId)){
    value.selectedFrameId=null
    base.missingSelection=true
  }else if(local.selectedFrameId!==old.selectedFrameId&&local.selectedFrameId!==remote.selectedFrameId){
    if(remote.selectedFrameId===old.selectedFrameId)value.selectedFrameId=local.selectedFrameId
    else differences.push({kind:'selectedFrameId',local:local.selectedFrameId,remote:remote.selectedFrameId})
  }
  base.differences=differences
  return {base,value}
}

export function resolveDifference(draft:VideoDraft,change:MediaDifference,local:boolean):VideoDraft {
  const value={...draft.value}
  if(local){
    switch(change.kind){
      case 'order':value.frames=ordered(value.frames,change.local);break
      case 'note':value.frames=value.frames.map(f=>f.id===change.id?{...f,note:change.local}:f);break
      case 'sourceUrl':value.sourceUrl=change.local;break
      case 'selectedFrameId':value.selectedFrameId=change.local;break
      case 'positionTicks':value.positionTicks=change.local;break
    }
  }
  const base={...draft.base,differences:draft.base.differences?.filter(item=>item!==change)}
  return {value,base}
}
