import React,{useEffect,useRef,useState}from'react'
import {workspaceMutationErrorMessage} from '../../../shared/client/workspace-connection-error'
import{X,ChevronLeft,ChevronRight}from'lucide-react'
import type{GalleryAsset}from'./types'
import{FocusCanvas,CanvasCommands}from'./FocusCanvas'
import type{Notebook}from'./focus-notes'
export interface NotebookAdapter{setTransient?:(pending:boolean)=>void;load:()=>Notebook;hold:(book:Notebook)=>void;save:(book:Notebook,assetId?:string,allowUpgrade?:boolean)=>void|Promise<void>;dirty:(assetId?:string)=>boolean;ensure?:(assetId:string)=>Promise<Notebook>;reconcile?:(assetId:string)=>Promise<Notebook>;needsReview?:(assetId:string)=>boolean;requiresUpgrade?:(assetId:string)=>boolean;saveLabel:string;saveUnavailable?:string}
export function FocusView({asset,items,change,close,details,video,overlay,notebook,media,blocked,autoSave=false,shelfPresentation=false}:{blocked?:string;shelfPresentation?:boolean;autoSave?:boolean;asset:GalleryAsset;items:GalleryAsset[];change:(id:string)=>void;close:()=>void;details:React.ReactNode;video:React.ReactNode;overlay?:React.ReactNode;notebook:NotebookAdapter;media?:(onLoad:(image:HTMLImageElement)=>void)=>React.ReactNode}){
 const composing=useRef(false)
 const dialog=useRef<HTMLDialogElement>(null),canvas=useRef<CanvasCommands>(null)
 const [retry,setRetry]=useState(0),[saving,setSaving]=useState(false),[confirmUpgrade,setConfirmUpgrade]=useState(false),[conflict,setConflict]=useState(false)
 const read=React.useMemo(()=>({id:asset.id,kind:asset.kind,notebook,retry}),[asset.id,asset.kind,notebook,retry])
 const [settled,setSettled]=useState<{read:typeof read;error:string}|null>(null)
 const loading=read.kind!=='video'&&Boolean(read.notebook.ensure)&&settled?.read!==read
 const loadError=settled?.read===read?settled.error:''
 const mounted=useRef(true),booksRef=useRef<Notebook>(notebook.load()),reconcilingRef=useRef(false)
 const [reconciling,setReconciling]=useState(false),[autoBlocked,setAutoBlocked]=useState(false)
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
 const [books,setBooks]=useState<Notebook>(notebook.load),[dirty,setDirty]=useState(()=>notebook.dirty(asset.id)),[status,setStatus]=useState(notebook.saveUnavailable?'会话笔记 · 关库或退出后清除':'')
 useEffect(()=>{
   const previous=document.activeElement,el=dialog.current!
   el.showModal()
   return()=>{el.close();if(previous instanceof HTMLElement&&previous.isConnected)previous.focus({preventScroll:true})}
 },[])
 useEffect(()=>{dialog.current?.querySelector(`[data-focus-id="${asset.id}"]`)?.scrollIntoView({block:'nearest',inline:'center'})},[asset.id])

 useEffect(()=>{
   const {id,kind,notebook}=read
   setConfirmUpgrade(false);setConflict(false);setDirty(notebook.dirty(id))
   if(kind==='video'||!notebook.ensure)return
   let cancelled=false
   notebook.ensure(id).then(next=>{
     if(cancelled)return
     booksRef.current=next;setBooks(next);setDirty(notebook.dirty(id))
     setSettled({read,error:''})
     if(notebook.needsReview?.(id)){setConflict(true);setAutoBlocked(true);setStatus('上次笔记保存未确认，请先核对。')}
   }).catch(()=>{
     if(!cancelled)setSettled({read,error:'笔记读取失败，未覆盖任何已有内容。'})
   })
   return()=>{cancelled=true}
 },[read])
 const navigate=async(id:string)=>{if((!blocked&&confirmUpgrade)||reconcilingRef.current)return;if(saving){setStatus('正在保存，请稍候。');return}if(canvas.current&&!canvas.current.canLeave()){setStatus('请先保存或取消当前标注，并结束绘制。');return}if(autoSave&&notebook.dirty(asset.id)){await save();if(notebook.dirty(asset.id))return}setStatus('');change(id)}
 const requestClose=()=>{if(reconcilingRef.current)return;if(!blocked&&confirmUpgrade){setConfirmUpgrade(false);return}if(saving){setStatus('正在保存，请稍候。');return}if(canvas.current&&!canvas.current.canLeave()){setStatus('请先保存或取消当前标注，并结束绘制。');return}if(autoSave&&notebook.dirty(asset.id)){void save().then(()=>{if(!notebook.dirty(asset.id))close()});return}close()}
 const index=items.findIndex(a=>a.id===asset.id),step=(n:number)=>{const target=items[index+n];if(target)navigate(target.id)}
 const update=(book:Notebook[string])=>{if(loading||loadError||reconcilingRef.current)return;const next={...booksRef.current,[asset.id]:book};booksRef.current=next;setBooks(next);notebook.hold(next);setDirty(true);setStatus('')}
 const save=async(allowUpgrade=false)=>{if(blocked)return;if(saving||loading||loadError||reconcilingRef.current)return;if(canvas.current&&!canvas.current.canLeave()){setStatus('请先保存或取消当前标注，并结束绘制。');return}if(notebook.requiresUpgrade?.(asset.id)&&!allowUpgrade){setConfirmUpgrade(true);return}setConfirmUpgrade(false);setConflict(false);setAutoBlocked(false);setSaving(true);try{await notebook.save(booksRef.current,asset.id,allowUpgrade);if(mounted.current){const remains=notebook.dirty(asset.id);setDirty(remains);setStatus(remains?'此次保存已完成；新改动尚未保存。':notebook.saveLabel)}}catch(error){if(mounted.current){setAutoBlocked(true);setConflict(Boolean(notebook.needsReview?.(asset.id))||(error as {code?:string})?.code==='notebook-conflict');setDirty(true);setStatus(workspaceMutationErrorMessage(error,error instanceof Error?error.message+' 当前草稿保留，可重试。':'保存失败，当前草稿保留，可重试。'))}}finally{if(mounted.current)setSaving(false)}}

 useEffect(()=>{if(!autoSave||!dirty||saving||loading||loadError||autoBlocked||confirmUpgrade||reconciling)return;const timer=setTimeout(()=>{void save()},300);return()=>clearTimeout(timer)},[autoSave,dirty,books,asset.id,saving,loading,loadError,autoBlocked,confirmUpgrade,reconciling])
 const reconcile=async()=>{
  if(blocked||saving||loading||loadError||reconcilingRef.current||!notebook.reconcile)return
  if(canvas.current&&!canvas.current.canLeave()){setStatus('请先保存或取消当前标注，并结束绘制，再载入最新笔记。');return}
  reconcilingRef.current=true;setReconciling(true);setStatus('正在载入最新笔记，请稍候。')
  try{
    const verifying=notebook.needsReview?.(asset.id),next=await notebook.reconcile(asset.id)
    if(next&&mounted.current){
      const remains=notebook.dirty(asset.id)
      booksRef.current=next;setBooks(next);setDirty(remains);setConflict(false);setAutoBlocked(remains)
      setStatus(!remains?'已核对，库中内容与当前笔记一致。':verifying?'已核对库中版本，仍有未保存改动。请检查草稿后保存。':'已载入最新版本，改动保留为冲突草稿页。请核对后保存。')
    }
  }catch{if(mounted.current)setStatus('暂不能合并，当前草稿保留。')}
  finally{reconcilingRef.current=false;if(mounted.current)setReconciling(false)}
 }
 const filmstrip=<nav className="focus-filmstrip" aria-label="专注图片画廊">{items.map(a=><button key={a.id} disabled={reconciling} data-focus-id={a.id} aria-label={`切换到 ${a.title}`} aria-current={a.id===asset.id?'true':undefined} className={a.id===asset.id?'active':''} onClick={()=>navigate(a.id)}><span className="focus-preview-thumbnail"><img src={a.src} alt=""/></span><span>{a.title.split(' · ')[0]}</span></button>)}</nav>
 return <dialog className="focus-mode focus-notebook-mode" ref={dialog} aria-label="专注模式" aria-modal="true" onCompositionStart={()=>{composing.current=true}} onCompositionEnd={()=>{composing.current=false}} onCancel={e=>{e.preventDefault();if(composing.current)return;if(!blocked&&confirmUpgrade){setConfirmUpgrade(false);return}if(!canvas.current?.dismissOverlay())requestClose()}} onKeyUp={e=>{if(e.code==='Space')canvas.current?.holdHand(false)}} onKeyDown={e=>{
  if(e.defaultPrevented||e.nativeEvent.isComposing||e.keyCode===229||composing.current||confirmUpgrade||reconcilingRef.current)return
  const t=e.target as HTMLElement
  if(t.closest('video')){e.stopPropagation();return}
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='s'&&asset.kind!=='video'){
    if(t.closest('input,textarea,select,[contenteditable=true]')&&!t.closest('.note-page-strip'))return
    e.preventDefault();e.stopPropagation();if(!e.repeat)void save();return
  }
  if(t.closest('input,textarea,select,[contenteditable=true]'))return
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){e.preventDefault();if(e.shiftKey)canvas.current?.redo();else canvas.current?.undo();return}
  if(['+','=','-','0','1'].includes(e.key)){e.preventDefault();if(e.key==='0')canvas.current?.fit();else if(e.key==='1')canvas.current?.actual();else canvas.current?.zoomBy(e.key==='-'?1/1.2:1.2);return}
  if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();canvas.current?.remove();return}
  if(shelfPresentation&&e.code==='Space'){e.preventDefault();e.stopPropagation();if(!e.repeat)requestClose();return}
  if(e.code==='Space'&&t.closest('.canvas-viewport')){e.preventDefault();canvas.current?.holdHand(true);return}
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();step(e.key==='ArrowLeft'?-1:1)}
 }}>
  <header className="focus-header">{shelfPresentation&&<button className="icon work-focus-close" aria-label="关闭专注模式" disabled={reconciling} onClick={requestClose}><X/></button>}{!shelfPresentation&&<><span>专注模式 <small>{index+1} / {items.length}</small></span><span className="focus-title">{asset.title}</span></>}{(status||notebook.saveUnavailable)&&<span className="note-save-status" title={status||notebook.saveUnavailable} role="status">{status||"会话笔记 · 关库或退出后清除"}</span>}{!blocked&&conflict&&notebook.reconcile&&<button disabled={saving||reconciling} onClick={()=>void reconcile()}>{notebook.needsReview?.(asset.id)?'核对笔记保存结果':'保留草稿并载入最新笔记'}</button>}<div className="focus-header-actions">{autoSave&&autoBlocked&&!conflict&&<button onClick={()=>void save()}>重试保存笔记</button>}{!shelfPresentation&&<><button className="icon" aria-label="上一张" disabled={index<=0||reconciling} onClick={()=>step(-1)}><ChevronLeft/></button><button className="icon" aria-label="下一张" disabled={index>=items.length-1||reconciling} onClick={()=>step(1)}><ChevronRight/></button><button className="icon" aria-label="关闭专注模式" disabled={reconciling} onClick={requestClose}><X/></button></>}</div></header>
  <div className="focus-main"><div className="focus-stage focus-editing-stage" aria-label="专注素材预览">{asset.kind==='video'?video:(!shelfPresentation&&loading)||loadError?<div className="notebook-read-state" role={loadError?"alert":"status"}>{loadError||"正在读取笔记…"}{loadError&&<button onClick={()=>setRetry(v=>v+1)}>重新读取笔记</button>}</div>:<FocusCanvas blocked={blocked} key={asset.id} ref={canvas} asset={asset} book={books[asset.id]||{pages:[],active:null}} update={update} save={()=>{void save()}} dirty={dirty} hideSave={autoSave&&!autoBlocked} spaceClosesPreview={shelfPresentation} media={media} onTransientChange={notebook.setTransient} locked={reconciling||(shelfPresentation&&loading)} saveUnavailable={blocked??(reconciling?'正在载入最新笔记…':saving?'正在保存…':notebook.needsReview?.(asset.id)?'请先核对保存结果':notebook.saveUnavailable)}/> }{shelfPresentation&&filmstrip}</div><aside className="focus-details" aria-label="专注素材信息">{details}</aside></div>
  {!blocked&&confirmUpgrade&&<div className="notebook-upgrade-backdrop"><div className="notebook-upgrade" role="alertdialog" aria-label="启用笔记保存" onKeyDown={e=>{if(e.key==='Tab'){e.preventDefault();const buttons=Array.from(e.currentTarget.querySelectorAll('button'));const i=buttons.indexOf(document.activeElement as HTMLButtonElement);buttons[(i+(e.shiftKey?-1:1)+buttons.length)%buttons.length]?.focus()}}}><h3>启用笔记保存</h3><p>首次保存会将当前素材库升级为 v5，旧版应用将无法打开此库。笔记独立保存，原图不变；取消不会修改库结构。</p><div><button autoFocus onClick={()=>setConfirmUpgrade(false)}>取消</button><button onClick={()=>void save(true)}>升级并保存笔记</button></div></div></div>}
  {!shelfPresentation&&filmstrip}{overlay}
 </dialog>
}
