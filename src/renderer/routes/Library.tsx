import BasicAnalysisPanel from '../components/asset/BasicAnalysisPanel'
import BackgroundAnalysisPanel from '../components/asset/BackgroundAnalysisPanel'
import TagBatchPanel from '../components/asset/TagBatchPanel'
import IndependentTagIntentPanel from '../components/asset/IndependentTagIntentPanel'
import ExportDialog from '../components/library/canvas/ExportDialog'
import { getWorkspaceClient } from '../workspace-client'
import {appPath} from '../../shared/workflows/app-navigation.workflow'
import { takeRecoveredNavigation } from '../workspace-drafts'
import AssetDeleteButton from '../components/asset/AssetDeleteButton'
import {useLibraryOrganization} from '../components/library/canvas/useLibraryOrganization'
import {OrganizationModal,type OrganizationIntent} from '../components/library/canvas/OrganizationModal'
import {libraryNotebookSession} from '../components/library/canvas/notebook-session'
import {LibraryDetails} from '../components/library/canvas/LibraryDetails'
import { LibraryCanvas } from '../components/library/canvas/LibraryCanvas'
import { AssetNotes } from '../components/library/canvas/AssetNotes'
import ImageToolsPanel from '../components/asset/ImageToolsPanel'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { RefreshCw, ScanSearch } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import VisualAiPanel from '../components/asset/VisualAiPanel'
import { useLibraryViewStore } from '../stores/library-view.store'
import type { AssistantSuggestion } from '../../shared/contracts/assistant.contract'
import { useAssetStore, mapSearchAsset, type Asset } from '../stores/asset.store'
import { useSettingsStore } from '../stores/settings.store'
import {readCanvasSession} from '../components/library/canvas/canvas-session'
import {searchesSuggestions} from '../components/library/canvas/smart-filter-view'
import { useHostAssetSearch,type SearchOptions } from '../components/library/canvas/useHostAssetSearch'
import SearchFilters from '../components/library/canvas/SearchFilters'
import SimilarityButton from '../components/library/canvas/SimilarityReview'
import RetrievalSearchControls from '../components/library/canvas/RetrievalSearchControls'
import { useAssetWorkspaceSession } from '../asset-workspace-session.context'

// Presentational & panel components
import AssetEditor from '../components/asset/AssetEditor'
import BulkActionModal from '../components/library/BulkActionModal'
import ActiveLibraryControls, {type ActiveLibraryControlActions} from '../components/library/ActiveLibraryControls'

export default function Library() {
  const navigate = useNavigate()
  const view = useLibraryViewStore()
  const [libraryError,setLibraryError]=useState('')
  const [retrievalFeedback,setRetrievalFeedback]=useState({busy:false,error:''})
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
    addBulkSelectedAssetIds,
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
  const [noteAsset,setNoteAsset]=useState<Asset|null>(null)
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
  const resetRevision = useRef(session.getSnapshot().reset?.revision ?? 0)
  useEffect(() => {
    const update = () => {
      const next = session.getSnapshot()
      setLibraryError(next.error)
      if (next.reset && next.reset.revision !== resetRevision.current) {
        resetRevision.current = next.reset.revision
        if (next.reset.kind === 'revoked') { setBulkActionType(null) }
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
  const [searchOptions,setSearchOptions]=useState<SearchOptions>(()=>resume?.history[resume.cursor]?.bookmark?.options??{mode:'auto'})
  const [searchFolderScope,setSearchFolderScope]=useState<import('../../shared/contracts/asset-search.contract').AssetSearchScope>({}),[referencedAssets,setReferencedAssets]=useState<Asset[]>([])
  const detachSmart=()=>setSearchOptions(previous=>previous.smartFilter?{...previous,smartFilter:undefined}:previous)
  const searchTag=(query:string)=>{detachSmart();addActiveTagSearchQuery(query)}
  const editOptions=(options:SearchOptions)=>setSearchOptions({...options,smartFilter:undefined})
  useEffect(()=>{
    setSmartOpen(false)
    setSuggestedColor(undefined)
    setSearchOptions(resume?.history[resume.cursor]?.bookmark?.options??{mode:'auto'})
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
    setSearchOptions({mode:'auto'})
    setSearchQuery('')
    setFilterSite('')
    setFilterTag('')
    clearActiveTagSearchQueries()
  }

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
  const [creativeSuggestion,setCreativeSuggestion]=useState<AssistantSuggestion>()
  useEffect(()=>{setReferencedAssets([]);setCreativeSuggestion(undefined)},[scope])
  useEffect(()=>{if(!selectedAsset||(creativeSuggestion&&creativeSuggestion.assetId!==selectedAsset.id))setCreativeSuggestion(undefined)},[selectedAsset?.id])
  useEffect(()=>{let live=true
    if(libraryProjection.state!=='ready')return
    const current={libraryIdentity:libraryProjection.identity!,generation:libraryProjection.generation!},known=new Set(assets.map(a=>a.id))
    const ids=[...new Set([...bulkSelectedAssetIds,...(selectedAsset?[selectedAsset.id]:[]),...(organization.snapshot?.folders??[]).flatMap(f=>f.assetIds.slice(0,3))])].filter(id=>!known.has(id)).slice(0,5000+bulkSelectedAssetIds.length)
    void(async()=>{const fetched:Asset[]=[];for(let offset=0;offset<ids.length;offset+=100){const rows=await getWorkspaceClient()!.readSearchAssets({...current,ids:ids.slice(offset,offset+100)});if(!live)return;fetched.push(...rows.map(a=>mapSearchAsset(a,current)))}if(live)setReferencedAssets(fetched)})().catch(()=>{if(live)setLibraryError('部分引用素材暂不可读，请刷新重试。')})
    return()=>{live=false}
  },[scope,organization.snapshot,assets,bulkSelectedAssetIds,selectedAsset?.id])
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
  useEffect(() => {
    let live=true
    const receive = () => {
      if (libraryProjection.state !== 'ready' || !hasLoadedAssets) return
      const recovered = takeRecoveredNavigation(libraryProjection.identity!)
      if (!recovered) return
      if (recovered.kind === 'smart-filter') { setSmartOpen(true); return }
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
        if(recovered.kind==='creative-prompt'||recovered.kind==='creative-idea'){revealAsset()}
        if(recovered.kind==='notebook'){revealAsset();setNoteAsset(asset)}
      })().catch(()=>{if(live)setLibraryError('草稿对应的素材暂不可读；草稿仍保留在本机，请重试。')})
    }
    window.addEventListener('workspace-recovered-draft', receive); receive()
    return () => {live=false;window.removeEventListener('workspace-recovered-draft', receive)}
  }, [libraryProjection.identity, libraryProjection.generation, hasLoadedAssets])
  const [reveal,setReveal]=useState<{scope:string;sequence:number}>()
  const revealAsset=()=>setReveal(last=>({scope,sequence:(last?.sequence??0)+1}))
  const [organizationIntent,setOrganizationIntent]=useState<OrganizationIntent|null>(null)
  const [exportIds,setExportIds]=useState<string[]|null>(null)
  useEffect(()=>{setOrganizationIntent(null);setBulkActionType(null);setExportIds(null)},[scope])
  const authorityWillChange = () => setLibraryError('')
  const aiScope = libraryProjection.identity && libraryProjection.generation ? { libraryIdentity: libraryProjection.identity, generation: libraryProjection.generation } : null
  const refreshAi = () => { void Promise.all([loadAssets(), loadTags()]) }
  useEffect(()=>setNoteAsset(null),[scope])
  const noteSource=noteAsset&&displayAssets.find(a=>a.id===noteAsset.id)
  const analysisIds=bulkSelectedAssetIds.length?bulkSelectedAssetIds:selectedAsset?[selectedAsset.id]:[]
  const analysisTarget=analysisIds.length===1?batchContext.assets.get(analysisIds[0]):undefined
  const analysis=selectedAsset&&aiScope&&selectedAsset.fileType!=='mp4'?(notes:React.ReactNode)=><VisualAiPanel
    key={JSON.stringify([scope,selectedAsset.id,analysisIds,analysisTarget?.revision])}
    scope={aiScope} assetIds={analysisIds} inspectedId={selectedAsset.id} target={analysisTarget}
    promptDraft={analysisTarget?view.prompts[analysisTarget.id]:undefined}
    onUsePrompt={analysisTarget?value=>{
      if (useLibraryViewStore.getState().scope===scope) view.setPrompt(analysisTarget.id,value)
    }:undefined}
    onChanged={refreshAi} onConfigure={()=>navigate(appPath('ai-console'))}>{notes}</VisualAiPanel>:undefined
  const workspaceTools=selectedAsset&&aiScope?<ImageToolsPanel key={`tools:${scope}:${selectedAsset.id}`} revision={selectedAsset.revision} fileType={selectedAsset.fileType} scope={{...aiScope,assetId:selectedAsset.id}}/>:undefined
  const notebook=useMemo(()=>libraryNotebookSession({libraryIdentity:libraryProjection.identity||'',generation:libraryProjection.generation||''},()=> getWorkspaceClient()?.library),[scope,libraryProjection.identity,libraryProjection.generation])



  const details=(openLarge:()=>void)=>selectedAsset?<LibraryDetails exportAsset={()=>setExportIds([selectedAsset.id])} findColor={findColor} ocrAssetIds={analysisIds} analysis={analysis} libraryScope={libraryProjection.state==='ready'?{libraryIdentity:libraryProjection.identity!,generation:libraryProjection.generation!}:undefined} creativeSuggestion={creativeSuggestion?.assetId===selectedAsset.id?creativeSuggestion:undefined} onCreativeSuggestionHandled={()=>setCreativeSuggestion(undefined)} organize={setOrganizationIntent} key={`${scope}:${selectedAsset.id}`} asset={selectedAsset} close={()=>setSelectedAsset(null)} openNotes={()=>setNoteAsset(selectedAsset)} editor={suggestions=><><AssetEditor asset={selectedAsset} suggestions={suggestions} onSearchTag={searchTag} updateAssetCaption={updateAssetCaption} resetAssetCaptionEdited={resetAssetCaptionEdited}/>
      {aiScope&&selectedAsset.fileType!=='mp4'&&<BasicAnalysisPanel scope={aiScope} assetIds={analysisIds} onChanged={refreshAi} onConfigure={()=>navigate(appPath('ai-console'))}/>}</>}
    tools={<>{workspaceTools}
      {aiScope&&selectedAsset.fileType!=='mp4'&&<>
        <IndependentTagIntentPanel scope={aiScope} assetId={selectedAsset.id}/>
        <TagBatchPanel scope={aiScope} assetIds={analysisIds} onChanged={refreshAi}/>
        <BackgroundAnalysisPanel scope={aiScope} assetId={selectedAsset.id}/>
      </>}<AssetDeleteButton assetId={selectedAsset.id} deleteAsset={deleteAsset}/></>} openLarge={openLarge}/>:null
  const partial=hostedSearch.coverage&&hostedSearch.lane!=='lexical-only'&&hostedSearch.coverage.indexed<hostedSearch.coverage.total
  const searchNotes=[
    (example?.grant||example?.assetId)&&<p key="example" className="example-source">
      {example.grant?'外部例图 · 仅本次':('库内例图 · '+(exampleTitle||'当前库中的图片'))} · {exampleRange}
      {exampleLimits.length>0?' · '+exampleLimits.join('、'):''}{searchQuery.trim()?' · 已保留搜索词，不用于相似度排序':''}</p>,
    hostedSearch.index?.state!=='ready'&&<p key="index">文字索引仍在准备</p>,
    partial&&<p key="coverage">图文覆盖 {hostedSearch.coverage!.indexed}/{hostedSearch.coverage!.total}，其余图片暂时只按文字查找</p>,
    hostedSearch.cancelNotice&&<p key="cancel">{hostedSearch.cancelNotice}</p>,
    hostedSearch.ready&&hostedSearch.notice&&<p key="notice">{hostedSearch.notice}</p>,
    hostedSearch.nearest&&hostedSearch.matches.length>0&&<p key="nearest">没有明确匹配，以下是画面最接近的素材</p>,
    hostedSearch.renewed&&<p key="renewed">上次结果已到期，已重新查询并从第一页显示。</p>,
    hostedSearch.hasUpdates&&<p key="updates">内容已更新，当前结果顺序保留；重新查询可更新排序。</p>,
    hostedSearch.error&&<p key="error" role="alert">{hostedSearch.error}</p>,
    retrievalFeedback.error&&<p key="feedback" role="alert">{retrievalFeedback.error}</p>,
  ].filter(Boolean)
  return <>
    <LibraryCanvas exportAssets={setExportIds} assistantInspect={(asset,intent)=>{
      setReferencedAssets(old=>[...old.filter(a=>a.id!==asset.id),asset])
      setSelectedAsset(asset)
      if(intent.suggestion)setCreativeSuggestion(intent.suggestion)
      revealAsset()
    }} total={hostedSearch.ready?hostedSearch.total:undefined} resume={resume} holdOrder={hostedSearch.holdOrder} revealAsset={reveal?.scope===scope?reveal.sequence:undefined} organization={organization} organize={setOrganizationIntent} addFiles={()=>libraryControlsRef.current?.addFiles()} key={scope} scope={scope} authority={libraryProjection} assets={displayAssets} matches={discovery.matches} tags={tags} selected={selectedAsset}
      pick={asset=>{if(asset)hostedSearch.holdOrder();setSelectedAsset(asset)}}
      suggestedColor={suggestedColor} dismissColor={()=>setSuggestedColor(undefined)}
      smart={{open:smartOpen,show:()=>setSmartOpen(true),close:()=>setSmartOpen(false),detach:detachSmart,coverage:hostedSearch.coverage,
        changed:id=>{if(searchOptions.smartFilter?.id===id)hostedSearch.reload()}}}
      browse={{waking:hostedSearch.waking,showNearest:hostedSearch.showNearest,hasUpdates:hostedSearch.hasUpdates,resultVersion:hostedSearch.resultVersion,site:filterSite,options:searchOptions,ready:hostedSearch.ready,canceled:Boolean(hostedSearch.cancelNotice),error:hostedSearch.error,more:hostedSearch.hasMore,loadMore:hostedSearch.loadMore,
        restore:saved=>{
          useAssetStore.setState({searchQuery:saved.query,filterSite:saved.site,filterTag:'',activeTagSearchQueries:saved.tags})
          setSearchOptions(saved.options)
          hostedSearch.reload()
        }}}
      filtersActive={Boolean(searchOptions.color||searchOptions.example||searchOptions.fields||searchOptions.includePending===false)}
      includePending={searchesSuggestions(searchOptions)} submitSearch={hostedSearch.submit} searchBusy={hostedSearch.busy} searchFolder={setSearchFolderScope} searchMethodLabel={searchOptions.example?'以图查找':searchOptions.mode==='semantic'?'画面含义':searchOptions.mode==='hybrid'?'文字＋画面':searchOptions.mode==='lexical'?'文字与标签':'自动'}
      searchControl={libraryProjection.state==='ready'&&<section aria-label="检索控件" className="retrieval-options">
        <SearchFilters key={scope} suggestedColor={suggestedColor} options={searchOptions} setOptions={editOptions} colors={hostedSearch.colors}/>
        <RetrievalSearchControls observeCoverage={hostedSearch.observeCoverage} assets={assets} key={'retrieval:'+scope} onStatus={setRetrievalFeedback} scope={{libraryIdentity:libraryProjection.identity!,generation:libraryProjection.generation!}} options={searchOptions} setOptions={editOptions} selectedIds={bulkSelectedAssetIds} selectedAsset={bulkSelectedAssetIds.length===1?displayAssets.find(a=>a.id===bulkSelectedAssetIds[0]):selectedAsset}/>
        <details><summary>文字索引维护</summary><p>索引由当前素材与有效分析重建，不删除素材、人工内容或保存结果。</p><button disabled={hostedSearch.busy} onClick={()=>void hostedSearch.rebuild()}>重建文字索引</button></details>
      </section>}
      searchStatus={libraryProjection.state==='ready'&&<section aria-label="检索状态" className="library-search-status">
        <span role="status">{hostedSearch.busy?'正在查询…':!hostedSearch.ready?'等待查询结果':
          hostedSearch.hasUpdates?`当前显示 ${hostedSearch.matches.length} 份，上次查询共 ${hostedSearch.total} 份`:
          `已显示 ${hostedSearch.matches.length}/${hostedSearch.total}`}</span>
        {retrievalFeedback.busy&&<span role="status">正在核对检索操作…</span>}
        {hostedSearch.busy&&<button onClick={()=>{
          hostedSearch.cancel()
          pauseExternalExample()
        }}>取消查询</button>}
        {hostedSearch.hasMore&&<button disabled={hostedSearch.busy} onClick={()=>void hostedSearch.loadMore()}>加载更多搜索结果</button>}
        {hostedSearch.similarity&&<SimilarityButton key={hostedSearch.similarity.pageId} source={hostedSearch.similarity} invalidate={hostedSearch.invalidateSimilarity} fallback={refreshSearch}/>}
        <button className="icon" ref={refreshSearch} aria-label="重新查询" title="重新查询" disabled={hostedSearch.busy} onClick={hostedSearch.reload}><RefreshCw/></button>
        <button className="icon" aria-haspopup="dialog" aria-label="智能筛选" title="把当前查找存成智能筛选" onClick={()=>setSmartOpen(true)}><ScanSearch/></button>
        {searchOptions.smartFilter&&<button onClick={handleClearFilters} aria-label="退出智能筛选">{searchOptions.smartFilter.name} ×</button>}
        {searchNotes.length>0&&<div className="search-notes">{searchNotes}</div>}
      </section>}
      query={searchQuery} setQuery={query=>{detachSmart();setSearchQuery(query)}} tagQueries={activeTagSearchQueries} addTag={searchTag} removeTag={query=>{detachSmart();removeActiveTagSearchQuery(query)}} clearFilters={handleClearFilters}
      bulkIds={bulkSelectedAssetIds} toggleBulk={id=>{hostedSearch.holdOrder();toggleBulkSelectedAssetId(id)}} addBulk={ids=>{hostedSearch.holdOrder();addBulkSelectedAssetIds(ids)}}
      clearBulk={()=>{hostedSearch.holdOrder();clearBulkSelectedAssetIds()}} bulkAction={setBulkActionType} status={assetLoadStatus} error={assetLoadError} loaded={hasLoadedAssets} retry={refreshReadyLibrary}
      controls={<>{libraryError&&<div role="alert" className="lc-notice">{libraryError}<button onClick={()=>void refreshReadyLibrary()}>重新检查</button></div>}<ActiveLibraryControls ref={libraryControlsRef} projection={libraryProjection} onAuthorityWillChange={authorityWillChange} onAuthorityReady={async()=>{await refreshReadyLibrary();hostedSearch.reload()}} onAuthorityChangeComplete={()=>session.refresh('authority-change')} refreshProjection={refreshLibraryState}/></>}
      details={details} register={registerCardTrigger}/>
    {noteAsset&&libraryProjection.state==='ready'&&createPortal(<AssetNotes key={scope+noteAsset.id} asset={noteAsset} current={noteSource??undefined} scope={aiScope!} notebook={notebook} close={()=>setNoteAsset(null)}/>,document.body)}
    {exportIds&&aiScope&&<div className="gallery-design organization-dialog-root"><ExportDialog scope={aiScope} ids={exportIds} assets={new Map([...assets,...displayAssets].map(asset=>[asset.id,asset]))} close={()=>setExportIds(null)}/></div>}
    {organizationIntent&&<OrganizationModal key={'organization:'+scope+JSON.stringify(organizationIntent)} context={batchContext} model={organization} intent={organizationIntent} close={()=>setOrganizationIntent(null)}/>}
    {bulkActionType && libraryProjection.state === 'ready' &&
      <BulkActionModal key={'bulk:'+scope} action={bulkActionType} ids={bulkSelectedAssetIds} context={batchContext}
        close={()=>setBulkActionType(null)}/>}
  </>
}
