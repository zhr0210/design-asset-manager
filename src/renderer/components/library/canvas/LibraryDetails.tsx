import { requireWorkspaceClient } from '../../../workspace-client'
import TagDecisionControls from '../../asset/TagDecisionControls'
import {currentTagSuggestions} from '../../../../shared/workflows/ai-folders.workflow'
import {projectAssetDetailDisplay} from '../../../../shared/workflows/asset-display.workflow'
import {AssetUsagePanel} from './AssetUsagePanel'
import {CreativeNotes} from '../../assistant/CreativeNotes'
import type {AssistantSuggestion} from '../../../../shared/contracts/assistant.contract'
import {DedicatedOcrPanel} from './DedicatedOcrPanel'
import type {OrganizationScope,MeasuredPreviewColors} from '../../../../shared/contracts/library-organization.contract'
import type {OrganizationIntent} from './OrganizationModal'
import React, {useState,useEffect,useRef} from 'react'
import {X, NotebookPen, Sparkles, Copy, FolderPlus, GalleryHorizontalEnd, Share} from 'lucide-react'
import {dragOut,onDesktop} from './asset-export'
import type {Asset} from '../../../stores/asset.store'
import {InspectorVideo} from './AssetNotes'
import {LibraryMedia} from './LibraryMedia'
import {createVisualAnalysisSnapshot} from '../../../../shared/workflows/visual-analysis-snapshot.workflow'
import {ColorMenu, type ColorEvent} from '../../gallery/ColorTools'
import {workspaceMutationErrorMessage} from '../../../../shared/client/workspace-connection-error'
/** The approved inspector presentation. Editing/AI execution remain supplied by the host route. */
export function LibraryDetails({exportAsset,findColor,ocrAssetIds,analysis,tools,asset,close,openNotes,editor,openCard,organize,libraryScope,creativeSuggestion,onCreativeSuggestionHandled}:{exportAsset?:()=>void;findColor?:(hex:string)=>void;ocrAssetIds?:string[];analysis?:React.ReactNode;tools?:React.ReactNode;asset:Asset;close?:()=>void;openNotes?:()=>void;editor?:(suggestions:React.ReactNode)=>React.ReactNode;openCard?:()=>void;organize?:(intent:OrganizationIntent)=>void;libraryScope?:OrganizationScope;creativeSuggestion?:AssistantSuggestion;onCreativeSuggestionHandled?:()=>void}) {
 const display=projectAssetDetailDisplay(asset)
 const tagSummary=currentTagSuggestions(asset),tagEvidenceId=asset.tagAnalysis===undefined?asset.visualAi?.evidenceId:asset.tagAnalysis?.originalVisualEvidenceId
 const [prompt,setPrompt]=useState(false),[status,setStatus]=useState(''),[color,setColor]=useState<{value:string;x:number;y:number;source:string}|null>(null)
 const [colorRetry,setColorRetry]=useState(0)
 const colorSource=JSON.stringify([libraryScope?.libraryIdentity,libraryScope?.generation,asset.id,asset.revision,colorRetry])
 const [measurement,setMeasurement]=useState<{source:string;value:MeasuredPreviewColors|null}>()
 const measured=measurement?.source===colorSource?measurement.value:undefined
 const colorError=measured===null
 useEffect(()=>{
   setColor(null)
   if(!libraryScope)return
   let active=true
   void (async()=>{
     try{
       const r=await requireWorkspaceClient().library.previewColors({...libraryScope,assetId:asset.id,revision:asset.revision})
       if(active)setMeasurement({source:colorSource,value:r?.success&&r.value?.source==='controlled-preview'?r.value:null})
     }catch{
       if(active)setMeasurement({source:colorSource,value:null})
     }
   })()
   return()=>{active=false}
 },[colorSource])
 const [confirming,setConfirming]=useState(false)
 const confirm=async(tag:string)=>{
  if(!libraryScope||!tagEvidenceId||confirming)return
  setConfirming(true);setStatus('')
  try {const r=await requireWorkspaceClient().visualAi.confirmTag({...libraryScope,assetId:asset.id,evidenceId:tagEvidenceId,tag});setStatus(r?.ok?'标签已确认':r?.error||'标签未能确认，请重试。')}catch(error){setStatus(workspaceMutationErrorMessage(error,'标签未能确认，请重试。'))}finally{setConfirming(false)}
 }
 const storedPalette=libraryScope?[]:createVisualAnalysisSnapshot({colorPaletteJson:asset.color_palette_json,ocrText:asset.aiOcrText,ocrSource:asset.aiOcrSource,ocrUpdatedAt:asset.aiOcrUpdatedAt}).imageSwatchesForDisplay
 const measuredValue=measured
 const palette=measuredValue?measuredValue.colors.map(c=>({...c,percentageLabel:c.percentage+'%'})):storedPalette
 const copy=async(text:string)=>{try{await navigator.clipboard.writeText(text);setStatus('已复制')}catch{setStatus('复制失败，请重试')}}
 const menu=(e:ColorEvent,value:string)=>{e.preventDefault();e.stopPropagation();const r=e.currentTarget.getBoundingClientRect();setColor({value,source:colorSource,x:'clientX'in e&&e.detail?e.clientX:r.left,y:'clientY'in e&&e.detail?e.clientY:r.bottom})}
 const video=asset.fileType?.toLowerCase()==='mp4',tasks=useRef<HTMLDetailsElement>(null)
 const suggestions=tagSummary?.pendingTags.length?<div className="ai-suggestions" title={`${tagSummary.model||'AI'}${asset.tagAnalysis?.createdAt?' · '+new Date(asset.tagAnalysis.createdAt).toLocaleString():''}`}>
  {asset.tagAnalysis&&libraryScope?<TagDecisionControls scope={{...libraryScope,assetId:asset.id}} summary={asset.tagAnalysis}/>
   :<div className="tags">{tagSummary.pendingTags.map(tag=><span className="tag-chip suggested" key={tag}><button disabled={confirming||!libraryScope} aria-label={`确认 AI 标签 ${tag}`} onClick={()=>void confirm(tag)}><Sparkles/>{tag}</button></span>)}</div>}
 </div>:null
 return <div className="gallery-details" role="region" aria-label="素材详细分析" data-inspector-panel="true" onKeyDown={e=>{const target=e.target as HTMLElement;if(e.defaultPrevented||e.key!=='Escape'||!e.currentTarget.contains(document.activeElement)||target.closest('input,textarea,select,video,[contenteditable=true],[role=dialog],[role=menu]'))return;e.preventDefault();e.stopPropagation();close?.()}}>
  <header><span>素材详情</span><button className="icon" aria-label="关闭素材详情" onClick={close}><X size={18}/></button></header>
  <div className="inspector-scroll" data-inspector-scroll="true">
   {libraryScope&&asset.fileType?.toLowerCase()==='mp4'
     ?<InspectorVideo key={asset.id+asset.revision} asset={asset} scope={libraryScope}/>
     :<div className="inspector-preview" draggable={Boolean(libraryScope)&&onDesktop()} onDragStart={e=>{e.preventDefault();if(libraryScope)void dragOut(libraryScope,[asset.id]).catch(error=>setStatus(error.message))}}><LibraryMedia asset={asset}/></div>}
   <div className="inspector-heading">
    <h2>{asset.title}</h2>
    <p>{[asset.width&&asset.height?`${asset.width} × ${asset.height}`:'',asset.fileType?.toUpperCase(),display.fileSizeLabel].filter(Boolean).join(' · ')}</p>
   </div>
   <div className="inspector-actions">
    {organize&&<button aria-label="加入文件夹" onClick={()=>organize({kind:'assign',assetIds:[asset.id]})}><FolderPlus/>文件夹</button>}
    {openNotes&&!video&&<button aria-label="图片笔记" onClick={openNotes}><NotebookPen/>笔记</button>}
    {openCard&&<button aria-label="打开单素材卡片" onClick={openCard}><GalleryHorizontalEnd/>逐张看</button>}
    {exportAsset&&<button aria-label="导出素材" onClick={exportAsset}><Share/>导出</button>}
   </div>
   {status&&<p role="status" className="color-hint">{status}</p>}
   {editor?editor(suggestions):<section className="detail-section"><h3>素材理解</h3><p>{asset.aiCaption||'尚未生成画面描述'}</p><div className="tags">{asset.tags.map(t=><span className="detail-tag" key={t}>{t}</span>)}</div>{suggestions}</section>}
   {asset.visualAi&&asset.visualAi.caption!==asset.aiCaption&&<section className="detail-section ai-understanding"><h3>AI 画面描述</h3><p>{asset.visualAi.caption}</p><small className="subtle">{asset.visualAi.model} · {new Date(asset.visualAi.createdAt).toLocaleString()}</small></section>}
   {libraryScope?<DedicatedOcrPanel key={asset.id} asset={asset} scope={{...libraryScope,assetId:asset.id}} assetIds={ocrAssetIds}/>:asset.aiOcrText&&<section className="detail-section"><h3>画面文字</h3><p>{asset.aiOcrText}</p></section>}
   <section className="detail-section immediate-palette" aria-label="配色与占比"><h3>配色与占比 </h3>{palette.length?<><div className="palette">{palette.map(c=><button key={c.hex} style={{background:c.hex,flex:c.percentage}} title={`${c.hex} · ${c.percentageLabel}`} aria-label={`复制颜色 ${c.hex}`} aria-description={`占可见面积约 ${c.percentageLabel}。按 Shift 加 F10 打开颜色菜单。`} aria-haspopup="menu" onClick={()=>void copy(c.hex)} onContextMenu={e=>menu(e,c.hex)} onKeyDown={e=>{if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10')menu(e,c.hex)}}/>)}</div>
     {measuredValue&&<>
       <div className="measured-color-values">{palette.map(c=>
         <button key={c.hex} aria-haspopup="menu" onClick={e=>menu(e,c.hex)}
           onKeyDown={e=>{if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10')menu(e,c.hex)}}>
           <i style={{background:c.hex}}/>{c.hex} · {c.percentageLabel}
         </button>)}</div>
       <details className="sample-explanation"><summary>怎么算出来的</summary>
         <p>按受控预览的 {measuredValue.sampleWidth} × {measuredValue.sampleHeight} 个采样点估算可见面积。透明部分不计，半透明按透明度加权。最多显示五种代表色。查找时按完整色彩分布计算近色占比。</p>
         <p>色值来自预览像素，未包含界面光影。原件的色彩空间和精度可能不同。</p>
       </details>
     </>}
   </>:<p className="subtle">{colorError?<span>配色暂不可用</span>:measuredValue?'图片没有可测量的不透明颜色':'正在读取配色…'}{colorError&&<button onClick={()=>setColorRetry(v=>v+1)}>重试取色</button>}</p>}</section>
   <section className="detail-section"><h3>提示词反推</h3>{asset.aiPrompt
     ?prompt?<><textarea aria-label="反推提示词" readOnly value={asset.aiPrompt}/><div className="section-actions"><button onClick={()=>void copy(asset.aiPrompt)}><Copy/>复制提示词</button></div></>
       :<button className="wide" onClick={()=>setPrompt(true)}><Sparkles/>展开反推提示词</button>
     :<><p className="subtle">让 AI 根据画面写一份可以继续创作的提示词。</p>{analysis&&<button className="wide" onClick={()=>{
       if(!tasks.current)return
       tasks.current.open=true
       tasks.current.scrollIntoView({block:'start'})
       tasks.current.querySelector<HTMLElement>('summary')?.focus()
     }}><Sparkles/>去反推</button>}</>}</section>
   {libraryScope&&asset.revision&&!video&&<CreativeNotes
     scope={libraryScope} assetId={asset.id} revision={asset.revision}
     suggestion={creativeSuggestion} onSuggestionHandled={onCreativeSuggestionHandled}/>}
   <div className="inspector-more">
   {libraryScope&&asset.revision&&<AssetUsagePanel key={JSON.stringify([libraryScope.libraryIdentity,libraryScope.generation,asset.id,asset.revision])}
     scope={libraryScope} assetId={asset.id} revision={asset.revision} channel={display.sourceSiteLabel}/>}
   {analysis&&<details ref={tasks} className="detail-section inspector-ai-tools"><summary>AI 分析与提示词反推</summary>{analysis}</details>}
   <details className="detail-section"><summary>文件信息</summary><dl className="asset-summary-metadata"><dt>来源</dt><dd>{display.sourceSiteLabel}</dd><dt>尺寸</dt><dd>{display.imageSpecLabel}</dd><dt>文件大小</dt><dd>{display.fileSizeLabel}</dd><dt>收录日期</dt><dd>{display.createdDateLabel}</dd></dl></details>
   {tools}
   </div>
  </div>
  {color?.source===colorSource&&<ColorMenu find={findColor&&measuredValue?()=>{findColor(color.value);setColor(null)}:undefined} color={color.value} x={color.x} y={color.y} close={()=>setColor(null)} copy={()=>{void copy(color.value);setColor(null)}} collect={organize?()=>{organize({kind:'color',hex:color.value,sourceAssetId:asset.id});setColor(null)}:undefined}/>}
 </div>
}
