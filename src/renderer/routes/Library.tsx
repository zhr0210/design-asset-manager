import { getWorkspaceClient } from '../workspace-client'
import {appPath} from '../../shared/workflows/app-navigation.workflow'
import { takeRecoveredNavigation } from '../workspace-drafts'
import AssetDeleteButton from '../components/asset/AssetDeleteButton'
import {useWorkSetNavigation} from '../stores/work-set-navigation.store'
import {useWorkSets} from '../components/library/canvas/useWorkSets'
import {WorkSetModal,type WorkSetIntent} from '../components/library/canvas/WorkSetModal'
import {WorkSetReferenceView} from '../components/library/canvas/WorkSetReferenceView'
import {useLibraryOrganization} from '../components/library/canvas/useLibraryOrganization'
import {OrganizationModal,type OrganizationIntent} from '../components/library/canvas/OrganizationModal'
import {libraryNotebookSession} from '../components/library/canvas/notebook-session'
import {LibraryDetails} from '../components/library/canvas/LibraryDetails'
import type {Notebook} from '../components/gallery/focus-notes'
import { LibraryCanvas } from '../components/library/canvas/LibraryCanvas'
import { LibraryFocus } from '../components/library/canvas/LibraryFocus'
import ImageToolsPanel from '../components/asset/ImageToolsPanel'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import type { LibraryViewMode } from '../components/library/WorkspaceModes'
import VisualAiPanel from '../components/asset/VisualAiPanel'
import AssetCardPanel from '../components/asset/AssetCardPanel'
import { useLibraryViewStore, flushLibraryDrafts } from '../stores/library-view.store'
import { projectAssetLibraryCardDisplay } from '../../shared/workflows/asset-display.workflow'
import type { AssetCardChangedEvent } from '../../shared/contracts/asset-card.contract'
import type { AssistantSuggestion } from '../../shared/contracts/assistant.contract'
import { useAssetStore, mapSearchAsset, type Asset } from '../stores/asset.store'
import { useSettingsStore } from '../stores/settings.store'
import {readCanvasSession} from '../components/library/canvas/canvas-session'
import { useHostAssetSearch,type SearchOptions } from '../components/library/canvas/useHostAssetSearch'
import SearchFilters from '../components/library/canvas/SearchFilters'
import SimilarityButton from '../components/library/canvas/SimilarityReview'
import RetrievalSearchControls from '../components/library/canvas/RetrievalSearchControls'
import { useAssetWorkspaceSession } from '../asset-workspace-session.context'

// Presentational & panel components
import AssetInspectorDrawer from '../components/asset/AssetInspectorDrawer'
import BulkActionModal from '../components/library/BulkActionModal'
import ActiveLibraryControls, {type ActiveLibraryControlActions} from '../components/library/ActiveLibraryControls'

export default function Library() {
  const navigate = useNavigate()
  const view = useLibraryViewStore()
  const [cardError, setCardError] = useState('')
  const [libraryError,setLibraryError]=useState('')
  const [locationError,setLocationError]=useState<string>()
  const [retrievalFeedback,setRetrievalFeedback]=useState({busy:false,error:''})
  const [openingCard, setOpeningCard] = useState(false)
  const session = useAssetWorkspaceSession()
  const {
    assets,
    tags,
    selectedAsset,
    searchQuery,
    filterSite,
    activeTagSearchQueries,
    bulkSelectedAssetIds,
    setSelectedAsset,
    setSearchQuery,
    setFilterSite,
    addActiveTagSearchQuery,
    removeActiveTagSearchQuery,
    clearActiveTagSearchQueries,
    toggleBulkSelectedAssetId,
    clearBulkSelectedAssetIds,
    deleteAsset,
    loadAssets,
    loadTags,
    filterTag,
    setFilterTag,
    updateAssetCaption,
    resetAssetCaptionEdited,
    generateAiSuggestions,
    assetLoadStatus,
    assetLoadError,
    hasLoadedAssets
  } = useAssetStore()

  const libraryControlsRef=useRef<ActiveLibraryControlActions>(null)
  const [quickLookAsset, setQuickLookAsset] = useState<Asset | null>(null)
  const [quickIds,setQuickIds]=useState<string[]>([])
  const openQuick=(asset:Asset,orderedIds?:string[])=>{
    const ids=orderedIds??discovery.matches.map(m=>m.asset.id)
    view.setMode('focus')
    setQuickIds(ids.includes(asset.id)?ids:[asset.id])
    setQuickLookAsset(asset)
  }
  useEffect(() => {
    const searchShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'f') return
      if (document.querySelector('[aria-modal="true"]')) return
      const input = document.querySelector<HTMLInputElement>('input[aria-label="搜索素材"]')
      if (input) { event.preventDefault(); input.focus(); input.select() }
    }
    window.addEventListener('keydown', searchShortcut)
    return () => window.removeEventListener('keydown', searchShortcut)
  }, [])

  // Bulk actions popover states
  const [bulkActionType, setBulkActionType] = useState<'add' | 'remove' | null>(null)
  const { loadSettings } = useSettingsStore()
  const {projection:libraryProjection} = React.useSyncExternalStore(session.subscribe, session.getSnapshot)
  const lastPreview = useRef(session.getSnapshot().cardPreview)
  const resetRevision = useRef(session.getSnapshot().reset?.revision ?? 0)
  useEffect(() => {
    const update = () => {
      const next = session.getSnapshot()
      setLibraryError(next.error); setLocationError(next.locationError)
      const preview=next.cardPreview
      if(preview&&preview!==lastPreview.current){
        setReferencedAssets(rows=>[...rows.filter(row=>row.id!==preview.id),preview])
        setQuickIds([preview.id])
        setQuickLookAsset(preview)
      }
      lastPreview.current=preview
      if (next.reset && next.reset.revision !== resetRevision.current) {
        resetRevision.current = next.reset.revision
        setQuickLookAsset(null)
        if (next.reset.kind === 'revoked') { setBulkActionType(null); setCardError('') }
      }
    }
    const stop = session.subscribe(update)
    update()
    return stop
  }, [session])
  const refreshLibraryState = () => session.refresh('inspect')
  const refreshReadyLibrary = () => session.refresh('ready-assets')

  // Track last opened asset id and card trigger elements for focus restoration
  const cardTriggerRegistryRef = useRef<Map<string, HTMLElement>>(new Map())
  const lastOpenedAssetIdRef = useRef<string | null>(null)
  const prevSelectedAssetRef = useRef<Asset | null>(selectedAsset)

  const registerCardTrigger = (assetId: string, element: HTMLElement | null) => {
    if (element) {
      cardTriggerRegistryRef.current.set(assetId, element)
    } else {
      cardTriggerRegistryRef.current.delete(assetId)
    }
  }

  // Restore focus when selectedAsset closes
  useEffect(() => {
    if (selectedAsset) {
      lastOpenedAssetIdRef.current = selectedAsset.id
    } else if (prevSelectedAssetRef.current) {
      const closedAssetId = lastOpenedAssetIdRef.current
      lastOpenedAssetIdRef.current = null

      const triggerEl =
        (closedAssetId ? cardTriggerRegistryRef.current.get(closedAssetId) : null) ||
        (closedAssetId ? document.getElementById(`asset-card-open-${closedAssetId}`) : null)

      if (triggerEl && triggerEl.isConnected && typeof triggerEl.focus === 'function') {
        triggerEl.focus()
      } else {
        const searchInput =
          document.querySelector<HTMLInputElement>('input[type="text"][placeholder*="搜索"]') ||
          document.querySelector<HTMLInputElement>('input[type="text"]')
        if (searchInput && searchInput.isConnected && typeof searchInput.focus === 'function') {
          searchInput.focus()
        }
      }
    }
    prevSelectedAssetRef.current = selectedAsset
  }, [selectedAsset])

  // Refresh tags and assets list on load
  useEffect(() => {
    let active = true
    void (async () => {
      await refreshReadyLibrary()
      if (!active) return
      await loadSettings()
    })()
    return () => { active = false }
  }, [])

  const [suggestedColor,setSuggestedColor]=useState<{hex:string}>()
  const findColor=(hex:string)=>setSuggestedColor({hex})
  const [smartOpen,setSmartOpen]=useState(false)
  const scope=view.scope??'unopened'
  const resume=useMemo(()=>readCanvasSession(scope),[scope])
  const [searchOptions,setSearchOptions]=useState<SearchOptions>(()=>resume?.history[resume.cursor]?.bookmark?.options??{mode:'lexical'})
  const [searchFolderScope,setSearchFolderScope]=useState<import('../../shared/contracts/asset-search.contract').AssetSearchScope>({}),[referencedAssets,setReferencedAssets]=useState<Asset[]>([])
  const detachSmart=()=>setSearchOptions(previous=>previous.smartFilter?{...previous,smartFilter:undefined}:previous)
  const searchTag=(query:string)=>{detachSmart();addActiveTagSearchQuery(query)}
  const editOptions=(options:SearchOptions)=>setSearchOptions({...options,smartFilter:undefined})
  useEffect(()=>{
    setSmartOpen(false)
    setSuggestedColor(undefined)
    setSearchOptions(resume?.history[resume.cursor]?.bookmark?.options??{mode:'lexical'})
  },[scope,resume])
  const pauseExternalExample=()=>setSearchOptions(previous=>previous.example?.grant?{...previous,example:{}}:previous)
  useEffect(()=>getWorkspaceClient()?.onConnectionChanged?.(state=>{
    if(!state.connected)pauseExternalExample()
  }),[])
  const refreshSearch=useRef<HTMLButtonElement>(null)
  const hostedSearch = useHostAssetSearch(libraryProjection,searchQuery,filterSite,activeTagSearchQueries,assets,{...searchOptions,...searchFolderScope},
    (example,action)=>setSearchOptions(previous=>previous.example===example?
      {...previous,example:action==='pause'?{}:undefined}:previous))
  const discovery = {matches:hostedSearch.matches}
  const displayAssets = useMemo(()=>[...new Map([...referencedAssets,...assets,...hostedSearch.matches.map(m=>m.asset)].map(a=>[a.id,a])).values()],[assets,hostedSearch.matches,referencedAssets])

  const handleClearFilters = () => {
    setSearchOptions({mode:'lexical'})
    setSearchQuery('')
    setFilterSite('')
    setFilterTag('')
    clearActiveTagSearchQueries()
  }

  const changeMode = (mode: LibraryViewMode) => {
    if (mode !== 'library' && !displayAssets.some(asset => asset.id === useAssetStore.getState().selectedAsset?.id)) setSelectedAsset(discovery.matches[0]?.asset ?? null)
    view.setMode(mode)
    setCardError('')
  }
  const focusAsset = displayAssets.find(asset => asset.id === selectedAsset?.id)
  const batchContext = {
    scope, library: { libraryIdentity:libraryProjection.identity!, generation:libraryProjection.generation! },
    assets: new Map(displayAssets.map(asset => [asset.id,asset])),
    shown: new Set(discovery.matches.map(match => match.asset.id))
  }
  const organization=useLibraryOrganization(libraryProjection,assets)
  const example=searchOptions.example
  const exampleTitle=example?.assetId&&displayAssets.find(a=>a.id===example.assetId)?.title
  const exampleRange=searchFolderScope.folderId
    ?organization.snapshot?.folders.find(folder=>folder.id===searchFolderScope.folderId)?.name??'指定文件夹'
    :searchFolderScope.aiFolderId?'当前 AI 文件夹':'全库'
  const exampleLimits=[searchFolderScope.untagged&&'未打标签',searchFolderScope.unclassified&&'未分类',
    filterSite&&'已选来源',activeTagSearchQueries.length>0&&'已选标签',searchOptions.color?.hex,
    searchFolderScope.mediaType&&'已选类型'].filter(Boolean)
  const workSets=useWorkSets(libraryProjection,assets)
  const [workSetIntent,setWorkSetIntent]=useState<WorkSetIntent|null>(null)
  const [referenceSet,setReferenceSet]=useState<string|null>(null)
  const [recoveredMediaAsset,setRecoveredMediaAsset]=useState<string|null>(null)
  const [creativeSuggestion,setCreativeSuggestion]=useState<AssistantSuggestion>()
  useEffect(()=>{setReferencedAssets([]);setCreativeSuggestion(undefined)},[scope])
  useEffect(()=>{if(!selectedAsset||(creativeSuggestion&&creativeSuggestion.assetId!==selectedAsset.id))setCreativeSuggestion(undefined)},[selectedAsset?.id])
  useEffect(()=>{let live=true
    if(libraryProjection.state!=='ready')return
    const current={libraryIdentity:libraryProjection.identity!,generation:libraryProjection.generation!},known=new Set(assets.map(a=>a.id))
    const activeSet=referenceSet??(workSetIntent&&'id' in workSetIntent?workSetIntent.id:null)
    const ids=[...new Set([...bulkSelectedAssetIds,...(selectedAsset?[selectedAsset.id]:[]),...(workSets.catalog?.sets??[]).flatMap(s=>s.id===activeSet?s.assetIds:s.assetIds.slice(0,3)),...(organization.snapshot?.folders??[]).flatMap(f=>f.assetIds.slice(0,3))])].filter(id=>!known.has(id)).slice(0,5000+bulkSelectedAssetIds.length)
    void(async()=>{const fetched:Asset[]=[];for(let offset=0;offset<ids.length;offset+=100){const rows=await getWorkspaceClient()!.readSearchAssets({...current,ids:ids.slice(offset,offset+100)});if(!live)return;fetched.push(...rows.map(a=>mapSearchAsset(a,current)))}if(live)setReferencedAssets(fetched)})().catch(()=>{if(live)setLibraryError('部分工作集或文件夹素材暂不可读，请刷新重试。')})
    return()=>{live=false}
  },[scope,workSets.catalog,organization.snapshot,referenceSet,workSetIntent,assets,bulkSelectedAssetIds,selectedAsset?.id])
  const searchMembers=useMemo(()=>{
    const snapshot=organization.snapshot
    if(!snapshot)return null
    if(searchFolderScope.folderId)return JSON.stringify(snapshot.folders.find(folder=>folder.id===searchFolderScope.folderId)?.assetIds??null)
    if(searchFolderScope.unclassified)return JSON.stringify([...new Set(snapshot.folders.filter(f=>f.kind==='assets').flatMap(f=>f.assetIds))].sort())
    return null
  },[organization.snapshot,searchFolderScope.folderId,searchFolderScope.unclassified])
  const membershipKey=JSON.stringify([scope,searchFolderScope.folderId,searchFolderScope.unclassified])
  const previousMembers=useRef({key:membershipKey,members:searchMembers})
  useEffect(()=>{
    if(searchMembers===null)return
    const prior=previousMembers.current
    previousMembers.current={key:membershipKey,members:searchMembers}
    if(prior.key===membershipKey&&prior.members!==null&&prior.members!==searchMembers)hostedSearch.reload()
  },[membershipKey,searchMembers])
  // Revoke the previous scope before accepting navigation for the current one.
  useEffect(()=>{setWorkSetIntent(null);setReferenceSet(null)},[scope])
  useEffect(() => {
    let live=true
    const receive = () => {
      if (libraryProjection.state !== 'ready' || !hasLoadedAssets) return
      const recovered = takeRecoveredNavigation(libraryProjection.identity!)
      if (!recovered) return
      if (recovered.kind === 'smart-filter') { setSmartOpen(true); return }
      if (recovered.kind === 'work-set') { setWorkSetIntent(recovered.entityId === 'work-set:new' ? { kind: 'new' } : { kind: 'edit', id: recovered.entityId }); return }
      if(recovered.kind==='work-media'){const value=recovered.value as {setId?:string;assetId?:string};if(typeof value?.setId==='string'&&typeof value.assetId==='string'){setReferenceSet(value.setId);setRecoveredMediaAsset(value.assetId)}else setLibraryError('视频参考草稿缺少身份信息，已保留，请核对。');return}
      const current={libraryIdentity:libraryProjection.identity!,generation:libraryProjection.generation!}
      void(async()=>{
        const local=displayAssets.find(value=>value.id===recovered.entityId)
        const asset=local??(await getWorkspaceClient()!.readSearchAssets({...current,ids:[recovered.entityId]})).map(a=>mapSearchAsset(a,current))[0]
        if(!live||scope!==useLibraryViewStore.getState().scope)return
        if(!asset||asset.id!==recovered.entityId){setLibraryError('草稿对应的素材暂不可用；草稿仍保留在本机。');return}
        if(!local)setReferencedAssets(old=>[...old.filter(a=>a.id!==asset.id),asset])
        if(recovered.kind==='description')view.acceptDrafts(asset.id,{descriptionDraft:{value:String(recovered.value),baseCaption:String(recovered.base)}})
        if(recovered.kind==='prompt')view.acceptDrafts(asset.id,{promptDraft:String(recovered.value)})
        setSelectedAsset(asset)
        if(recovered.kind==='creative-prompt'||recovered.kind==='creative-idea'){setQuickLookAsset(null);view.setMode('library');revealAsset()}
        if(recovered.kind==='notebook')openQuick(asset)
      })().catch(()=>{if(live)setLibraryError('草稿对应的素材暂不可读；草稿仍保留在本机，请重试。')})
    }
    window.addEventListener('workspace-recovered-draft', receive); receive()
    return () => {live=false;window.removeEventListener('workspace-recovered-draft', receive)}
  }, [libraryProjection.identity, libraryProjection.generation, hasLoadedAssets])
  const workNavigation=useWorkSetNavigation(s=>s.request)
  const [reveal,setReveal]=useState<{scope:string;sequence:number}>()
  const revealAsset=()=>setReveal(last=>({scope,sequence:(last?.sequence??0)+1}))
  useEffect(()=>{
    if(!workNavigation||libraryProjection.state!=='ready'||!hasLoadedAssets)return
    useWorkSetNavigation.getState().clear()
    if(workNavigation.libraryIdentity!==libraryProjection.identity||workNavigation.generation!==libraryProjection.generation)return
    setQuickLookAsset(null)
    const {asset,assetId,setId}=workNavigation
    if(!assetId){setWorkSetIntent({kind:'add',targetId:setId});return}
    if(!asset||asset.id!==assetId)return
    setReferencedAssets(old=>[...old.filter(a=>a.id!==asset.id),asset])
    setSelectedAsset(asset)
    view.setMode('library')
    revealAsset()
  },[workNavigation,libraryProjection.state,libraryProjection.identity,libraryProjection.generation,hasLoadedAssets])
  const [organizationIntent,setOrganizationIntent]=useState<OrganizationIntent|null>(null)
  useEffect(()=>{setOrganizationIntent(null);setBulkActionType(null)},[scope])
  const authorityWillChange = () => setLibraryError('')
  const popout = async () => {
    if (!focusAsset || openingCard || !libraryProjection.identity || !libraryProjection.generation) return
    const api = getWorkspaceClient()?.assetCard
    if (!api?.open) { setCardError('当前环境无法打开桌面悬浮窗口。'); return }
    const expectedScope = scope
    setOpeningCard(true); setCardError('')
    const ids = discovery.matches.map(match => match.asset.id)
    const start = Math.max(0, ids.indexOf(focusAsset.id) - 249)
    try {
      await flushLibraryDrafts()
      if (expectedScope !== useLibraryViewStore.getState().scope) return
      const result = await api.open({ libraryIdentity: libraryProjection.identity, generation: libraryProjection.generation, assetId: focusAsset.id, assetIds: ids.slice(start, start + 500) })
      if (expectedScope === useLibraryViewStore.getState().scope) {
        if (!result?.ok) setCardError('悬浮窗口未能打开，请确认素材库状态后重试。')
        else useLibraryViewStore.getState().setDesktopAsset(focusAsset.id)
      }
    } catch { if (expectedScope === useLibraryViewStore.getState().scope) setCardError('悬浮窗口未能打开，请重试。') }
    finally { setOpeningCard(false) }
  }
  const saveDescription = async (caption: string, expected: string) => {
    if (!focusAsset) return false
    const expectedScope = scope
    try {
      const result = await getWorkspaceClient()?.updateAssetCaption(focusAsset.id, caption, expected)
      if (!result?.success) throw new Error('SAVE_FAILED')
      if (expectedScope !== useLibraryViewStore.getState().scope) return false
      await loadAssets();
      if (expectedScope !== useLibraryViewStore.getState().scope) return false
      useLibraryViewStore.getState().finishDescription(focusAsset.id, caption, expected)
      setCardError(''); return true
    } catch {
      if (expectedScope === useLibraryViewStore.getState().scope) { setCardError('描述未保存，可能已在其他窗口修改。取消编辑以载入最新内容后重试。'); await loadAssets() }
      return false
    }
  }
  useEffect(() => {
    const api = getWorkspaceClient()?.assetCard
    return api?.onChanged((context: AssetCardChangedEvent) => {
      void session.receive({ kind: 'card-metadata', context })
    })
  }, [session])
  const aiScope = libraryProjection.identity && libraryProjection.generation ? { libraryIdentity: libraryProjection.identity, generation: libraryProjection.generation } : null
  const refreshAi = () => { void Promise.all([loadAssets(), loadTags()]) }
  const cardPresentation = focusAsset ? {
    id: focusAsset.id, title: focusAsset.title, previewSrc: projectAssetLibraryCardDisplay(focusAsset).previewSrc,
    metadata: `${focusAsset.fileType || '图片'} · ${focusAsset.width || '—'} × ${focusAsset.height || '—'}`,
    tags: focusAsset.tags, caption: focusAsset.aiCaption || ''
  } : null
  const stepAsset = (offset: number) => {
    const index = discovery.matches.findIndex(match => match.asset.id === focusAsset?.id)
    const next = discovery.matches[index + offset]?.asset
    if (next) setSelectedAsset(next)
  }

  useEffect(()=>setQuickLookAsset(null),[scope])
  useEffect(()=>{if(view.mode==='focus'&&focusAsset&&!quickLookAsset)openQuick(focusAsset)},[view.mode,focusAsset?.id])
  const closeQuick=()=>{setQuickLookAsset(null);if(view.mode==='focus')view.setMode('library')}
  const focusedRow=quickLookAsset&&displayAssets.find(a=>a.id===quickLookAsset.id)
  const focused=focusedRow&&focusedRow.revision===quickLookAsset?.revision?focusedRow:quickLookAsset
  const focusItems=quickIds.map(id=>focused?.id===id?focused:displayAssets.find(a=>a.id===id)).filter((a):a is Asset=>Boolean(a))
  const analysisIds=bulkSelectedAssetIds.length?bulkSelectedAssetIds:selectedAsset?[selectedAsset.id]:[]
  const analysisTarget=analysisIds.length===1?batchContext.assets.get(analysisIds[0]):undefined
  const analysis=selectedAsset&&aiScope?<VisualAiPanel
    key={JSON.stringify([scope,selectedAsset.id,analysisIds,analysisTarget?.revision])}
    scope={aiScope} assetIds={analysisIds} target={analysisTarget}
    promptDraft={analysisTarget?view.prompts[analysisTarget.id]:undefined}
    onUsePrompt={analysisTarget?value=>{
      if (useLibraryViewStore.getState().scope===scope) view.setPrompt(analysisTarget.id,value)
    }:undefined}
    onChanged={refreshAi} onConfigure={()=>navigate(appPath('ai-console'))}/>:undefined
  const workspaceTools=selectedAsset&&aiScope?<ImageToolsPanel key={`tools:${scope}:${selectedAsset.id}`} revision={selectedAsset.revision} fileType={selectedAsset.fileType} scope={{...aiScope,assetId:selectedAsset.id}}/>:undefined
  const legacyDetails=selectedAsset?<AssetInspectorDrawer onSearchTag={searchTag} key={`${scope}:${selectedAsset.id}`} selectedAsset={selectedAsset} setSelectedAsset={setSelectedAsset} updateAssetCaption={updateAssetCaption} resetAssetCaptionEdited={resetAssetCaptionEdited} generateAiSuggestions={generateAiSuggestions} deleteAsset={deleteAsset} activeLibraryMode embedded workspaceTools={workspaceTools} onPreview={()=>openQuick(selectedAsset)} retainTriggerFocus/>:null
  const details=selectedAsset?<LibraryDetails findColor={findColor} ocrAssetIds={bulkSelectedAssetIds} analysis={analysis} libraryScope={libraryProjection.state==='ready'?{libraryIdentity:libraryProjection.identity!,generation:libraryProjection.generation!}:undefined} creativeSuggestion={creativeSuggestion?.assetId===selectedAsset.id?creativeSuggestion:undefined} onCreativeSuggestionHandled={()=>setCreativeSuggestion(undefined)} organize={setOrganizationIntent} key={`${scope}:${selectedAsset.id}`} asset={selectedAsset} close={()=>setSelectedAsset(null)} preview={()=>openQuick(selectedAsset)} editor={legacyDetails} tools={<>{workspaceTools}<AssetDeleteButton assetId={selectedAsset.id} deleteAsset={deleteAsset}/></>} addWork={()=>setWorkSetIntent({kind:'add',assetIds:[selectedAsset.id]})}/>:null
  const notebook=useMemo(()=>libraryNotebookSession({libraryIdentity:libraryProjection.identity||'',generation:libraryProjection.generation||''},()=> getWorkspaceClient()?.library),[scope,libraryProjection.identity,libraryProjection.generation])



  const work=focusAsset&&cardPresentation?view.desktopAssetId===focusAsset.id?<div className="lc-native-card-note"><p>正在桌面悬浮窗口中查看。</p><button onClick={()=>void popout()}>聚焦桌面卡片</button></div>:<AssetCardPanel key={`${scope}:${focusAsset.id}`} asset={cardPresentation}
    promptDraft={view.prompts[focusAsset.id]??''} onPromptDraft={value=>view.setPrompt(focusAsset.id,value)} onSaveDescription={saveDescription}
    descriptionDraft={view.descriptions[focusAsset.id]??{value:focusAsset.aiCaption||'',baseCaption:focusAsset.aiCaption||''}} onDescriptionDraft={value=>view.setDescription(focusAsset.id,value)}
    onClose={()=>changeMode('library')} onFocus={()=>openQuick(focusAsset)} onPopout={openingCard?undefined:()=>{void popout()}}
    onPrevious={discovery.matches.findIndex(m=>m.asset.id===focusAsset.id)>0?()=>stepAsset(-1):undefined}
    onNext={discovery.matches.findIndex(m=>m.asset.id===focusAsset.id)<discovery.matches.length-1?()=>stepAsset(1):undefined}
    toolsPanel={aiScope&&<ImageToolsPanel revision={focusAsset.revision} fileType={focusAsset.fileType} scope={{...aiScope,assetId:focusAsset.id}}/>}
    aiPanel={aiScope&&<VisualAiPanel scope={aiScope} assetIds={[focusAsset.id]} target={focusAsset} promptDraft={view.prompts[focusAsset.id]??''} onUsePrompt={value=>view.setPrompt(focusAsset.id,value)} onChanged={refreshAi} onConfigure={()=>navigate(appPath('ai-console'))}/>}
    onConfigureAi={()=>navigate(appPath('ai-console'))} error={cardError}/>:<p className="lc-empty">请先导入或选择一个素材。</p>
  return <>
    <LibraryCanvas assistantInspect={(asset,intent)=>{
      setQuickLookAsset(null)
      setReferencedAssets(old=>[...old.filter(a=>a.id!==asset.id),asset])
      setSelectedAsset(asset)
      if(intent.suggestion)setCreativeSuggestion(intent.suggestion)
      view.setMode('library')
      revealAsset()
    }} resume={resume} holdOrder={hostedSearch.holdOrder} locationNotice={locationError&&<div role="alert" className="gallery-notice">
      {locationError}<button onClick={session.dismissLocationError}>关闭定位提示</button>
    </div>} revealWorkAsset={reveal?.scope===scope?reveal.sequence:undefined} workSets={workSets} openWorkSet={setReferenceSet} editWorkSet={setWorkSetIntent} organization={organization} organize={setOrganizationIntent} addFiles={()=>libraryControlsRef.current?.addFiles()} key={scope} scope={scope} authority={libraryProjection} assets={displayAssets} matches={discovery.matches} tags={tags} selected={selectedAsset}
      pick={asset=>{if(asset)hostedSearch.holdOrder();setSelectedAsset(asset)}}
      openFocus={(asset,ids)=>{hostedSearch.holdOrder();openQuick(asset,ids)}}
      suggestedColor={suggestedColor} dismissColor={()=>setSuggestedColor(undefined)}
      smart={{open:smartOpen,close:()=>setSmartOpen(false),detach:detachSmart,coverage:hostedSearch.coverage,
        changed:id=>{if(searchOptions.smartFilter?.id===id)hostedSearch.reload()}}}
      browse={{hasUpdates:hostedSearch.hasUpdates,resultVersion:hostedSearch.resultVersion,site:filterSite,options:searchOptions,pauseExternalExample,ready:hostedSearch.ready,canceled:Boolean(hostedSearch.cancelNotice),error:hostedSearch.error,more:hostedSearch.hasMore,loadMore:hostedSearch.loadMore,
        restore:saved=>{
          useAssetStore.setState({searchQuery:saved.query,filterSite:saved.site,filterTag:'',activeTagSearchQueries:saved.tags})
          setSearchOptions(saved.options)
          hostedSearch.reload()
        }}}
      filtersActive={Boolean(searchOptions.color||searchOptions.example||searchOptions.fields||searchOptions.includePending)}
      includePending={searchOptions.includePending||searchOptions.fields?.includes('ai-tags')} submitSearch={hostedSearch.submit} searchBusy={hostedSearch.busy} searchFolder={setSearchFolderScope} searchMethodLabel={searchOptions.example?'以图查找':searchOptions.mode==='semantic'?'画面含义':searchOptions.mode==='hybrid'?'文字＋画面':'文字与标签'}
      searchControl={libraryProjection.state==='ready'&&<section aria-label="检索控件" className="retrieval-options">
        <SearchFilters key={scope} suggestedColor={suggestedColor} options={searchOptions} setOptions={editOptions} colors={hostedSearch.colors}/>
        <RetrievalSearchControls observeCoverage={hostedSearch.observeCoverage} assets={assets} key={'retrieval:'+scope} onStatus={setRetrievalFeedback} scope={{libraryIdentity:libraryProjection.identity!,generation:libraryProjection.generation!}} options={searchOptions} setOptions={editOptions} selectedIds={bulkSelectedAssetIds} selectedAsset={bulkSelectedAssetIds.length===1?displayAssets.find(a=>a.id===bulkSelectedAssetIds[0]):selectedAsset}/>
        <details><summary>文字索引维护</summary><p>索引由当前素材与有效分析重建，不删除素材、人工内容或保存结果。</p><button disabled={hostedSearch.busy} onClick={()=>void hostedSearch.rebuild()}>重建文字索引</button></details>
      </section>}
      searchStatus={libraryProjection.state==='ready'&&<section aria-label="检索状态" className="gallery-notice library-search-status">
        <span role="status">{hostedSearch.busy?'正在查询…':!hostedSearch.ready?'等待查询结果':
          hostedSearch.hasUpdates?`当前显示 ${hostedSearch.matches.length} 份，上次查询共 ${hostedSearch.total} 份`:
          `已显示 ${hostedSearch.matches.length}/${hostedSearch.total}`}</span>
        {(example?.grant||example?.assetId)&&<span className="example-source">
          {example.grant?'外部例图 · 仅本次':('库内例图 · '+(exampleTitle||'当前库中的图片'))} · {exampleRange}
          {exampleLimits.length>0?' · '+exampleLimits.join('、'):''}{searchQuery.trim()?' · 已保留搜索词，不用于相似度排序':''}
        </span>}
        {hostedSearch.index?.state!=='ready'&&<span>文字索引仍在准备</span>}
        {hostedSearch.coverage&&hostedSearch.lane!=='lexical-only'&&<span>图文覆盖 {hostedSearch.coverage.indexed}/{hostedSearch.coverage.total}</span>}
        {hostedSearch.cancelNotice&&<p>{hostedSearch.cancelNotice}</p>}
        {hostedSearch.ready&&hostedSearch.notice&&<p>{hostedSearch.notice}</p>}
        {hostedSearch.renewed&&<p>上次结果已到期，已重新查询并从第一页显示。</p>}
        {hostedSearch.hasUpdates&&<p>内容已更新，当前结果顺序保留；重新查询可更新排序。</p>}
        {hostedSearch.error&&<span role="alert">{hostedSearch.error}</span>}
        {retrievalFeedback.busy&&<span role="status">正在核对检索操作…</span>}
        {retrievalFeedback.error&&<span role="alert">{retrievalFeedback.error}</span>}
        <button ref={refreshSearch} disabled={hostedSearch.busy} onClick={hostedSearch.reload}>重新查询</button>
        {hostedSearch.similarity&&<SimilarityButton key={hostedSearch.similarity.pageId} source={hostedSearch.similarity} invalidate={hostedSearch.invalidateSimilarity} fallback={refreshSearch}/>}
        <button aria-haspopup="dialog" aria-label="智能筛选" onClick={()=>setSmartOpen(true)}>智能筛选</button>
        {searchOptions.smartFilter&&<button onClick={handleClearFilters} aria-label="退出智能筛选">
          {searchOptions.smartFilter.name} ×
        </button>}
        {hostedSearch.busy&&<button onClick={()=>{
          hostedSearch.cancel()
          pauseExternalExample()
        }}>取消查询</button>}
        {hostedSearch.hasMore&&<button disabled={hostedSearch.busy} onClick={()=>void hostedSearch.loadMore()}>加载更多搜索结果</button>}
      </section>}
      query={searchQuery} setQuery={query=>{detachSmart();setSearchQuery(query)}} tagQueries={activeTagSearchQueries} addTag={searchTag} removeTag={query=>{detachSmart();removeActiveTagSearchQuery(query)}} clearFilters={handleClearFilters}
      bulkIds={bulkSelectedAssetIds} toggleBulk={id=>{hostedSearch.holdOrder();toggleBulkSelectedAssetId(id)}}
      clearBulk={()=>{hostedSearch.holdOrder();clearBulkSelectedAssetIds()}} bulkAction={setBulkActionType} status={assetLoadStatus} error={assetLoadError} loaded={hasLoadedAssets} retry={refreshReadyLibrary}
      controls={<>{libraryError&&<div role="alert" className="lc-notice">{libraryError}<button onClick={()=>void refreshReadyLibrary()}>重新检查</button></div>}<ActiveLibraryControls ref={libraryControlsRef} projection={libraryProjection} onAuthorityWillChange={authorityWillChange} onAuthorityReady={async()=>{await refreshReadyLibrary();hostedSearch.reload()}} onAuthorityChangeComplete={()=>session.refresh('authority-change')} refreshProjection={refreshLibraryState}/></>}
      details={details} work={work} workMode={view.mode==='card'} showWork={()=>changeMode('card')} showAll={()=>view.setMode('library')} register={registerCardTrigger}/>
    {focused&&libraryProjection.state==='ready'&&createPortal(<LibraryFocus error={locationError} dismiss={session.dismissLocationError} key={scope} asset={focused} items={focusItems} unavailable={!focusedRow} expectedRevision={focusedRow?.revision} workSets={workSets}
      selectFrame={setId=>{
        if(!focused.revision||focused.revision!==focusedRow?.revision)return
        closeQuick()
        if(setId){setRecoveredMediaAsset(focused.id);setReferenceSet(setId)}
        else setWorkSetIntent({kind:'add',assetIds:[focused.id],expectedSources:[{assetId:focused.id,revision:focused.revision}]})
      }} change={id=>{const a=displayAssets.find(a=>a.id===id);if(a)setQuickLookAsset(a)}} close={closeQuick} notebook={notebook} details={<LibraryDetails findColor={hex=>{closeQuick();findColor(hex)}} libraryScope={libraryProjection.state==='ready'?{libraryIdentity:libraryProjection.identity!,generation:libraryProjection.generation!}:undefined} organize={setOrganizationIntent} key={focused.id} asset={focused} focus editor={<button onClick={()=>{closeQuick();setSelectedAsset(focused)}}>在侧栏编辑与分析</button>}/>}/>,document.body)}
    {referenceSet&&workSets.catalog&&<WorkSetReferenceView shown={batchContext.shown} key={scope+referenceSet} id={referenceSet} initialMediaAssetId={recoveredMediaAsset} model={workSets} assets={displayAssets} close={()=>{setReferenceSet(null);setRecoveredMediaAsset(null)}} preview={openQuick} locate={asset=>{setSelectedAsset(asset);view.setMode('library');revealAsset()}}/>}
    {workSetIntent&&!workSets.catalog&&<div className="work-intent-pending" role="status">{workSets.error||'正在读取工作集…'}<button onClick={()=>void workSets.refresh()}>重试</button><button onClick={()=>setWorkSetIntent(null)}>取消</button></div>}
    {workSetIntent&&workSets.catalog&&<WorkSetModal key={scope+JSON.stringify(workSetIntent)} model={workSets} intent={workSetIntent} assets={displayAssets} close={()=>setWorkSetIntent(null)}/>}
    {organizationIntent&&<OrganizationModal key={'organization:'+scope+JSON.stringify(organizationIntent)} context={batchContext} model={organization} intent={organizationIntent} close={()=>setOrganizationIntent(null)}/>}
    {bulkActionType && libraryProjection.state === 'ready' &&
      <BulkActionModal key={'bulk:'+scope} action={bulkActionType} ids={bulkSelectedAssetIds} context={batchContext}
        close={()=>setBulkActionType(null)}/>}
  </>
}
