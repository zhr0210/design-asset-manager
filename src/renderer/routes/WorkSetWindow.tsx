import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react'
import { connectTransitionParticipant } from '../workspace-transition-participant'
import { holdWorkspaceDraft, removeWorkspaceDraft } from '../workspace-drafts'
import type {WorkWindowApi,WorkWindowSnapshot,WorkSetValue,WorkWindowAction} from '../../shared/contracts/work-set.contract'
import {WorkReferencePanel} from '../components/gallery/WorkReferencePanel'
import {WorkMediaPanel} from '../components/library/canvas/WorkMediaPanel'
import {WorkFileHandoffPanel} from '../components/library/canvas/WorkFileHandoffPanel'
import {WorkArchivePanel} from '../components/library/canvas/WorkArchivePanel'
import {useWorkHandoffs} from './use-work-handoffs'
import type {WorkMediaActions} from '../components/library/canvas/work-media-api'
import {FocusView} from '../components/gallery/FocusView'
import {WorkShelfFocus} from './WorkShelfFocus'
import {createNotebookSession} from '../components/library/canvas/notebook-session'
import '../components/gallery/tokens.css'
import '../components/gallery/work-window-legacy-tokens.css'
import '../components/gallery/gallery.css'
import '../components/library/canvas/library-canvas.css'
import './work-set-window.css'
const valueOf=(s:WorkWindowSnapshot):WorkSetValue=>({name:s.set.name,assetIds:s.set.assetIds,columns:s.set.columns})
const handoffNames:Record<string,string>={original:'原件副本',preview:'预览副本','compatible-png':'兼容 PNG 副本','reference-frame':'参考帧副本','processed-image':'图像处理副本',zip:'ZIP 归档'}
export default function WorkSetWindow(){
 const nativeBackdrop=/Mac/.test(navigator.platform)
 const [systemDark,setSystemDark]=useState(()=>matchMedia('(prefers-color-scheme: dark)').matches)
 const [status,setStatus]=useState('')
 const statusTimer=useRef<ReturnType<typeof setTimeout>|null>(null)
 useEffect(()=>{const media=matchMedia('(prefers-color-scheme: dark)'),changed=()=>setSystemDark(media.matches);media.addEventListener('change',changed);return()=>{media.removeEventListener('change',changed);if(statusTimer.current)clearTimeout(statusTimer.current)}},[])
 const feedback=(text:string)=>{setStatus(text);if(statusTimer.current)clearTimeout(statusTimer.current);statusTimer.current=setTimeout(()=>setStatus(''),2500)}
 const api=(window as unknown as {workWindowAPI?:WorkWindowApi}).workWindowAPI
 const [snapshot,setSnapshot]=useState<WorkWindowSnapshot|null>(null),[draft,setDraft]=useState<WorkSetValue|null>(null),[error,setError]=useState(''),[saving,setSaving]=useState(false),[focus,setFocus]=useState<string|null>(null)
 const savingRef=useRef(false),stateRef=useRef<WorkWindowSnapshot|null>(null),draftRef=useRef<WorkSetValue|null>(null),baseRef=useRef(0),serial=useRef(0),alive=useRef(true)
 const pictureDragged=useRef(false),selectionAnchor=useRef<string|null>(null)
 const [selection,setSelection]=useState<Map<string,{stamp:string;title:string}>>(()=>new Map()),[archiveBusy,setArchiveBusy]=useState(false),[pasteBusy,setPasteBusy]=useState(false),[pasteEffect,setPasteEffect]=useState<{assetId:string;libraryIdentity:string}|null>(null)
 const pasteRequest=useRef<{token:string;id:string}|null>(null),pasteRunning=useRef(false)
 const handoffs=useWorkHandoffs(api,snapshot,draft?.assetIds||[])
 const [mediaAsset,setMediaAsset]=useState<string|null>(null),[handoffAsset,setHandoffAsset]=useState<string|null>(null)
 const handoffKindChanged=useCallback(()=>{if(handoffAsset)handoffs.invalidate(handoffAsset)},[handoffAsset,handoffs.invalidate])
 const mediaActions=useMemo<WorkMediaActions|undefined>(()=>snapshot&&api?{
   acknowledgeUnknown:handoffs.acknowledgeUnknown,
   list:request=>api.listFiles({token:snapshot.token,request}),
   reviewImage:request=>api.reviewImage({token:snapshot.token,request}),
   read:request=>api.mediaRead({token:snapshot.token,request}),write:request=>api.mediaWrite({token:snapshot.token,request}),cancel:()=>api.mediaCancel({token:snapshot.token}),handoff:handoffs.handoff,open:id=>api.openFile({token:snapshot.token,id}),drag:id=>api.dragFile({token:snapshot.token,id})
 }:undefined,[snapshot?.token,api,handoffs.handoff,handoffs.acknowledgeUnknown])
 useEffect(()=>{if(!snapshot||!draft)return;const scope={...snapshot.scope,kind:'work-set' as const,entityId:snapshot.set.id};if(JSON.stringify(draft)!==JSON.stringify(valueOf(snapshot)))holdWorkspaceDraft(scope,draft,{revision:baseRef.current,value:valueOf(snapshot)});else removeWorkspaceDraft(scope)},[snapshot?.token,snapshot?.set.revision,draft])
 useEffect(()=>{alive.current=true;document.documentElement.classList.add('native-work-window');if(!api){setError('请从工作模式打开此窗口。');return}let received=0;const accept=(next:WorkWindowSnapshot|null)=>{if(!alive.current)return;if(!next){setSnapshot(null);setDraft(null);stateRef.current=null;return}const previous=stateRef.current,dirty=draftRef.current&&previous&&JSON.stringify(draftRef.current)!==JSON.stringify(valueOf(previous));if(!previous||previous.token!==next.token||!dirty){const d=next.draft||valueOf(next);draftRef.current=d;baseRef.current=next.draftRevision||next.set.revision;setDraft(d);}else if(next.set.revision!==baseRef.current&&!savingRef.current)setError('工作集已在其他位置更新。当前草稿保留，请核对后再保存或重新读取。');stateRef.current=next;setSnapshot(next)}
 const stop=api.onState(next=>{received++;accept(next)});const version=received;void api.inspect().then(r=>{if(version===received){if(r.success)accept(r.value);else setError(r.error)}}).catch(()=>setError('无法读取工作窗口。'))
 return()=>{alive.current=false;stop();document.documentElement.classList.remove('native-work-window')}
 },[api])
 const act=async(command:Omit<WorkWindowAction,'token'>)=>{const current=stateRef.current;if(!current||!api)return null;const token=current.token;try{const r=await api.act({token,...command} as WorkWindowAction);if(!alive.current||stateRef.current?.token!==token)return null;if(!r.success){setError(r.error);return null}return r.value}catch{if(alive.current)setError('操作失败，请重试。');return null}}
 const update=(next:WorkSetValue)=>{draftRef.current=next;serial.current++;setDraft(next);setError('');setStatus('');if(statusTimer.current)clearTimeout(statusTimer.current);void act({kind:'draft',expectedRevision:baseRef.current,value:next} as Omit<WorkWindowAction,'token'>)}
 const save=async()=>{if(!draftRef.current||!stateRef.current||savingRef.current)return;const submitted=structuredClone(draftRef.current),version=serial.current;savingRef.current=true;setSaving(true);const result=await act({kind:'save',expectedRevision:baseRef.current,value:submitted} as Omit<WorkWindowAction,'token'>);if(result&&alive.current){baseRef.current=result.set.revision;stateRef.current=result;setSnapshot(result);if(serial.current===version){draftRef.current=valueOf(result);setDraft(valueOf(result));setError('');feedback('已保存')}else {void act({kind:'draft',expectedRevision:result.set.revision,value:draftRef.current!} as Omit<WorkWindowAction,'token'>);setError('已保存此次内容，新编辑尚未保存。')}}savingRef.current=false;if(alive.current)setSaving(false)}
 const notebook=useMemo(()=>{const token=snapshot?.token,scope=snapshot?.scope;if(!token||!scope||!api)return null;const session=createNotebookSession(scope,()=>({notebookRead:r=>api.notebookRead({token,assetId:r.assetId}),notebookSave:r=>api.notebookSave({token,request:r})}));const dirty=()=>{void api.act({token,kind:'notes-dirty',dirty:session.hasUnsaved()})};return{...session,hold:(books:Parameters<typeof session.hold>[0])=>{session.hold(books);dirty()},setTransient:(pending:boolean)=>{session.setTransient?.(pending);dirty()},save:async(...args:Parameters<typeof session.save>)=>{try{await session.save(...args)}finally{dirty()}}}},[snapshot?.token,api])
 useEffect(()=>()=>notebook?.dispose(),[notebook])
 useEffect(()=>snapshot?.focusOnly?undefined:connectTransitionParticipant(()=>notebook?.hasTransient()===true||archiveBusy||pasteBusy||handoffs.busy||handoffs.isPreparing),[snapshot?.focusOnly,notebook,archiveBusy,pasteBusy,handoffs.busy,handoffs.isPreparing])
 useEffect(()=>{const protect=(e:BeforeUnloadEvent)=>{const s=stateRef.current;if(s&&draftRef.current&&JSON.stringify(draftRef.current)!==JSON.stringify(valueOf(s))||notebook?.hasUnsaved()||pasteBusy||archiveBusy||handoffs.busy||handoffs.isPreparing){e.preventDefault();e.returnValue=''}};window.addEventListener('beforeunload',protect);return()=>window.removeEventListener('beforeunload',protect)},[notebook,pasteBusy,archiveBusy,handoffs.busy,handoffs.isPreparing])
 useEffect(()=>{setSelection(new Map());selectionAnchor.current=null;pasteRequest.current=null;setPasteEffect(null)},[snapshot?.token])
 const pasteImage=async()=>{
  const current=stateRef.current;if(!api||!current||pasteRunning.current||savingRef.current||archiveBusy||handoffs.busy||handoffs.isPreparing)return
  if(draftRef.current&&JSON.stringify(draftRef.current)!==JSON.stringify(valueOf(current))){setError('请先保存工作集，再粘贴图片；当前草稿保留。');return}
  const token=current.token,editVersion=serial.current,beforeIds=new Set(current.set.assetIds);if(pasteRequest.current?.token!==token)pasteRequest.current={token,id:crypto.randomUUID()}
  pasteRunning.current=true;setPasteBusy(true);setError('');setPasteEffect(null)
  try{
   const reply=await api.act({token,kind:'paste-image',requestId:pasteRequest.current.id,expectedRevision:current.set.revision})
   if(!alive.current||stateRef.current?.token!==token)return
   if(!reply.success){setError(reply.error);if(reply.effect?.kind==='clipboard-image')setPasteEffect({assetId:reply.effect.assetId,libraryIdentity:reply.effect.libraryIdentity});return}
   if(stateRef.current.set.revision>reply.value.set.revision){pasteRequest.current=null;setError('图片已入库，工作集又有新更新；当前内容保留，请核对最新工作集。');return}
   stateRef.current=reply.value;baseRef.current=reply.value.set.revision;setSnapshot(reply.value);pasteRequest.current=null
   if(serial.current===editVersion){draftRef.current=valueOf(reply.value);setDraft(valueOf(reply.value));feedback('剪贴板图片已复制到资料库并加入工作集')}
   else{const held=draftRef.current!,added=reply.value.set.assetIds.filter(id=>!beforeIds.has(id)),merged={...held,assetIds:[...new Set([...held.assetIds,...added])]};draftRef.current=merged;setDraft(merged);void act({kind:'draft',expectedRevision:reply.value.set.revision,value:merged} as Omit<WorkWindowAction,'token'>);setError('图片已入库并加入工作集；粘贴期间的新编辑保留，尚未保存。')}
  }catch{if(alive.current&&stateRef.current?.token===token)setError('粘贴结果未确认，原请求已保留。请先核对资料库，再用同一请求恢复；不会自动重发。')}
  finally{pasteRunning.current=false;if(alive.current)setPasteBusy(false)}
 }
 if(snapshot?.focusOnly&&api)return <WorkShelfFocus key={snapshot.token} snapshot={snapshot} api={api}/>
 if(!snapshot||!draft)return <main className="native-work-empty">{error||'正在读取工作集…'}</main>
 const available=new Map(snapshot.assets.map(a=>[a.id,a])),src=(id:string)=>`dam-preview://preview/${[snapshot.scope.libraryIdentity,snapshot.scope.generation,id].map(encodeURIComponent).join('/')}`
 const items=draft.assetIds.map(id=>({id,title:available.get(id)?.title||'暂不可用的参考',src:src(id),unavailable:!available.has(id)||snapshot.set.unavailableIds?.includes(id)||!snapshot.set.assetIds.includes(id)})),focused=focus?available.get(focus):undefined,focusItems=items.filter(i=>!i.unavailable).map(i=>({...i,src:i.src,kind:'image' as const,pixelLabel:'预览像素 1:1'}))
 const usable=items.filter(item=>!item.unavailable).map(item=>item.id)
 const stamp=(id:string)=>JSON.stringify([available.get(id)?.revision,available.get(id)?.thumbnailRef])
 const entry=(id:string)=>({stamp:stamp(id),title:available.get(id)?.title||'未命名参考'})
 const selected=new Set(usable.filter(id=>selection.has(id)))
 const stale=[...selection].filter(([id,value])=>!selected.has(id)||stamp(id)!==value.stamp)
 const incomplete=usable.length!==items.length
 const selectionBlocked=stale.length>0
 const allBlocked=incomplete||selectionBlocked
 const archiveIds=selection.size?(selectionBlocked?[]:[...selected]):(incomplete?[]:usable)
 const select=(id:string,checked:boolean)=>{
  if(!usable.includes(id))return
  if(checked&&selection.size>=64&&!selection.has(id)){setError('每批最多选择64份参考。');return}
  const next=new Map(selection)
  if(checked)next.set(id,entry(id))
  else next.delete(id)
  setSelection(next)
  selectionAnchor.current=id
 }
 const inspectPicture=(id:string,event?:React.MouseEvent<HTMLButtonElement>)=>{
  if(pictureDragged.current){pictureDragged.current=false;return}
  if(event&&(event.metaKey||event.ctrlKey)){select(id,!selected.has(id));return}
  if(event?.shiftKey){
   const from=usable.indexOf(selectionAnchor.current||id),to=usable.indexOf(id)
   if(from<0||to<0){setError('原选择起点已变化，请重新选择参考。');return}
   const next=new Map(selection)
   for(const target of usable.slice(Math.min(from,to),Math.max(from,to)+1)){
    if(!next.has(target))next.set(target,entry(target))
   }
   if(next.size>64){setError('选区超过64份，已保留原选择。请分批选择。');return}
   setSelection(next);selectionAnchor.current=id;return
  }
  selectionAnchor.current=id;if(available.get(id)?.fileType==='mp4')setMediaAsset(id);else setFocus(id)
 }
 const dragIds=(event:React.DragEvent,ids:string[])=>{
  event.preventDefault();event.stopPropagation();pictureDragged.current=true
  if(selectionBlocked){setError('所选参考已变化，已暂停拖出。请先核对选择。');return}
  const current=stateRef.current,receipts=ids.map(id=>handoffs.get(id)?.receipt)
  if(!api||!current||!ids.length||ids.length>64||ids.some(id=>!usable.includes(id))||receipts.some(receipt=>!receipt)){setError('请先为这张图片准备交付副本；多选时需全部准备完成。');if(ids.length===1)setHandoffAsset(ids[0]);return}
  setError('');const request=ids.length===1?api.dragFile({token:current.token,id:receipts[0]!.id}):api.dragFiles({token:current.token,ids:receipts.map(receipt=>receipt!.id)})
  void request.then(result=>{if(!alive.current||stateRef.current?.token!==current.token)return;if(!result.success)setError(result.error);else feedback(result.value?.message||'原生交接结果尚未确认，请在接收应用核对。')}).catch(()=>{if(alive.current)setError('原生拖出未开始，请核对交付副本后重试。')})
 }
 const dragPicture=(event:React.DragEvent,id:string)=>dragIds(event,selected.has(id)&&selected.size>1?[...selected]:[id])
 const ready=(ids:string[])=>ids.length>0&&ids.length<=64&&ids.every(id=>handoffs.get(id)?.phase==='ready'&&handoffs.get(id)?.receipt)
 const move=(id:string,delta:number)=>{const ids=[...draft.assetIds],at=ids.indexOf(id),to=at+delta;if(to<0||to>=ids.length)return;[ids[at],ids[to]]=[ids[to],ids[at]];update({...draft,assetIds:ids})}
 const dockingBlocked=saving||Boolean(focus||mediaAsset)||handoffs.busy||handoffs.isPreparing||archiveBusy||pasteBusy
 if(snapshot.geometry.dock)return <main className={`gallery-design native-work-surface ${systemDark?'dark':''}`} data-native-backdrop={nativeBackdrop} aria-label={`已停靠 ${draft.name}`}>
  <section className="work-dock-tab"><div className="work-dock-grip" aria-hidden="true">•••</div><button className="work-dock-expand" aria-label={`展开工作窗口 ${draft.name}`} onClick={()=>{void act({kind:'undock'})}}><strong>{draft.name}</strong><small>{draft.assetIds.length}份参考{JSON.stringify(draft)!==JSON.stringify(valueOf(snapshot))?' · 未保存':''}</small><span>展开</span></button><button className="work-dock-hide" aria-label={`隐藏 ${draft.name}`} onClick={()=>{void act({kind:'hide'})}}>隐藏</button>{(error||snapshot.layoutError)&&<span role="alert" title={error||snapshot.layoutError}>操作未完成</span>}</section>
 </main>
 return <main className={`gallery-design minimal-prototype native-work-surface ${(nativeBackdrop?systemDark:snapshot.theme==='dark')?'dark':''}`} data-native-backdrop={nativeBackdrop} onKeyDown={e=>{if(e.nativeEvent.isComposing||e.keyCode===229)return;const editing=e.target instanceof HTMLElement&&Boolean(e.target.closest('input,textarea,select,[contenteditable=true]'));if(!e.defaultPrevented&&(e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='v'&&!editing&&!focus&&!mediaAsset){e.preventDefault();void pasteImage()}if(!e.defaultPrevented&&(e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='a'&&!editing&&!focus&&!mediaAsset){
   e.preventDefault()
   if(allBlocked||usable.length>64){setError('无法全选。请核对不可用的参考，每批选择至多64份。');return}
   setSelection(new Map(usable.map(id=>[id,entry(id)])))
  }if(!e.defaultPrevented&&(e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='s'){e.preventDefault();if(!focus)void save()}}} data-work-set-id={snapshot.set.id}>
 <WorkReferencePanel name={draft.name} items={items} pinned={snapshot.pinned} columns={draft.columns} fitColumns status={status} dirty={JSON.stringify(draft)!==JSON.stringify(valueOf(snapshot))} saving={saving} error={error||snapshot.layoutError} onPreview={id=>{if(available.get(id)?.fileType==='mp4')setMediaAsset(id);else setFocus(id)}} onInspect={inspectPicture} selectedIds={selected} onSelect={select} itemStatus={id=>{const state=handoffs.get(id);return <div className={`work-handoff-item-state ${state?.phase||''}`} role="status">{state?.phase==='preparing'?'准备中…':state?.phase==='ready'?(handoffNames[state.kind]||'交付副本')+'已准备 · 可拖出':state?.phase==='error'?state.error:'尚未准备拖出'}</div>}} onPicturePointerDown={()=>{pictureDragged.current=false}} onDragStart={dragPicture} dragHint="单击本窗预览 · ⌘ / Ctrl 多选 · 拖动已准备副本" onRemove={id=>{handoffs.invalidate(id);update({...draft,assetIds:draft.assetIds.filter(x=>x!==id)})}} onMove={move} onAdd={()=>{void act({kind:'add-from-library'})}} onColumns={columns=>update({...draft,columns})} onPin={()=>{void act({kind:'pin',pinned:!snapshot.pinned} as Omit<WorkWindowAction,'token'>)}} onHide={()=>{void act({kind:'hide'})}} onSave={()=>void save()} onRecover={()=>{void act({kind:'recover'})}} transferLabel="在资料库查看" onTransfer={id=>{void act({kind:'locate',assetId:id} as Omit<WorkWindowAction,'token'>)}} extra={<section aria-label="交付工作参考"><label>名称<input aria-label="工作集名称" maxLength={80} value={draft.name} onChange={event=>update({...draft,name:event.target.value})}/></label><div className="work-clipboard-entry"><button disabled={pasteBusy||saving||Boolean(focus||mediaAsset)||archiveBusy||handoffs.busy||handoffs.isPreparing||JSON.stringify(draft)!==JSON.stringify(valueOf(snapshot))||draft.assetIds.length>=200} onClick={()=>void pasteImage()}>{pasteBusy?'正在复制剪贴板图片…':'粘贴剪贴板图片'}</button><small>只接收 PNG 图片并复制入库；不读取剪贴板文字或文件地址。</small>{pasteEffect&&<button onClick={()=>{void act({kind:'locate',assetId:pasteEffect.assetId} as Omit<WorkWindowAction,'token'>)}}>查看已经入库的图片</button>}</div><div className="work-handoff-toolbar" aria-label="准备与拖出"><span>{selection.size}份已选择 · {usable.length}份可用</span>
  {selectionBlocked?<div role="alert">
    所选参考有变更。核对后移除失效项或重新选择，暂不准备或拖出本批。
    <ul>{stale.map(([id,prior])=><li key={id}>{prior.title} · {selected.has(id)?'版本已变化':'已移除或不可用'}
      <button onClick={()=>{const next=new Map(selection);next.delete(id);setSelection(next)}}>移出选择</button></li>)}</ul>
  </div>:incomplete&&<p role="alert">有参考不可用，全部交付已暂停。请明确选择本次要交付的参考。</p>}
  <button disabled={allBlocked||handoffs.busy||!usable.length||usable.length>64} onClick={()=>void handoffs.prepare(usable)}>准备全部拖出</button><button disabled={selectionBlocked||handoffs.busy||!selected.size} onClick={()=>void handoffs.prepare([...selected])}>准备所选拖出</button>{handoffs.busy&&<button onClick={handoffs.stop}>停止后续准备</button>}<button draggable={!allBlocked&&ready(usable)} disabled={allBlocked||!ready(usable)} onDragStart={e=>dragIds(e,usable)} title="按住并拖到接收应用">拖出全部副本</button><button draggable={!selectionBlocked&&ready([...selected])} disabled={selectionBlocked||!ready([...selected])} onDragStart={e=>dragIds(e,[...selected])} title="按住并拖到接收应用">拖出所选副本</button>{selection.size>0&&<button onClick={()=>{setSelection(new Map());selectionAnchor.current=null}}>清除选择</button>}<p role="status">{handoffs.message||'显式准备独立副本后拖出；原件保持。每批最多64份。'}</p></div>{draft.assetIds.map(id=><button key={id} disabled={!usable.includes(id)} onClick={()=>setHandoffAsset(handoffAsset===id?null:id)}>交付 {available.get(id)?.title||'不可用参考'}</button>)}{handoffAsset&&mediaActions&&usable.includes(handoffAsset)&&<WorkFileHandoffPanel key={snapshot.token+':'+handoffAsset} sourceRevision={available.get(handoffAsset)?.revision} previewRef={available.get(handoffAsset)?.thumbnailRef} scope={{...snapshot.scope,setId:snapshot.set.id,assetId:handoffAsset}} video={available.get(handoffAsset)?.fileType==='mp4'} actions={mediaActions} onKindChange={handoffKindChanged}/>}<WorkArchivePanel key={snapshot.token} api={api!} token={snapshot.token} scope={snapshot.scope} setId={snapshot.set.id} assetIds={archiveIds} expectedSources={archiveIds.map(assetId=>({assetId,revision:available.get(assetId)!.revision}))} names={archiveIds.map(id=>entry(id).title)} inputKey={usable.map(id=>[id,available.get(id)?.revision,available.get(id)?.thumbnailRef].join('|')).join(';')} onBusy={setArchiveBusy}/></section>} footerExtra={<><button disabled={dockingBlocked} title="停靠到当前屏幕左侧，保留草稿" onClick={()=>{void act({kind:'dock',edge:'left'} as Omit<WorkWindowAction,'token'>)}}>左侧停靠</button><button disabled={dockingBlocked} title="停靠到当前屏幕右侧，保留草稿" onClick={()=>{void act({kind:'dock',edge:'right'} as Omit<WorkWindowAction,'token'>)}}>右侧停靠</button><button disabled={saving||archiveBusy||pasteBusy||handoffs.busy||handoffs.isPreparing} title="关闭此窗口，保留工作集；未保存内容会先确认" aria-label={`关闭工作窗口 ${draft.name}`} onClick={()=>{const dirty=JSON.stringify(draft)!==JSON.stringify(valueOf(snapshot))||notebook?.hasUnsaved();if(dirty&&!window.confirm('关闭会放弃此窗口未保存的工作集和笔记草稿。继续吗？'))return;void act({kind:'close',discard:true} as Omit<WorkWindowAction,'token'>)}}>关闭窗口</button></>} onRefresh={()=>{if(window.confirm('重新读取会放弃当前工作集草稿，是否继续？')){void act({kind:'discard-draft'}).then(r=>{if(r){draftRef.current=valueOf(r);baseRef.current=r.set.revision;setDraft(valueOf(r));setError('')}})}}}/>
 {focused&&notebook&&<FocusView asset={{id:focused.id,title:focused.title,src:src(focused.id),kind:'image',pixelLabel:'预览像素 1:1'}} items={focusItems} change={setFocus} close={()=>setFocus(null)} notebook={notebook} video={null} details={<div className="inspector-scroll"><h3>{focused.title}</h3><section className="detail-section"><p>{focused.aiCaption||'尚无画面描述'}</p><div className="tags">{focused.tags.map(t=><span key={t}>{t}</span>)}</div></section><button onClick={()=>{void act({kind:'locate',assetId:focused.id} as Omit<WorkWindowAction,'token'>)}}>在资料库检查与分析</button></div>}/>}
 {mediaAsset&&mediaActions&&draft.assetIds.includes(mediaAsset)&&<WorkMediaPanel key={mediaAsset} sourceRevision={available.get(mediaAsset)?.revision} scope={{...snapshot.scope,setId:snapshot.set.id,assetId:mediaAsset}} title={available.get(mediaAsset)?.title||'视频参考'} actions={mediaActions} close={()=>setMediaAsset(null)} onDirty={dirty=>{void act({kind:'notes-dirty',dirty:dirty||Boolean(notebook?.hasUnsaved())} as Omit<WorkWindowAction,'token'>)}}/>}
 </main>
}
