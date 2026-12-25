import React,{useEffect,useRef,useState}from'react'
import {workspaceMutationErrorMessage} from '../../../shared/client/workspace-connection-error'
import{X}from'lucide-react'
import type{GalleryAsset}from'./types'
import{FocusCanvas,CanvasCommands}from'./FocusCanvas'
import type{Notebook}from'./focus-notes'
export interface NotebookAdapter{setTransient?:(pending:boolean)=>void;load:()=>Notebook;hold:(book:Notebook)=>void;save:(book:Notebook,assetId?:string,allowUpgrade?:boolean)=>void|Promise<void>;dirty:(assetId?:string)=>boolean;ensure?:(assetId:string)=>Promise<Notebook>;reconcile?:(assetId:string)=>Promise<Notebook>;needsReview?:(assetId:string)=>boolean;requiresUpgrade?:(assetId:string)=>boolean;saveLabel:string;saveUnavailable?:string}
export function NotebookDialog({asset,close,notebook,media,blocked,notice}:{
 notice?:string;asset:GalleryAsset;close:()=>void;notebook:NotebookAdapter;blocked?:string
 media:(onLoad:(image:HTMLImageElement)=>void)=>React.ReactNode
}){
 const composing=useRef(false)
 const dialog=useRef<HTMLDialogElement>(null),canvas=useRef<CanvasCommands>(null)
 const [retry,setRetry]=useState(0),[saving,setSaving]=useState(false),[confirmUpgrade,setConfirmUpgrade]=useState(false),[conflict,setConflict]=useState(false)
 const read=React.useMemo(()=>({id:asset.id,notebook,retry}),[asset.id,notebook,retry])
 const [settled,setSettled]=useState<{read:typeof read;error:string}|null>(null)
 const loading=Boolean(read.notebook.ensure)&&settled?.read!==read
 const loadError=settled?.read===read?settled.error:''
 const mounted=useRef(true),booksRef=useRef<Notebook>(notebook.load()),reconcilingRef=useRef(false)
 const [reconciling,setReconciling]=useState(false)
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
 const [books,setBooks]=useState<Notebook>(notebook.load),[dirty,setDirty]=useState(()=>notebook.dirty(asset.id)),[status,setStatus]=useState(notebook.saveUnavailable?'会话笔记 · 关库或退出后清除':'')
 useEffect(()=>{
   const previous=document.activeElement,el=dialog.current!
   el.showModal()
   return()=>{el.close();if(previous instanceof HTMLElement&&previous.isConnected)previous.focus({preventScroll:true})}
 },[])

 useEffect(()=>{
   const {id,notebook}=read
   setConfirmUpgrade(false);setConflict(false);setDirty(notebook.dirty(id))
   if(!notebook.ensure)return
   let cancelled=false
   notebook.ensure(id).then(next=>{
     if(cancelled)return
     booksRef.current=next;setBooks(next);setDirty(notebook.dirty(id))
     setSettled({read,error:''})
     if(notebook.needsReview?.(id)){setConflict(true);setStatus('上次笔记保存未确认，请先查看。')}
   }).catch(()=>{
     if(!cancelled)setSettled({read,error:'笔记读取失败，未覆盖任何已有内容。'})
   })
   return()=>{cancelled=true}
 },[read])
 const requestClose=()=>{if(reconcilingRef.current)return;if(!blocked&&confirmUpgrade){setConfirmUpgrade(false);return}if(saving){setStatus('正在保存，请稍候。');return}if(canvas.current&&!canvas.current.canLeave()){setStatus('请先保存或取消当前标注，并结束绘制。');return}close()}
 const update=(book:Notebook[string])=>{if(loading||loadError||reconcilingRef.current)return;const next={...booksRef.current,[asset.id]:book};booksRef.current=next;setBooks(next);notebook.hold(next);setDirty(true);setStatus('')}
 const save=async(allowUpgrade=false)=>{if(blocked)return;if(saving||loading||loadError||reconcilingRef.current)return;if(canvas.current&&!canvas.current.canLeave()){setStatus('请先保存或取消当前标注，并结束绘制。');return}if(notebook.requiresUpgrade?.(asset.id)&&!allowUpgrade){setConfirmUpgrade(true);return}setConfirmUpgrade(false);setConflict(false);setSaving(true);try{await notebook.save(booksRef.current,asset.id,allowUpgrade);if(mounted.current){const remains=notebook.dirty(asset.id);setDirty(remains);setStatus(remains?'此次保存已完成；新改动尚未保存。':notebook.saveLabel)}}catch(error){if(mounted.current){setConflict(Boolean(notebook.needsReview?.(asset.id))||(error as {code?:string})?.code==='notebook-conflict');setDirty(true);setStatus(workspaceMutationErrorMessage(error,error instanceof Error?error.message+' 当前草稿保留，可重试。':'保存失败，当前草稿保留，可重试。'))}}finally{if(mounted.current)setSaving(false)}}

 const reconcile=async()=>{
  if(blocked||saving||loading||loadError||reconcilingRef.current||!notebook.reconcile)return
  if(canvas.current&&!canvas.current.canLeave()){setStatus('请先保存或取消当前标注，并结束绘制，再载入最新笔记。');return}
  reconcilingRef.current=true;setReconciling(true);setStatus('正在载入最新笔记，请稍候。')
  try{
    const verifying=notebook.needsReview?.(asset.id),next=await notebook.reconcile(asset.id)
    if(next&&mounted.current){
      const remains=notebook.dirty(asset.id)
      booksRef.current=next;setBooks(next);setDirty(remains);setConflict(false);
      setStatus(!remains?'已查看，库中内容与当前笔记一致。':verifying?'已查看库中版本，仍有未保存改动。请检查草稿后保存。':'已载入最新版本，改动保留为冲突草稿页。请查看后保存。')
    }
  }catch{if(mounted.current)setStatus('暂不能合并，当前草稿保留。')}
  finally{reconcilingRef.current=false;if(mounted.current)setReconciling(false)}
 }
 return <dialog className="notebook-dialog" ref={dialog} aria-label="图片笔记" aria-modal="true" onCompositionStart={()=>{composing.current=true}} onCompositionEnd={()=>{composing.current=false}} onCancel={e=>{e.preventDefault();if(composing.current)return;if(!blocked&&confirmUpgrade){setConfirmUpgrade(false);return}if(!canvas.current?.dismissOverlay())requestClose()}} onKeyUp={e=>{if(e.code==='Space')canvas.current?.holdHand(false)}} onKeyDown={e=>{
  if(e.defaultPrevented||e.nativeEvent.isComposing||e.keyCode===229||composing.current||confirmUpgrade||reconcilingRef.current)return
  const t=e.target as HTMLElement
  if((e.metaKey||e.ctrlKey)&&(e.key.toLowerCase()==='s'||e.key==='Enter')){
    if(t.closest('input,textarea,select,[contenteditable=true]')&&!t.closest('.note-page-strip'))return
    e.preventDefault();e.stopPropagation();if(!e.repeat)void save();return
  }
  if(t.closest('input,textarea,select,[contenteditable=true]'))return
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){e.preventDefault();if(e.shiftKey)canvas.current?.redo();else canvas.current?.undo();return}
  if(['+','=','-','0','1'].includes(e.key)){e.preventDefault();if(e.key==='0')canvas.current?.fit();else if(e.key==='1')canvas.current?.actual();else canvas.current?.zoomBy(e.key==='-'?1/1.2:1.2);return}
  if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();canvas.current?.remove();return}
  if(e.code==='Space'&&t.closest('.canvas-viewport')){e.preventDefault();canvas.current?.holdHand(true);return}
 }}>
  <header className="notebook-header"><strong>图片笔记</strong><span className="note-title">{asset.title}</span>{(status||notebook.saveUnavailable)&&<span className="note-save-status" title={status||notebook.saveUnavailable} role="status">{status||"会话笔记 · 关库或退出后清除"}</span>}{!blocked&&conflict&&notebook.reconcile&&<button disabled={saving||reconciling} onClick={()=>void reconcile()}>{notebook.needsReview?.(asset.id)?'查看笔记保存结果':'保留草稿并载入最新笔记'}</button>}<button className="icon" aria-label="关闭图片笔记" disabled={reconciling} onClick={requestClose}><X/></button></header>
  {(blocked||notice)&&<p role="alert">{blocked||notice}</p>}
  <div className="notebook-stage">{loading||loadError?<div className="notebook-read-state" role={loadError?"alert":"status"}>{loadError||"正在读取笔记…"}{loadError&&<button onClick={()=>setRetry(v=>v+1)}>重新读取笔记</button>}</div>:<FocusCanvas blocked={blocked} key={asset.id} ref={canvas} asset={asset} book={books[asset.id]||{pages:[],active:null}} update={update} save={()=>{void save()}} dirty={dirty} media={media} onTransientChange={notebook.setTransient} locked={reconciling} saveUnavailable={blocked??(reconciling?'正在载入最新笔记…':saving?'正在保存…':notebook.needsReview?.(asset.id)?'请先查看保存结果':notebook.saveUnavailable)}/> }</div>
  {!blocked&&confirmUpgrade&&<div className="notebook-upgrade-backdrop"><div className="notebook-upgrade" role="alertdialog" aria-label="启用笔记保存" onKeyDown={e=>{if(e.key==='Tab'){e.preventDefault();const buttons=Array.from(e.currentTarget.querySelectorAll('button'));const i=buttons.indexOf(document.activeElement as HTMLButtonElement);buttons[(i+(e.shiftKey?-1:1)+buttons.length)%buttons.length]?.focus()}}}><h3>启用笔记保存</h3><p>首次保存需要升级当前素材库，旧版应用将无法打开此库。笔记独立保存，原图不变；取消不会修改库结构。</p><div><button autoFocus onClick={()=>setConfirmUpgrade(false)}>取消</button><button onClick={()=>void save(true)}>升级并保存笔记</button></div></div></div>}
 </dialog>
}
