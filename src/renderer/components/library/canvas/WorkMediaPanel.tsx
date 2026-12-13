import React,{useEffect,useRef} from 'react'
import type {WorkMediaScope,WorkMediaSnapshot} from '../../../../shared/contracts/work-media.contract'
import {workspaceWorkMediaActions,workMediaUrl,type WorkMediaActions} from './work-media-api'
import type {MediaDifference,VideoSettings,VideoBase} from './work-media-draft'
import {useWorkMediaDraft} from './useWorkMediaDraft'
import {WorkFileHandoffPanel} from './WorkFileHandoffPanel'
import './work-media.css'

interface Props {
  scope:WorkMediaScope
  sourceRevision?:string
  title:string
  close:()=>void
  actions?:WorkMediaActions
  onDirty?:(dirty:boolean)=>void
}
export function WorkMediaPanel(props:Props){
  const {libraryIdentity,generation,setId,assetId}=props.scope
  return <VideoDialog key={JSON.stringify([libraryIdentity,generation,setId,assetId])} {...props}/>
}
const seconds=(ticks:number)=>(ticks/1e7).toFixed(7)+' 秒'
const labels={note:'备注',sourceUrl:'来源网址',order:'帧顺序',selectedFrameId:'选中参考帧',positionTicks:'播放位置'}
function describe(change:MediaDifference,side:'local'|'remote',snapshot:WorkMediaSnapshot){
  const frameName=(id:string)=>'参考帧 '+(1+snapshot.frames.findIndex(f=>f.id===id))
  switch(change.kind){
    case 'order':return change[side].map(frameName).join('、')
    case 'positionTicks':return seconds(change[side])
    case 'selectedFrameId':return change[side]?frameName(change[side]):'未选'
    default:return change[side]||'空白'
  }
}
function SettingsReview({value}:{value:Pick<VideoSettings,'sourceUrl'|'positionTicks'|'frames'>}){
  return <>
    <p>{value.sourceUrl||'未记录来源'} · {value.frames.length} 帧 · {seconds(value.positionTicks)}</p>
    <ol>{value.frames.map((frame,i)=><li key={frame.id}>参考帧 {i+1} · {frame.note||'无备注'}</li>)}</ol>
  </>
}
function UnmergedNotes({base}:{base?:VideoBase}){
  return <>
    {base?.differences?.map((item,i)=><p key={i}>{labels[item.kind]} · 本机 {String(item.local??'未选')} · 上次核对 {String(item.remote??'未选')}</p>)}
    {base?.orphaned?.map((item,i)=><p key={i}>已移除帧备注 {i+1} · {item.note||'空白'}</p>)}
    {base?.pending&&<p>待核对捕获结果 · {seconds(base.pending.requestedTicks)}</p>}
  </>
}
function VideoDialog({scope,title,sourceRevision,actions=workspaceWorkMediaActions,close,onDirty}:Props){
  const dialog=useRef<HTMLDialogElement>(null)
  const media=useWorkMediaDraft(scope,actions,close,onDirty)
  const {draft,snapshot,video,composing,busy,blocked,waiting,resolving,error,wrongSource,conflict,operate,update}=media
  const value=draft?.value,base=draft?.base
  const selected=snapshot?.frames.find(frame=>frame.id===value?.selectedFrameId)
  const editingBlocked=waiting||resolving||busy
  useEffect(()=>{
    const el=dialog.current!
    const opener=document.activeElement
    el.showModal()
    return()=>{
      el.close()
      if(opener instanceof HTMLElement&&opener.isConnected)opener.focus({preventScroll:true})
    }
  },[])
  function move(index:number,delta:number){
    if(!value)return
    const frames=[...value.frames],to=index+delta
    if(to<0||to>=frames.length)return
    ;[frames[index],frames[to]]=[frames[to],frames[index]]
    update({frames})
  }
  return <dialog ref={dialog} className="work-media-dialog glass" aria-label={'视频参考 '+title}
    onCancel={e=>{e.preventDefault();void media.requestClose()}}
    onCompositionStart={()=>{composing.current=true}} onCompositionEnd={()=>{composing.current=false}}
    onKeyDown={e=>{
      e.stopPropagation()
      if(e.nativeEvent.isComposing||composing.current||e.keyCode===229)return
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){
        e.preventDefault()
        if(!e.repeat)void operate('save')
      }
    }}>
    <header><h2>{title}</h2><button onClick={()=>void media.requestClose()}>返回工作集</button></header>
    {(!snapshot||wrongSource)&&<>
      {value&&<section aria-label="本机草稿"><h3>本机草稿 · 仅供核对</h3><SettingsReview value={value}/><UnmergedNotes base={base}/></section>}
      {!error&&!wrongSource&&<p role="status">正在读取视频参考…</p>}
      {(error||wrongSource)&&<button disabled={busy} onClick={()=>void media.refresh()}>重新读取视频参考</button>}
    </>}
    {snapshot&&value&&base&&!wrongSource&&<>
      <video ref={video} aria-label="播放库内原视频" src={workMediaUrl(scope)} controls muted preload="metadata"
        onError={()=>media.setPlayback('failed')}
        onPlay={()=>{media.playbackActive.current=true}} onPause={media.samplePosition}
        onLoadedMetadata={e=>{
          const player=e.currentTarget
          if(!Number.isFinite(player.duration)||player.duration<=0){media.setPlayback('failed');return}
          media.setPlayback('ready')
          media.playbackActive.current=false
          player.currentTime=Math.min(value.positionTicks/1e7,Math.max(0,player.duration-0.001))
          player.pause()
        }}
        onSeeked={e=>{
          if(Math.abs(e.currentTarget.currentTime-value.positionTicks/1e7)>0.001)media.playbackActive.current=true
          media.samplePosition()
        }}
        onTimeUpdate={media.samplePosition}/>
      {media.playback==='failed'&&<p role="alert">原视频暂时无法播放。可继续核对已有参考帧与备注。
        <button onClick={()=>{media.setPlayback('loading');video.current?.load()}}>重试播放</button>
      </p>}
      {waiting&&<div role="alert">
        参考帧的捕获结果未确认。核对前暂停写入，已有内容保留。
        <button disabled={busy} onClick={()=>void media.refresh()}>核对捕获结果</button>
      </div>}
      {conflict&&!waiting&&<div role="alert">
        <p>另一端更新了视频参考。本机修改已保留。</p>
        <details><summary>核对当前保存内容</summary><SettingsReview value={snapshot}/></details>
        <button disabled={busy||resolving} onClick={media.adopt}>核对后采用当前版本为基准</button>
      </div>}
      {base.differences?.map(change=>{
        const subject=change.kind==='note'?'参考帧 '+(1+value.frames.findIndex(f=>f.id===change.id))+' 备注':labels[change.kind]
        return <section role="alert" className="work-media-review" key={subject}>
          <h3>{subject}有两份修改</h3>
          <p>本机 · {describe(change,'local',snapshot)}</p>
          <p>已保存 · {describe(change,'remote',snapshot)}</p>
          <div className="ui-actions">
            <button disabled={busy} onClick={()=>media.resolve(change,false)}>保留已保存的{subject}</button>
            <button disabled={busy} onClick={()=>media.resolve(change,true)}>采用本机{subject}</button>
          </div>
        </section>
      })}
      {base.orphaned?.map((item,i)=><section key={item.id+i} className="work-media-review">
        <h3>已移除参考帧的本机备注</h3>
        <p>这份草稿仅保留在本机，可复制文字。不会写到其他帧。</p>
        <textarea readOnly aria-label={'已移除帧备注 '+(i+1)} value={item.note}/>
        <button disabled={busy} onClick={()=>media.discardOrphan(i)}>放弃这条本机备注</button>
      </section>)}
      <fieldset disabled={busy}>
        <label>跳转时间（秒）<input aria-label="视频跳转时间（秒）" type="number" min="0" step="0.001"
          disabled={editingBlocked||media.playback!=='ready'} value={(value.positionTicks/1e7).toFixed(3)}
          onChange={e=>{
            const time=e.target.valueAsNumber,player=video.current
            if(player&&time>=0&&time<3600&&time<player.duration){
              player.currentTime=time
              update({positionTicks:Math.round(time*1e7)})
            }
          }}/></label>
        <label>公开来源网址<input aria-label="视频公开来源网址" type="url" disabled={editingBlocked}
          value={value.sourceUrl} maxLength={2048} onChange={e=>media.setSource(e.target.value)} placeholder="https://example.org/clip"/></label>
        <div className="ui-actions">
          {media.sourceError&&<button disabled={editingBlocked} onClick={()=>media.setSource(snapshot.sourceUrl)}>还原已保存网址</button>}
          <button disabled={blocked||snapshot.schemaVersion<15||media.playback!=='ready'} onClick={()=>void operate('capture')}>保存当前位置为参考帧</button>
          <button disabled={blocked||snapshot.schemaVersion<15} onClick={()=>void operate('save')}>保存视频参考设置</button>
        </div>
        <ol className="work-frame-list" aria-label="视频参考帧">{value.frames.map((item,index)=>{
          const frame=snapshot.frames.find(f=>f.id===item.id)
          return <li key={item.id}>
            {frame?<><button disabled={editingBlocked} aria-label={'选择参考帧 '+(index+1)} aria-pressed={value.selectedFrameId===item.id}
              onClick={()=>{
                video.current?.pause()
                if(video.current&&media.playback==='ready')video.current.currentTime=frame.actualTicks/1e7
                update({selectedFrameId:item.id,positionTicks:frame.actualTicks})
              }}>
              <img src={workMediaUrl(scope,item.id)} alt={'参考帧 '+(index+1)}/>
            </button>
            <small>实际 {seconds(frame.actualTicks)} · 请求 {seconds(frame.requestedTicks)}</small></>:<p>此帧已移除，待核对本机备注。</p>}
            <label>参考帧 {index+1} 备注<textarea aria-label={'参考帧 '+(index+1)+' 备注'} maxLength={4000} disabled={editingBlocked}
              value={item.note} onChange={e=>update({frames:value.frames.map(f=>f.id===item.id?{...f,note:e.target.value}:f)})}/></label>
            <div className="ui-actions">
              <button disabled={editingBlocked||index===0} onClick={()=>move(index,-1)}>前移参考帧 {index+1}</button>
              <button disabled={editingBlocked||index===value.frames.length-1} onClick={()=>move(index,1)}>后移参考帧 {index+1}</button>
              <button disabled={blocked} onClick={()=>void operate('remove',item.id)}>移除参考帧 {index+1}</button>
            </div>
          </li>
        })}</ol>
      </fieldset>
      {busy&&<button onClick={()=>void media.cancel()}>取消视频操作</button>}
      <WorkFileHandoffPanel scope={scope} sourceRevision={sourceRevision} frameId={selected?.id}
        frameUnavailable={Boolean(value.selectedFrameId&&!selected||base.missingSelection)} video actions={actions}/>
      <p role="status">{waiting?'捕获结果待核对':resolving||conflict?'本机修改待核对':media.dirty?'视频参考有未保存输入 · 离开后保留为本机草稿':'当前设置与已保存内容一致'}{media.status?' · '+media.status:''}</p>
    </>}
    {(error||media.sourceError)&&<p role="alert">{media.sourceError||error}</p>}
  </dialog>
}
