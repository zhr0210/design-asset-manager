import {createPortal} from 'react-dom'
import {LargeView} from './LargeView'
import {useCanvasAssistant} from '../../assistant/useCanvasAssistant'
import { SmartFilterDialog } from './SmartFilterDialog'
import { currentCriteria, filterLocation, mediaByCategory } from './smart-filter-view'
import type { RetrievalCoverage } from '../../../../shared/contracts/retrieval-workspace.contract'
import type { AssetSearchScope } from '../../../../shared/contracts/asset-search.contract'
import { requireWorkspaceClient } from '../../../workspace-client'
import { workspaceMediaUrl } from '../../../workspace-client'
import {appPath,getAppNavigationItem} from '../../../../shared/workflows/app-navigation.workflow'
import {holdCanvasSession,pushLocation,type CanvasSession,rememberSearch,type CanvasBookmark,type CanvasLocation} from './canvas-session'
import {AssetComparison} from './AssetComparison'
import SelectionReview from './SelectionReview'
import {dragOut,onDesktop} from './asset-export'
import type {SearchOptions} from './useHostAssetSearch'
import {currentTagSuggestions} from '../../../../shared/workflows/ai-folders.workflow'
import {useAiFolders} from './useAiFolders'
import type {OrganizationModel} from './useLibraryOrganization'
import {folderLabel,type OrganizationIntent} from './OrganizationModal'
import {FloatingNavigation} from '../../gallery/FloatingNavigation'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { editsText, rangeOf, readsText } from './selection'
import { Inbox, Folder, FolderPlus, Trash2, Settings2, X, Plus, RefreshCw, Palette, Sparkles, Check, ScanSearch, SwatchBook, LibraryBig, FilterX, Grid2x2, Grid3x3 } from 'lucide-react'
import { useNavigate, useLocation } from 'react-router-dom'
import WorkspaceRail from '../../layout/WorkspaceRail'
import {usePinnedActions} from '../../layout/pinned-actions'
import type { Asset, Tag, AssetLoadStatus } from '../../../stores/asset.store'
import type { AssetDiscoveryMatch } from '../../../../shared/workflows/asset-discovery.workflow'
import type { ActiveLibraryHostProjection, ActiveLibraryTrashEntryProjection } from '../../../../shared/contracts/active-library.contract'
import { LibraryMedia, controlledPreview } from './LibraryMedia'
import {useLibraryViewStore} from '../../../stores/library-view.store'
import { useUIStore } from '../../../stores/ui.store'
import { AnchoredGrid, MIN_TILE_SIZE, captureGridAnchor, type GridAnchor } from '../../gallery/AnchoredGrid'
import { BottomDock, shuffleAction } from '../../gallery/BottomDock'
import { FolderCard } from '../../gallery/FolderCard'
import '../../gallery/tokens.css'
import '../../gallery/gallery.css'
import './library-canvas.css'
import '../../../styles/workbench.css'
interface Props{
 trash?:ReturnType<typeof import('../useTrash').useTrash>
 filterRef?:React.RefObject<HTMLButtonElement>
 exportAssets?:(ids:string[])=>void
 assistantInspect?:(asset:Asset,intent:import('../../../../shared/contracts/assistant.contract').AssistantNavigation)=>void
 resume?:CanvasSession|null
 holdOrder?:()=>void
 suggestedColor?:{hex:string};dismissColor?:()=>void
 smart?:{open:boolean;show:()=>void;close:()=>void;detach:()=>void;changed:(id:string)=>void;coverage:RetrievalCoverage|null}
 browse?:{waking?:boolean;showNearest?:()=>void;hasUpdates:boolean;resultVersion:number;site:string;options:SearchOptions;ready:boolean;canceled?:boolean;error:string;more:boolean;loadMore:()=>Promise<void>;restore:(view:CanvasBookmark)=>void}
 locationNotice?:React.ReactNode
 revealAsset?:number;organization?:OrganizationModel;organize?:(intent:OrganizationIntent)=>void;addFiles?:()=>void;total?:number;scope:string;authority:ActiveLibraryHostProjection;assets:Asset[];matches:readonly AssetDiscoveryMatch<Asset>[];tags:Tag[];selected:Asset|null;pick:(a:Asset|null)=>void;query:string;setQuery:(q:string)=>void;tagQueries:string[];addTag:(q:string)=>void;removeTag:(q:string)=>void;clearFilters:()=>void;bulkIds:string[];toggleBulk:(id:string)=>void;addBulk?:(ids:readonly string[])=>void;clearBulk:()=>void;bulkAction:(mode:'add'|'remove')=>void;status:AssetLoadStatus;error:string|null;loaded:boolean;retry:()=>Promise<void>;controls:React.ReactNode;details:(openLarge:()=>void)=>React.ReactNode;register:(id:string,e:HTMLElement|null)=>void}
const shape=(asset:Asset)=>asset.width&&asset.height?asset.width/asset.height:1
type Location = CanvasLocation
export function LibraryCanvas(p:Props & {filtersActive?:boolean;searchBusy?:boolean;searchControl?:React.ReactNode;searchStatus?:React.ReactNode;searchFolder?:(scope:AssetSearchScope)=>void;submitSearch?:()=>void;includePending?:boolean}) {
 const navigate=useNavigate(),routeLocation=useLocation(),{theme}=useUIStore()
 const consumedNavigation=useRef<string|null>(null)
 const initial=p.resume
 const saved=initial?.history[initial.cursor]?.bookmark
 const [history,setHistory]=useState<Location[]>(initial?.history??[{destination:'all'}]),[cursor,setCursor]=useState(initial?.cursor??0)
 const location=history[cursor],destination=location.destination
 const [density,setDensity]=useState(initial?.density??330),[anchor,setAnchor]=useState<GridAnchor|null>(null)
 const [order,setOrder]=useState(saved?.order??[]),[quick,setQuick]=useState(initial?.quick??[]),[category,setCategory]=useState(initial?.category??'全部素材')
 const inFolders=destination==='folders'&&!location.palettes
 const folderId=inFolders?location.folder:undefined,aiFolderId=inFolders?location.ai:undefined
 const untagged=quick.includes('untagged'),unclassified=quick.includes('unclassified'),mediaType=mediaByCategory[category]
 useEffect(()=>{
   p.searchFolder?.({folderId,aiFolderId,untagged,unclassified,mediaType})
 },[p.scope,p.searchFolder,folderId,aiFolderId,untagged,unclassified,mediaType])
 const [trash,setTrash]=useState<ActiveLibraryTrashEntryProjection[]>([]),[trashStatus,setTrashStatus]=useState(''),[notice,setNotice]=useState(''),[manage,setManage]=useState(false),[folderQuery,setFolderQuery]=useState('')
 const currentScope=useRef(p.scope),trashEpoch=useRef(0),alive=useRef(true),searchInput=useRef<HTMLInputElement>(null)
 const galleryRef=useRef<HTMLDivElement>(null)
 currentScope.current=p.scope
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;trashEpoch.current++}},[])
 const desktop=onDesktop(),dragFiles=(id:string)=>{
   if(p.authority.identity&&p.authority.generation)void dragOut({libraryIdentity:p.authority.identity,generation:p.authority.generation},p.bulkIds.includes(id)?p.bulkIds:[id],setNotice)
 }
 const inspect=(a:Asset)=>{setAnchor(captureGridAnchor(a.id));p.pick(a)}
 const folders=p.organization?.snapshot?.folders||[],currentFolder=folders.find(f=>f.id===location.folder),palettePage=currentFolder?.kind==='palette'
 const aiDirectory=useAiFolders(p.authority,
   p.authority.state==='ready'&&destination==='folders'&&!location.folder&&!location.palettes,p.organization?.snapshot)
 const aiFolders=aiDirectory.folders,currentAi=aiFolders.find(f=>f.id===location.ai)
 const missing=p.authority.state!=='ready',assetPage=destination==='all'||destination==='folders'&&Boolean(currentFolder||location.ai)&&!palettePage,hasSide=!missing&&assetPage&&Boolean(p.selected)
 const closeManager=useRef<HTMLButtonElement>(null)
 const restoreOrigin=useRef<Element|null>(null)
 React.useLayoutEffect(()=>{
   if(missing||document.querySelector('dialog[open]'))return
   if(manage)closeManager.current?.focus()
   else searchInput.current?.focus()
   restoreOrigin.current=document.activeElement
 },[p.scope,missing,manage])
 const tagNames=p.tagQueries.map(q=>q.replace(/^tag:/,''))
 const toggleTag=(name:string)=>{p.smart?.detach();const q=`tag:${name}`;p.tagQueries.includes(q)?p.removeTag(q):p.addTag(q)}
 const clear=()=>{setQuick([]);setCategory('全部素材');p.clearFilters()}
 const shown=useMemo(()=>{
   if(!order.length)return p.matches
   const ranks=new Map(order.map((id,index)=>[id,index]))
   return [...p.matches].sort((a,b)=>(ranks.get(a.asset.id)??Infinity)-(ranks.get(b.asset.id)??Infinity))
 },[p.matches,order])
 // Opening the inspector can move the grid between the two clicks.
 // Keep the first picture as the target even if the second lands in a gap.
 const lastClick=useRef<{id:string;x:number;y:number;time:number}>()
 const catchDoubleClick=(event:React.MouseEvent)=>{
   const first=lastClick.current
   lastClick.current=undefined
   if(!first||event.detail!==2||event.metaKey||event.ctrlKey||event.shiftKey||event.timeStamp-first.time>900||
      Math.hypot(first.x-event.clientX,first.y-event.clientY)>6||!shown.some(row=>row.asset.id===first.id))return
   event.preventDefault()
   event.stopPropagation()
   openLarge(first.id)
 }
 const [largeId,setLargeId]=useState<string|null>(null)
 const largeIndex=largeId?shown.findIndex(row=>row.asset.id===largeId):-1
 const large=shown[largeIndex]?.asset??(largeId&&p.selected?.id===largeId?p.selected:null)
 const openLarge=(id:string)=>{p.holdOrder?.();setLargeId(id)}
 const stepLarge=(offset:number)=>{const next=shown[largeIndex+offset];if(next)setLargeId(next.asset.id)}
 const descriptions=useMemo(()=>new Map(shown.map(({asset,explanation},index)=>{
   const evidence=explanation?.evidence.map(e=>({...e,label:e.match==='exact'?'精确命中 · '+e.label:e.label}))
   const match=evidence?.map(e=>e.label).join(' · ')
   const source=asset.sourceSiteName==='Local File'?'本地素材':asset.sourceSiteName||'本地素材'
   const words=evidence?.filter(e=>e.match!=='vector').map(e=>e.label)
   const short=words&&words.length<evidence!.length&&[...words,'画面相符'].join(' · ')
   return [asset.id,{position:index+1,short,detail:match||(asset.aiCaptionIsUserEdited&&asset.aiCaption?'人工描述 · '+asset.aiCaption:source)}]
 })),[shown])
 const visibleIds=useMemo(()=>new Set(descriptions.keys()),[descriptions])
 const hiddenCount=p.bulkIds.filter(id=>!visibleIds.has(id)).length
 const chosen=useMemo(()=>new Set(p.bulkIds),[p.bulkIds])
 const rangeStart=useRef<string|null>(null),lastPointer=useRef<Element|null>(null)
 const choose=(id:string,range:boolean)=>{
   // Clearing the selection also ends the range that began in it.
   const from=rangeStart.current!==null&&chosen.has(rangeStart.current)?rangeStart.current:null
   rangeStart.current=id
   if(range&&p.addBulk)p.addBulk(rangeOf([...visibleIds],from,id))
   else p.toggleBulk(id)
 }
 const [review,setReview]=useState(false)
 const [comparison,setComparison]=useState<{scope:string;selection:Asset[]}|null>(null)
 useEffect(()=>{setComparison(null);setReview(false)},[p.scope])
 const [restoring,setRestoring]=useState<CanvasBookmark|null>(saved??null)
 React.useLayoutEffect(()=>{
   if(!restoring&&assetPage&&order.length)setOrder([])
 },[p.browse?.resultVersion])
 const remember=():Location=>{
   if(!assetPage||!p.browse)return location
   const grid=galleryRef.current
   const top=grid?.getBoundingClientRect().top??0
   const slots=Array.from(grid?.querySelectorAll<HTMLElement>('[data-grid-asset]')??[])
   const selected=anchor?.id??p.selected?.id
   const focused=slots.find(el=>el.dataset.gridAsset===selected)??slots.find(el=>el.getBoundingClientRect().bottom>top)
   const focusId=focused?.dataset.gridAsset
   const at=shown.findIndex(m=>m.asset.id===focusId)
   const neighbors=at<0?[]:[shown[at+1],shown[at-1]].flatMap(m=>m?[m.asset.id]:[])
   return {...location,bookmark:{
     query:p.query,site:p.browse.site,tags:p.tagQueries,options:rememberSearch(p.browse.options),
     quick,category,order,focusId,inspect:Boolean(focusId&&focusId===selected),neighborIds:neighbors,
     offset:focused?focused.getBoundingClientRect().top-top:undefined,
     scrollTop:grid?.scrollTop??0,depth:shown.length,at:Date.now()
   }}
 }
 const retain=useRef<()=>void>()
 React.useLayoutEffect(()=>{
   retain.current=()=>{
     if(p.authority.state!=='ready'||p.scope!==useLibraryViewStore.getState().scope)return
     const steps=history.slice()
     steps[cursor]=restoring?{...location,bookmark:restoring}:remember()
     holdCanvasSession(p.scope,{history:steps,cursor,density,quick,category,scrollTop:galleryRef.current?.scrollTop??0})
   }
 })
 React.useLayoutEffect(()=>()=>retain.current?.(),[])
 const applyLocation=(next:Location,locate=false)=>{
   if(!locate)p.pick(null)
   setReview(false);setAnchor(null);setNotice('');setFolderQuery('')
   const saved=next.bookmark
   restoreOrigin.current=document.activeElement
   setRestoring(saved??null)
   if(saved&&p.browse){
     setQuick(saved.quick);setCategory(saved.category);setOrder(saved.order)
     p.browse.restore(saved)
   }else{
     clear();setOrder([])
   }
   setLargeId(null)
 }
 const go=(next:Location,locate=false)=>{
   const steps=pushLocation(history,cursor,remember(),next)
   setHistory(steps);setCursor(steps.length-1);applyLocation(next,locate)
 }
 const travel=(delta:number)=>{
   const index=cursor+delta
   if(index<0||index>=history.length)return
   const steps=history.slice()
   steps[cursor]=remember()
   setHistory(steps);setCursor(index);applyLocation(steps[index])
 }
 useEffect(()=>{
   if(!restoring||!p.browse||!assetPage||manage)return
   if(restoring.query!==p.query||restoring.site!==p.browse.site||
      JSON.stringify(restoring.tags)!==JSON.stringify(p.tagQueries)||
      JSON.stringify(restoring.options)!==JSON.stringify(rememberSearch(p.browse.options))){
     setRestoring(null)
     return
   }
   if(p.searchBusy)return
   const saved=restoring
   if(p.browse.canceled){setRestoring(null);return}
   if(p.browse.error){setRestoring(null);setNotice('未能恢复上次位置，已保留查找条件。');return}
   if(!p.browse.ready)return
   if(p.browse.more&&shown.length<saved.depth){void p.browse.loadMore();return}
   const original=shown.find(m=>m.asset.id===saved.focusId)
   const target=original??saved.neighborIds.map(id=>shown.find(m=>m.asset.id===id)).find(Boolean)
   const message=!original&&saved.focusId
     ?target?'原素材已不在当前结果中，已定位到相邻素材。':'原位置已不可用，已保留原查找范围。'
     :Date.now()-saved.at>=300000?'上次结果已到期，已按原条件重新查询，内容可能变化。':''
   if(message)setNotice(message)
   if(target&&saved.inspect&&target.asset.id!==p.selected?.id)p.pick(target.asset)
   const frame=requestAnimationFrame(()=>{
     const grid=galleryRef.current
     const trigger=target&&document.getElementById('asset-card-open-'+target.asset.id)
     if(grid){
       if(trigger&&saved.offset!==undefined){
         const slot=trigger.closest('[data-grid-asset]')??trigger
         grid.scrollTop+=slot.getBoundingClientRect().top-grid.getBoundingClientRect().top-saved.offset
       }else grid.scrollTop=saved.scrollTop
     }
     const focusUnchanged=document.activeElement===restoreOrigin.current||document.activeElement===document.body
     if(trigger&&focusUnchanged&&!document.querySelector('dialog[open]'))trigger.focus({preventScroll:true})
     setRestoring(null)
   })
   return()=>cancelAnimationFrame(frame)
 },[restoring,assetPage,manage,p.query,p.tagQueries,p.browse?.site,p.browse?.options,p.browse?.ready,p.browse?.canceled,p.browse?.error,p.browse?.more,p.searchBusy,shown])
 const loadTrash=async()=>{const seq=++trashEpoch.current,scope=p.scope;setTrashStatus('loading');try{const rows=await requireWorkspaceClient().library.trashList();if(!alive.current||seq!==trashEpoch.current||currentScope.current!==scope)return;if(!Array.isArray(rows))throw Error();setTrash(rows);setTrashStatus('ready')}catch{if(alive.current&&seq===trashEpoch.current&&currentScope.current===scope){setTrash([]);setTrashStatus('error')}}}
 useEffect(()=>{
   if(!missing&&destination==='trash')void loadTrash()
 },[p.scope,destination,missing,p.assets])
 const restore=async(row:ActiveLibraryTrashEntryProjection)=>{p.trash?.dismiss();const scope=p.scope;setTrashStatus('busy');try{const result=await requireWorkspaceClient().library.trashDispatch({kind:'restore-design-asset',designAssetIdentity:row.id,expectedRevision:row.revision});if(result?.error)throw Error();if(!alive.current||scope!==currentScope.current)return;await p.retry();if(scope===currentScope.current)await loadTrash()}catch{if(alive.current&&scope===currentScope.current)setTrashStatus('error')}}
 const shuffle=()=>{const ids=destination==='trash'?trash.map(a=>a.id):shown.map(match=>match.asset.id);for(let i=ids.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[ids[i],ids[j]]=[ids[j],ids[i]]}setOrder(ids)}
 const displayedTrash=order.length?[...trash].sort((a,b)=>order.indexOf(a.id)-order.indexOf(b.id)):trash
 const searching=Boolean(p.filtersActive||p.query.trim()||p.tagQueries.length)
 const firstLoading=!p.loaded&&(p.status==='loading'||p.status==='idle')||Boolean(p.searchBusy&&!shown.length),firstError=!p.loaded&&p.status==='error',filtered=Boolean(p.filtersActive||p.query.trim()||p.tagQueries.length||quick.length||category!=='全部素材')
 const menuItems=[{id:'new-folder',label:'新建文件夹',Icon:FolderPlus},{id:'new-palette',label:'新建色板文件夹',Icon:SwatchBook},{id:'palettes',label:'打开色板文件夹',Icon:Palette},
   {id:'smart',label:'已保存的搜索',Icon:ScanSearch},shuffleAction,{id:'clear',label:'清除所有筛选',Icon:FilterX}]
 const {pinned,togglePin}=usePinnedActions()
 const menuAction=(id:string)=>{
   if(missing){setManage(true);setNotice('请先创建或打开素材库，再整理与检索素材。');return}
   if(id==='clear')clear()
   else if(id==='shuffle')shuffle()
   else if(id==='smart')p.smart?.show()
   else if(id==='palettes')go({destination:'folders',palettes:true})
   else if(id==='new-folder')p.organize?.({kind:'create',folderKind:'assets',parentId:currentFolder?.kind==='assets'?currentFolder.id:null})
   else if(id==='new-palette')p.organize?.({kind:'create',folderKind:'palette',parentId:currentFolder?.kind==='palette'?currentFolder.id:null})
 }
 useEffect(()=>{if(consumedNavigation.current===routeLocation.key)return;consumedNavigation.current=routeLocation.key;const request=routeLocation.state as {libraryDestination?:Location['destination'];libraryManage?:boolean}|null;if(request?.libraryDestination&&['all','folders','trash'].includes(request.libraryDestination))go({destination:request.libraryDestination});if(request?.libraryManage)setManage(true)},[routeLocation.key])
 const revealed=useRef(0)
 useEffect(()=>{
   if(!p.revealAsset||p.revealAsset===revealed.current)return
   revealed.current=p.revealAsset
   setManage(false);go({destination:'all'},true)
 },[p.revealAsset])
 const folderChildren=folders.filter(f=>f.parentId===(currentFolder?.id||null)&&(!location.palettes||f.kind==='palette')&&(!folderQuery||folderLabel(f,folders).toLowerCase().includes(folderQuery.toLowerCase())))
 const assetById=useMemo(()=>new Map(p.assets.map(a=>[a.id,a])),[p.assets])
 const assistant=useCanvasAssistant({scope:p.scope,authority:p.authority,assets:assetById,ids:p.bulkIds,selected:p.selected,
   enabled:!missing&&assetPage&&!manage,notice:setNotice,settings:()=>navigate(appPath('model-library')),
   inspect:(asset,intent)=>p.assistantInspect?.(asset,intent)})
 useEffect(()=>{
   if(missing||!assetPage||manage||comparison||!p.addBulk||!visibleIds.size)return
   const note=(event:PointerEvent)=>{lastPointer.current=event.target as Element}
   const selectAll=(event:KeyboardEvent)=>{
     if(event.defaultPrevented||event.isComposing||event.altKey||event.shiftKey||!(event.metaKey||event.ctrlKey)||event.key.toLowerCase()!=='a')return
     if(editsText(document.activeElement)||readsText(lastPointer.current)||readsText(document.activeElement,'[role="dialog"]')||document.querySelector('[aria-modal="true"],dialog[open]'))return
     event.preventDefault()
     p.addBulk!([...visibleIds])
     if(p.browse?.more)setNotice(`已勾选当前显示的 ${visibleIds.size} 份。还有更多未显示，向下滚动后可再次全选。`)
   }
   window.addEventListener('pointerdown',note,true)
   window.addEventListener('keydown',selectAll)
   return()=>{window.removeEventListener('pointerdown',note,true);window.removeEventListener('keydown',selectAll)}
 })
 const compare=()=>{
   const selection=p.bulkIds.map(id=>assetById.get(id)).filter((asset):asset is Asset=>Boolean(asset?.revision))
   if(selection.length!==p.bulkIds.length){setNotice('正在读取已选素材，请稍后再试。');return}
   setComparison({scope:p.scope,selection})
 }
 const coverAssets=(ids:string[])=>{const covers:string[]=[];for(const id of ids){const a=assetById.get(id),src=a?controlledPreview(a):'';if(src)covers.push(src);if(covers.length===3)break}return covers}
 const aiCovers=(ids:string[])=>{
   const {identity,generation}=p.authority
   if(!identity||!generation||missing)return []
   return ids.slice(0,3).map(id=>workspaceMediaUrl('dam-preview://preview/'+[identity,generation,id].map(encodeURIComponent).join('/')))
     .filter(src=>src.startsWith('dam-preview://preview/')||src.startsWith('/media/active/'))
 }
 const visibleAiFolders=destination==='folders'&&!currentFolder&&!location.ai&&!location.palettes?aiFolders.filter(f=>!folderQuery||f.name.toLowerCase().includes(folderQuery.toLowerCase())):[]
 const renderFolder=(f:typeof folders[number])=><div className="saved-folder" key={f.id}><FolderCard name={f.name} count={f.kind==='palette'?f.colors.length:f.assetIds.length} covers={f.kind==='assets'?coverAssets(f.assetIds):undefined} colors={f.kind==='palette'?f.colors.map(c=>c.hex):undefined} onOpen={()=>go({destination:'folders',folder:f.id})}/><button className="folder-edit" aria-label={`编辑文件夹 ${f.name}`} onClick={()=>p.organize?.({kind:'edit',folderId:f.id})}><Settings2 size={13}/></button></div>
 const renderFolders=()=> <div className="folder-gallery">{folderChildren.filter(f=>f.kind==='assets').map(renderFolder)}{visibleAiFolders.map(f=><FolderCard key={f.id} ai name={f.name} count={f.count} covers={aiCovers(f.coverIds)} onOpen={()=>go({destination:'folders',ai:f.id})}/>)}{folderChildren.filter(f=>f.kind==='palette').map(renderFolder)}</div>
 const removeMembers=()=>{
   if(currentFolder && p.bulkIds.length)
     p.organize?.({kind:'unassign',folderId:currentFolder.id,assetIds:p.bulkIds})
 }
 const copyColor=async(hex:string)=>{try{await navigator.clipboard.writeText(hex);setNotice('已复制 '+hex)}catch{setNotice('复制失败，请重试。')}}
 const removeColor=async(hex:string)=>{if(!currentFolder)return;try{await p.organization?.write({kind:'remove-color',folderId:currentFolder.id,hex})}catch(e){setNotice(e instanceof Error?e.message:'移除颜色失败。')}}

 const heading=destination==='trash'?'回收站':location.ai?currentAi?.name||'AI 分类':currentFolder?currentFolder.name:location.palettes?'色板':destination==='folders'?'文件夹':'全部'
 const selection=!missing&&assetPage&&p.bulkIds.length>0&&<div className="selectionbar glass" role="group" aria-label="已选素材操作">
   <span><b>{p.bulkIds.length}</b> 份已选</span>{hiddenCount>0&&<span role="status">当前未显示 {hiddenCount} 份</span>}
   {p.trash&&<button disabled={p.trash.busy} onClick={()=>p.trash?.remove(p.bulkIds)}>移到回收站</button>}
   {assistant.attach}{p.bulkIds.length>1&&<button onClick={compare}>比较已选素材</button>}
   <button disabled={!p.organization?.snapshot||p.organization.busy} onClick={()=>p.organize?.({kind:'assign',assetIds:p.bulkIds})}>加入文件夹</button>
   {currentFolder?.kind==='assets'&&<button disabled={p.organization?.busy} onClick={()=>void removeMembers()}>从此文件夹移除</button>}
   <button onClick={()=>p.bulkAction('add')}>批量添加标签</button><button onClick={()=>p.bulkAction('remove')}>批量移除标签</button>
   <button onClick={()=>p.exportAssets?.(p.bulkIds)}>导出</button><button onClick={()=>setReview(true)}>查看已选</button>
   <button className="icon" aria-label="取消选择" title="取消选择" onClick={p.clearBulk}><X/></button></div>
 const nearEnd=(event:React.UIEvent<HTMLDivElement>)=>{
   const {scrollTop,clientHeight,scrollHeight}=event.currentTarget
   if(p.browse?.more&&p.browse.ready&&!p.searchBusy&&scrollHeight-scrollTop-clientHeight<clientHeight)void p.browse.loadMore()
 }
 return <div className={`gallery-design lc-workspace ${theme==='dark'?'dark':''}`} onClickCapture={catchDoubleClick} data-testid="formal-library-canvas" data-library-scope={p.scope}>
  {!missing&&p.smart?.open&&p.browse&&<SmartFilterDialog
    scope={{libraryIdentity:p.authority.identity!,generation:p.authority.generation!}}
    folder={id=>{const match=folders.find(f=>f.id===id);return match&&folderLabel(match,folders)}}
    current={()=>{
      if(!assetPage||!p.browse)throw Error('请先回到素材列表，再保存当前搜索。')
      return currentCriteria(p.query,p.browse.site,p.tagQueries,{
        ...p.browse.options,folderId:location.folder,aiFolderId:location.ai,
        untagged:quick.includes('untagged'),unclassified:quick.includes('unclassified'),mediaType:mediaByCategory[category]
      },assetById,p.smart?.coverage)
    }}
    close={p.smart.close} changed={p.smart.changed}
    open={item=>{p.smart?.close();go(filterLocation(item))}}/>}
  <div className={`app-shell ${hasSide?'has-side-inspector':''}`}>
   <WorkspaceRail destination={destination} onDestination={id=>go({destination:id})} onManage={()=>setManage(true)}
     folders={missing?[]:folders.filter(f=>!f.parentId).map(f=>({id:f.id,name:f.name,palette:f.kind==='palette',count:f.kind==='palette'?f.colors.length:f.assetIds.length}))}
     folder={location.folder} onFolder={id=>go({destination:'folders',folder:id})}
     pins={menuItems.filter(item=>pinned.includes(item.id))} onPin={menuAction}/>
   <main className="main-view lc-center"><FloatingNavigation back={()=>travel(-1)} forward={()=>travel(1)} canBack={cursor>0} canForward={cursor<history.length-1}
     title={missing?undefined:heading} count={!missing&&assetPage&&p.total?`${p.total} 份`:undefined} add={missing?undefined:()=>{setManage(false);p.addFiles?.()}}>
     {!missing&&(assetPage||destination==='trash')&&<label className="layout-slider glass" title="缩略图大小"><Grid3x3/><input aria-label="缩略图大小" type="range" min={MIN_TILE_SIZE} max="430" step="10" value={density} onChange={e=>{setAnchor(null);setDensity(Number(e.target.value))}}/><Grid2x2/></label>}
   </FloatingNavigation>
    {<div hidden={!missing&&!manage} className={`library-manager ${missing?'library-onboarding':''}`} role={missing?'region':'dialog'} aria-label="资料库管理" onKeyDown={event=>{
      if(missing||event.defaultPrevented||event.nativeEvent.isComposing||event.key!=='Escape'||!event.currentTarget.contains(event.target as Node))return
      if((event.target as Element).closest('[role="dialog"],dialog')!==event.currentTarget)return
      event.preventDefault()
      event.stopPropagation()
      setManage(false)
    }}><header><h2>{missing?({all:'',folders:'文件夹',trash:'回收站'}[destination]):p.authority.name||'资料库'}</h2>{!missing&&<button ref={closeManager} className="icon" aria-label="关闭资料库管理" onClick={()=>setManage(false)}><X/></button>}</header>{(missing||manage)&&p.controls}</div>}
    {p.locationNotice}
    {!p.locationNotice&&notice&&<div className="gallery-notice" role="status">{notice}<button className="icon" aria-label="关闭提示" onClick={()=>setNotice('')}><X/></button></div>}
    {!missing&&destination==='folders'&&(!assetPage||p.bulkIds.length===0)&&<div className="folder-context-controls">{location.ai&&<span>AI 按标签自动归类</span>}{currentFolder?.parentId&&<span>{folderLabel(currentFolder,folders)}</span>}{!location.ai&&<button disabled={!p.organization?.snapshot||p.organization.busy} onClick={()=>p.organize?.({kind:'create',folderKind:palettePage||location.palettes?'palette':'assets',parentId:currentFolder?.id||null})}><Plus size={14}/>新建{palettePage||location.palettes?'色板':'文件夹'}</button>}{!currentFolder&&!location.ai&&!location.palettes&&<button disabled={!p.organization?.snapshot||p.organization.busy} onClick={()=>p.organize?.({kind:'create',folderKind:'palette',parentId:null})}>新建色板</button>}{currentFolder&&<button onClick={()=>p.organize?.({kind:'edit',folderId:currentFolder.id})}>编辑文件夹</button>}{palettePage&&<button onClick={()=>p.organize?.({kind:'color',folderId:currentFolder!.id,sourceAssetId:null})}>添加颜色</button>}</div>}
    {!missing&&p.organization?.error&&<div role="alert" className="organization-error">{p.organization.error}<button onClick={()=>void p.organization?.refresh()}>重新读取文件夹</button></div>}
    {aiDirectory.error&&<div className="organization-error" role="status">{aiDirectory.error}<button onClick={aiDirectory.reload}>重新读取 AI 文件夹</button></div>}
    {!missing&&assetPage&&<>
     {comparison?.scope===p.scope&&<AssetComparison selection={comparison.selection} assets={assetById} shown={visibleIds}
       close={()=>setComparison(null)}/>}
     {review&&p.bulkIds.length>0&&<SelectionReview ids={p.bulkIds} assets={assetById} shown={visibleIds} remove={p.toggleBulk} close={()=>setReview(false)}/>}
     <div ref={galleryRef} className="library-content lc-gallery-scroll" onScroll={nearEnd}
       onWheel={event=>{if(event.deltaY>0&&event.currentTarget.scrollHeight<=event.currentTarget.clientHeight)nearEnd(event)}}>{currentFolder&&folderChildren.length>0&&<div className="child-folder-list">{renderFolders()}</div>}
      {p.loaded&&p.status==='error'&&<div className="gallery-notice" role="alert">刷新失败，保留已载入素材。<button onClick={()=>void p.retry()}>重试</button></div>}
      {p.loaded&&p.status==='loading'&&<div className="subtle" role="status">正在刷新素材…</div>}
      {firstLoading?<div className="empty" role="status" aria-label="正在读取素材列表">正在读取素材列表…</div>:firstError?<div className="empty" role="alert" aria-label="素材库加载失败"><p>{p.error||'素材库读取失败'}</p><button onClick={()=>void p.retry()}>重新加载</button></div>:p.loaded&&!p.assets.length&&p.status!=='ready'?<div className="empty" role={p.status==='error'?'alert':'status'}>{p.status==='error'?'暂时无法确认素材列表':'正在更新素材列表…'}<button onClick={()=>void p.retry()}>重新加载</button></div>:!shown.length&&p.browse&&!p.browse.ready?<div className="empty" role="status">{p.browse.canceled?'已停止查找。':p.browse.error?'未能完成搜索':'正在查找…'}</div>:!shown.length&&p.browse?.hasUpdates?
        <div className="empty" role="status">正在更新结果…</div>
        :!shown.length&&filtered&&p.browse?.waking?<div className="empty" role="status"><Inbox/><h2>正在按画面含义查找…</h2><p>搜索模型正在启动，好了会自动显示结果。文字里没有匹配的素材。</p><button onClick={clear}>清除搜索与筛选</button></div>
        :!shown.length?<div className="empty" role="region"  aria-label={filtered?'筛选无匹配素材':currentFolder||location.ai?'文件夹为空':'素材库为空'}><Inbox/><h2>{filtered?'没有找到匹配素材':currentFolder||location.ai?'此文件夹暂无素材':'素材库还没有内容'}</h2><p>{filtered?'调整搜索或标签筛选再试一次。':location.ai?'分析标签会在这里动态归类，无需复制或确认标签。':currentFolder?'在全部中选择素材，使用加入文件夹。':'复制导入素材后，参考会出现在这里。'}</p>{filtered&&p.browse?.showNearest&&<button onClick={p.browse.showNearest}>看看最接近的</button>}<button onClick={filtered?clear:currentFolder||location.ai?()=>go({destination:'all'}):p.addFiles}>{filtered?'清除搜索与筛选':currentFolder||location.ai?'从全部选择素材':'添加素材'}</button></div>:<AnchoredGrid items={shown.map(m=>m.asset)} ratio={shape} tileSize={density} anchor={p.selected?anchor:null} render={a=>{
        const pending=currentTagSuggestions(a)?.pendingTags||[],tags=[...new Set([...a.tags,...pending])].slice(0,3)
        return <article className={`lc-card ${p.selected?.id===a.id?'inspected':''} ${chosen.has(a.id)?'selected':''}`} data-asset-id={a.id}
          onPointerDownCapture={p.holdOrder} onKeyDownCapture={event=>{if(event.key===' '||event.key==='Enter')p.holdOrder?.()}}>
          <div className="asset-art"><button id={`asset-card-open-${a.id}`} ref={e=>p.register(a.id,e)} className="asset-open lc-card-open" aria-describedby={`asset-position-${a.id} asset-description-${a.id}`} aria-label={`查看 ${a.title}`}
           onKeyDown={e=>{if(e.key===' '&&!e.metaKey&&!e.ctrlKey&&!e.shiftKey){e.preventDefault();if(!e.repeat)openLarge(a.id)}}}
           draggable={desktop} onDragStart={e=>{e.preventDefault();dragFiles(a.id)}} onClick={e=>{if(e.shiftKey||e.metaKey||e.ctrlKey)choose(a.id,e.shiftKey);else {if(e.detail===1)lastClick.current={id:a.id,x:e.clientX,y:e.clientY,time:e.timeStamp};inspect(a)}}}><LibraryMedia asset={a}/></button></div>
          <div className="asset-meta"><label className="select-asset" onMouseDown={e=>{if(e.shiftKey)e.preventDefault()}}><input id={`asset-card-select-${a.id}`} type="checkbox" aria-checked={chosen.has(a.id)} aria-label={`选择 ${a.title}`} aria-describedby={`asset-position-${a.id} asset-description-${a.id}`} checked={chosen.has(a.id)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();choose(a.id,false)}}} onChange={e=>choose(a.id,(e.nativeEvent as MouseEvent).shiftKey===true)}/><span><Check/></span></label>
            <strong title={a.title}>{a.title}</strong><span className="lc-position" id={`asset-position-${a.id}`}>第 {descriptions.get(a.id)?.position} 份，{a.width>0&&a.height>0&&`${a.width} × ${a.height}，`}</span>
            <span className="asset-format">{a.fileType.toUpperCase()}</span></div>
          <div className="asset-more">{tags.length>0&&<div className="asset-overlay-tags">{tags.map(t=><button key={t} className={tagNames.includes(t)?'active':''} aria-pressed={tagNames.includes(t)} title={a.tags.includes(t)?'已确认标签':'AI 建议标签，尚未确认'} aria-label={`按标签筛选 ${t}`} onClick={()=>toggleTag(t)}><span>{!a.tags.includes(t)&&<Sparkles/>}{t}</span></button>)}</div>}
            <span className={searching?'lc-match':'lc-match lc-position'} title={descriptions.get(a.id)?.detail} id={`asset-description-${a.id}`}>{descriptions.get(a.id)?.short||descriptions.get(a.id)?.detail}</span></div>
        </article>}}/>}
     </div>
    </>}
    {!missing&&destination==='folders'&&!assetPage&&<div className="folder-landing">{p.organization?.loading&&!p.organization.snapshot?<div role="status" className="empty">正在读取文件夹…</div>:location.folder&&!currentFolder?<div className="empty">文件夹已不存在<button onClick={()=>go({destination:'folders'})}>返回文件夹</button></div>:<>{renderFolders()}{aiDirectory.loading&&<div role="status">正在读取 AI 文件夹…</div>}{palettePage&&<div className="palette-color-grid formal-palette-grid">{currentFolder!.colors.filter(c=>!folderQuery||c.hex.toLowerCase().includes(folderQuery.toLowerCase())).map(c=><div key={c.hex}><button className="swatch" style={{background:c.hex}} aria-label={`复制收藏颜色 ${c.hex}`} onClick={()=>void copyColor(c.hex)}/><button className="adjust-color" aria-label={`调整收藏颜色 ${c.hex}`} disabled={p.organization?.busy} onClick={()=>p.organize?.({kind:'color',adjust:true,folderId:currentFolder!.id,hex:c.hex,sourceAssetId:null})}>{c.hex} · 调整</button><button className="icon" aria-label={`移除收藏颜色 ${c.hex}`} disabled={p.organization?.busy} onClick={()=>void removeColor(c.hex)}><X size={13}/></button></div>)}</div>}{!folderChildren.length&&!visibleAiFolders.length&&!palettePage&&!aiDirectory.loading&&<div className="empty">{folderQuery?'没有匹配的文件夹':'创建文件夹，整理你的参考素材。'}</div>}{palettePage&&!currentFolder!.colors.length&&<div className="empty">从图片配色右键收藏，或添加颜色代码。</div>}</>}</div>}
    {!missing&&destination==='trash'&&<div className="library-content" data-testid="library-trash-panel">{!trashStatus||trashStatus==='loading'?<div className="empty" role="status">正在读取回收站…</div>:trashStatus==='error'?<div className="empty" role="alert">回收站操作未完成<button onClick={()=>void loadTrash()}>重试</button></div>:!trash.length?<div className="empty"><Trash2/>回收站为空</div>:<AnchoredGrid items={displayedTrash} ratio={()=>1} tileSize={density} anchor={null} render={row=><article className="lc-card trash-card" data-trash-asset-id={row.id}><div className="asset-art"><img src={workspaceMediaUrl(`dam-preview://preview/${encodeURIComponent(p.authority.identity!)}/${encodeURIComponent(p.authority.generation!)}/${encodeURIComponent(row.id)}`)} alt="回收站素材预览"/></div><div className="asset-meta"><strong title={row.title}>{row.title}</strong><button className="restore-demo" aria-label="恢复素材" disabled={trashStatus==='busy'} onClick={()=>void restore(row)}>恢复素材</button></div></article>}/>}</div>}
    <BottomDock suggestedColor={p.suggestedColor} dismissColor={p.dismissColor} submitSearch={assetPage?p.submitSearch:undefined}
      searchControl={!missing&&assetPage?p.searchControl:undefined} searchStatus={!missing&&assetPage?p.searchStatus:undefined} filterRef={p.filterRef}
      searchRef={searchInput} assetActions={!missing&&assetPage} query={assetPage?p.query:folderQuery} setQuery={assetPage?p.setQuery:setFolderQuery}
      tags={[...new Set([...p.tags.map(t=>t.name),...(p.includePending?p.assets.flatMap(a=>currentTagSuggestions(a)?.pendingTags||[]):[])])]} chosen={assetPage?tagNames:[]} toggleTag={toggleTag}
      quick={assetPage?quick:[]} toggleQuick={q=>{p.smart?.detach();setQuick(v=>v.includes(q)?v.filter(x=>x!==q):[...v,q])}}
      category={assetPage?category:'全部素材'} setCategory={next=>{p.smart?.detach();setCategory(next)}} menuAction={menuAction} menuItems={menuItems.filter(item=>['smart','clear','shuffle'].includes(item.id)||pinned.includes(item.id))} pinned={pinned} togglePin={togglePin}
      unclassifiedUnavailable={!p.organization?.snapshot?'文件夹尚未读取完成':undefined} assistant={assistant.entry} conversation={assistant.panel||undefined} conversing={assistant.shown} selection={selection||undefined}
      searchUnavailable={missing?'请先打开素材库再搜索':destination==='trash'?'回收站暂不支持搜索':undefined}/>
   </main>
   {hasSide&&<aside className="inspector side-inspector lc-side-details" aria-label="素材检查器">{p.details(()=>{if(p.selected)openLarge(p.selected.id)})}</aside>}
   {large&&createPortal(<LargeView asset={large} scope={p.authority.identity&&p.authority.generation?{libraryIdentity:p.authority.identity,generation:p.authority.generation}:undefined}
      onPrevious={largeIndex>0?()=>stepLarge(-1):undefined}
      onNext={largeIndex>=0&&largeIndex+1<shown.length?()=>stepLarge(1):undefined}
      onClose={()=>setLargeId(null)}/>,document.body)}
  </div>
 </div>
}
