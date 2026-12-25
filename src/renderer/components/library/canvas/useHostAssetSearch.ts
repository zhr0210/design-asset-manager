import { useEffect, useRef, useState } from 'react'
import {SIMILARITY_LIMIT,canSearchByImage} from '../../../../shared/contracts/retrieval-workspace.contract'
import {searchesSuggestions} from './smart-filter-view'
import { getWorkspaceClient, requireWorkspaceClient } from '../../../workspace-client'
import { mapSearchAsset, type Asset } from '../../../stores/asset.store'
import type { AssetSearchIndexStatus, AssetSearchPage, AssetSearchRequest,AssetColorCoverage,AssetSearchScope } from '../../../../shared/contracts/asset-search.contract'
import {refreshAssetDiscoveryMatch,type AssetDiscoveryMatch} from '../../../../shared/workflows/asset-discovery.workflow'
import type { ActiveLibraryHostProjection } from '../../../../shared/contracts/active-library.contract'
import type {AssetSemanticSearchRequest,AssetSemanticSearchPage,RetrievalCoverage} from '../../../../shared/contracts/retrieval-workspace.contract'
/** `auto` adds pictures that match the meaning whenever the image index can answer, and is plain text search otherwise. */
export type SearchMode='auto'|'lexical'|'semantic'|'hybrid'
export interface SearchOptions extends AssetSearchScope {smartFilter?:{id:string;revision:number;name:string};mode:SearchMode;includePending?:boolean;sort?:AssetSearchRequest['sort'];example?:{assetId?:string;revision?:string;grant?:string};color?:AssetSearchRequest['color'];fields?:AssetSearchRequest['fields']}

function textSearchDelay(previous:string,query:string){
  if(!query.trim())return 0
  const before=Array.from(previous),after=Array.from(query)
  let start=0,end=0
  while(start<after.length&&after[start]===before[start])start++
  while(end<after.length-start&&end<before.length-start&&after.at(-1-end)===before.at(-1-end))end++
  return after.length-start-end>1?0:70
}

function imageResponseUnavailable(request:AssetSearchRequest|AssetSemanticSearchRequest,page:AssetSearchPage|AssetSemanticSearchPage){
  return 'mode' in request&&request.mode==='image'&&(!('mode' in page)||page.mode!=='image'||!canSearchByImage(page.coverage))
}

export function useHostAssetSearch(authority: ActiveLibraryHostProjection, query: string, site: string,
  tags: string[], sourceChange: readonly Asset[],options:SearchOptions={mode:'auto'},
  recoverExample?:(example:NonNullable<SearchOptions['example']>,action:'restore'|'pause')=>void) {
  const [matches,setMatches]=useState<AssetDiscoveryMatch<Asset>[]>([]),[index,setIndex]=useState<AssetSearchIndexStatus|null>(null)
  const [total,setTotal]=useState(0),[cursor,setCursor]=useState<string|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const [coverage,setCoverage]=useState<RetrievalCoverage|null>(null),[notice,setNotice]=useState<string|null>(null),[lane,setLane]=useState('lexical-only')
  const [colors,setColors]=useState<AssetColorCoverage|null>(null),[hasUpdates,setHasUpdates]=useState(false)
  const [acceptedKey,setAcceptedKey]=useState('')
  const [renewed,setRenewed]=useState(false)
  const [similarity,setSimilarity]=useState<{pageId:string;search:AssetSemanticSearchRequest;spaceId:string;assets:Asset[]}|null>(null)
  const [resultVersion,setResultVersion]=useState(0)
  const expiredKey=useRef('')
  const matchesRef=useRef(matches);matchesRef.current=matches
  const [cancelNotice,setCancelNotice]=useState('')
  const connected=useRef(true),connectionEpoch=useRef(0),pendingFirstPage=useRef(false)
  const cancelMessage=()=>accepted.current?'查询已取消，已有结果保留。':'查询已取消。'
  const [refresh,setRefresh]=useState(0), epoch=useRef(0), current=useRef<AssetSearchRequest|AssetSemanticSearchRequest|null>(null),canceled=useRef(-1),lastScope=useRef('')
  const accepted=useRef<AssetSearchRequest|AssetSemanticSearchRequest|null>(null)
  const depth=useRef({key:'',count:0}),refreshedAt=useRef(0)
  const [held,hold]=useState(false)
  const pendingSearch=useRef<null|(()=>void)>(null)
  const queryTimer=useRef<ReturnType<typeof setTimeout>|null>(null)
  const resultKey=(conditions:SearchOptions)=>JSON.stringify([authority.identity,authority.generation,query,site,tags,conditions])
  const key=resultKey(options)
  const [nearestKey,setNearestKey]=useState(''),nearest=nearestKey===key
  const interacted=useRef(0)
  const restoring=useRef('')
  const returnable=Boolean(recoverExample&&options.example&&!options.smartFilter&&accepted.current&&
    acceptedKey===resultKey({...options,example:undefined}))
  const accept=(page:Awaited<ReturnType<ReturnType<typeof requireWorkspaceClient>['searchAssetsPage']>>|AssetSemanticSearchPage)=>{
    setCancelNotice('');setIndex(page.index);setTotal(page.total);setCursor(page.nextCursor);setColors(page.colors??null)
    setRetryAt('retryAfterMs' in page&&page.retryAfterMs?{after:page.retryAfterMs}:null)
    if('coverage' in page){setCoverage(page.coverage);setNotice(page.notice);setLane(page.mode)}else{setNotice(null);setCoverage(null);setLane('lexical-only')}
  }
  const discardResults=()=>{
    accepted.current=null
    setSimilarity(null)
    setAcceptedKey('')
    setMatches([])
    setCursor(null)
    setTotal(0)
    setCoverage(null)
    setColors(null)
    setNotice(null)
    setCancelNotice('')
    setLane('lexical-only')
    setHasUpdates(false)
    setRenewed(false)
  }
  const imageSearchReady=useRef(false)
  useEffect(()=>{
    imageSearchReady.current=false
    if(authority.state!=='ready'||!authority.identity||!authority.generation)return
    const scope={libraryIdentity:authority.identity,generation:authority.generation},api=getWorkspaceClient()?.retrieval
    let live=true,timer:ReturnType<typeof setTimeout>|undefined
    const check=()=>{void api?.coverage(scope).then(value=>{if(live)imageSearchReady.current=canSearchByImage(value)},()=>{})
      .finally(()=>{if(live)timer=setTimeout(check,imageSearchReady.current?60000:5000)})}
    check()
    return()=>{live=false;clearTimeout(timer)}
  },[authority.state,authority.identity,authority.generation])
  const [retryAt,setRetryAt]=useState<{after:number}|null>(null)
  useEffect(()=>{
    if(!retryAt)return
    const seq=epoch.current,touched=interacted.current
    // Only a list nobody has started using may be replaced on its own.
    const timer=setTimeout(()=>{if(seq===epoch.current&&touched===interacted.current&&connected.current)setRefresh(value=>value+1)},retryAt.after)
    return()=>clearTimeout(timer)
  },[retryAt])
  const serving=useRef<{scope:string;generation:number;unavailable:boolean}|null>(null)
  const unavailable='搜索模型不可用，请改用文字查找。'
  const discardSwitchedSpace=(message='搜索模型已切换，请重试。')=>{
    epoch.current++
    if(queryTimer.current!==null)clearTimeout(queryTimer.current)
    pendingSearch.current=null
    pendingFirstPage.current=false
    current.current=null
    discardResults()
    setBusy(false)
    setError(message)
  }
  const observeCoverage=(value:RetrievalCoverage)=>{
    const scope=JSON.stringify([authority.identity,authority.generation])
    const prior=serving.current?.scope===scope?serving.current.generation:-1
    const generation=value.servingGeneration??0
    if(generation<prior)return
    const revoked=value.spaces?.find(row=>row.spaceId===value.spaceId)?.runnerAvailable===false
    serving.current={scope,generation,unavailable:revoked}
    if(!coverage||!accepted.current||!('mode' in accepted.current))return
    if((generation>(coverage.servingGeneration??0)||revoked)&&lane!=='lexical-only'){
      if(current.current&&current.current!==accepted.current)discardResults()
      else discardSwitchedSpace(revoked?unavailable:undefined)
    }
    else if(coverage.indexed!==value.indexed||coverage.total!==value.total||coverage.indexGeneration!==value.indexGeneration){
      if(value.state!=='building')setHasUpdates(true)
    }
  }
  const obsolete=(page:AssetSearchPage|AssetSemanticSearchPage)=>{
    if(!('coverage' in page)||page.mode==='lexical-only')return false
    const scope=JSON.stringify([authority.identity,authority.generation])
    if(serving.current?.scope!==scope)return false
    const generation=page.coverage.servingGeneration??0
    if(generation>serving.current.generation||generation===serving.current.generation&&!serving.current.unavailable)return false
    discardSwitchedSpace(serving.current.unavailable?unavailable:undefined)
    return true
  }
  const reportFailure=(error:unknown,request:AssetSearchRequest)=>{
    if('mode' in request&&String(error).includes('RETRIEVAL_SPACE_CHANGED')){
      discardSwitchedSpace(searchError(error))
      return
    }
    if('mode' in request&&request.mode==='image'&&!request.smartFilter){
      const message=searchError(error)
      if(returnable&&accepted.current&&options.example){
        restoring.current=acceptedKey
        recoverExample?.(options.example,'restore')
        setError('以图查找不可用，已保留此前的查询结果。'+message)
        return
      }
      discardResults()
      if(options.example?.grant&&String(error).includes('RETRIEVAL_QUERY_IMAGE_EXPIRED'))
        recoverExample?.(options.example,'pause')
      setError('以图查找不可用。'+message)
      return
    }
    if(request.smartFilter)discardResults()
    setError(searchError(error,Boolean(request.smartFilter)))
  }
  useEffect(()=>{
    const api=getWorkspaceClient()
    connected.current=api?.connectionState?.().connected??true
    return api?.onConnectionChanged?.(state=>{
      if(connected.current===state.connected)return
      connected.current=state.connected
      connectionEpoch.current++
      if(!state.connected){
        setSimilarity(null)
        if(canceled.current===epoch.current)setCancelNotice(cancelMessage())
        epoch.current++
        if(queryTimer.current!==null)clearTimeout(queryTimer.current)
        pendingSearch.current=null
        queryTimer.current=null
        setBusy(false)
        return
      }
      if(pendingFirstPage.current)setRefresh(value=>value+1)
    })
  },[])
  useEffect(()=>{
    const seq=++epoch.current
    setCancelNotice('')
    pendingFirstPage.current=false
    if(authority.state!=='ready'||!authority.identity||!authority.generation){
      current.current=null;discardResults();setIndex(null);setError('');setBusy(false);return
    }
    if(restoring.current){
      const retain=restoring.current===key&&acceptedKey===key&&accepted.current
      restoring.current=''
      if(retain){current.current=accepted.current;setBusy(false);return}
    }
    if(acceptedKey!==key&&!returnable)discardResults()
    setRenewed(expiredKey.current===key)
    expiredKey.current=''
    if(options.example&&!options.example.assetId&&!options.example.grant){
      current.current=null;setBusy(false);setError('上次查找的外部图片需要重新选择。选择图片或清除条件后继续。')
      return
    }
    const scopeKey=JSON.stringify([authority.identity,authority.generation])
    if(lastScope.current!==scopeKey){lastScope.current=scopeKey;accepted.current=null;setMatches([]);setCursor(null);setColors(null);setCoverage(null);setIndex(null);setTotal(0)}
    const dated=options.sort&&options.sort!=='relevance'
    const mode=options.mode==='auto'?query.trim()&&!dated&&imageSearchReady.current?'hybrid':'lexical':options.mode
    const lexical:AssetSearchRequest={...(options.smartFilter?{smartFilter:{id:options.smartFilter.id,revision:options.smartFilter.revision}}:{}),
      libraryIdentity:authority.identity,generation:authority.generation,query,
      sourceSiteId:site||undefined,folderId:options.folderId,aiFolderId:options.aiFolderId,untagged:options.untagged,unclassified:options.unclassified,mediaType:options.mediaType,
      sort:(mode==='lexical')&&!options.example?options.sort:undefined,tagQueries:tags,
      tagScope:searchesSuggestions(options)?'includes-pending':'confirmed-only',color:options.color,fields:options.fields,limit:80}
    const request:AssetSearchRequest|AssetSemanticSearchRequest=options.example||mode!=='lexical'&&query.trim()?{...lexical,
      mode:options.example?'image':nearest?'semantic':mode as 'semantic'|'hybrid',...(nearest?{nearest}:{}),queryId:crypto.randomUUID(),imageAssetId:options.example?.assetId,imageRevision:options.example?.revision,externalGrant:options.example?.grant}:lexical
    const beforeInteraction=interacted.current
    const typed=current.current?.query??''
    const delay='mode' in request&&typed!==query?180:textSearchDelay(typed,query)
    current.current=request
    pendingFirstPage.current=true
    if(!connected.current){setBusy(false);setError('连接已中断，正在重新连接。');return}
    setBusy(true);setError('')
    const run=()=>{
      if(pendingSearch.current!==run)return
      clearTimeout(timer)
      pendingSearch.current=null
      queryTimer.current=null
      if(seq!==epoch.current||canceled.current===seq)return
      const reload=depth.current.key===key&&acceptedKey===key?depth.current.count:0
      depth.current={key:'',count:0}
      const ask=(cursor?:string):Promise<AssetSearchPage|AssetSemanticSearchPage>=>{
        return 'mode' in request?requireWorkspaceClient().retrieval.query(cursor?{...request,cursor}:request)
          :requireWorkspaceClient().searchAssetsPage(cursor?{...request,cursor}:request)
      }
      // An automatic refresh keeps the pages already on screen until all of them can be replaced together.
      const load=async()=>{
        let page=await ask()
        const {matches}=page,first=page
        while(reload>matches.length&&page.nextCursor&&seq===epoch.current&&canceled.current!==seq&&!imageResponseUnavailable(request,page)){
          page=await ask(page.nextCursor)
          matches.push(...page.matches)
        }
        return {...page,matches,...('similarityPageId' in first?{similarityPageId:first.similarityPageId}:{})} as typeof page
      }
      void load().then((page:AssetSearchPage|AssetSemanticSearchPage)=>{
        if(seq!==epoch.current||canceled.current===seq)return
        if(obsolete(page))return
        if(imageResponseUnavailable(request,page)){
          reportFailure(Error(request.smartFilter?'RETRIEVAL_SMART_FILTER_UNAVAILABLE':'RETRIEVAL_NOT_QUALIFIED'),request)
          return
        }
        const textFallback=lane!=='lexical-only'&&'mode' in page&&page.mode==='lexical-only'
        const sameOrderSource=lane==='lexical-only'||('coverage' in page&&coverage?.spaceId&&
          (page.mode===lane||textFallback)&&page.coverage.spaceId===coverage.spaceId&&
          page.coverage.servingGeneration===coverage.servingGeneration&&page.coverage.indexed>0&&
          !page.coverage.spaces?.some(space=>space.spaceId===coverage.spaceId&&!space.runnerAvailable))
        if(beforeInteraction!==interacted.current&&accepted.current&&acceptedKey===key&&sameOrderSource){
          current.current=accepted.current
          if(textFallback)setNotice('本次重查只能按文字查找，仍显示上次图文结果。')
          setHasUpdates(true)
          return
        }
        accepted.current=request;setHasUpdates(false);setAcceptedKey(key);if(!reload)setResultVersion(value=>value+1)
        const results=page.matches.map(m=>({asset:mapSearchAsset(m.asset,request),explanation:m.explanation}))
        setMatches(results)
        setSimilarity('mode' in request && 'coverage' in page && page.mode!=='lexical-only' && page.similarityPageId && page.coverage.spaceId
          ?{pageId:page.similarityPageId,spaceId:page.coverage.spaceId,search:request,assets:results.slice(0,SIMILARITY_LIMIT).map(m=>m.asset)}
          :null)
        accept(page)
      },e=>{
        if(seq!==epoch.current||canceled.current===seq)return
        // The library changed while its pages were being read: keep the list and read it again.
        if(reload&&String(e).includes('ASSET_SEARCH_CURSOR_EXPIRED'))setHasUpdates(true)
        else reportFailure(e,request)
      })
        .finally(()=>{if(seq===epoch.current){pendingFirstPage.current=false;setBusy(false);if(canceled.current===seq)setCancelNotice(cancelMessage())}})
    }
    const timer=setTimeout(run,delay)
    pendingSearch.current=run
    queryTimer.current=timer
    return()=>{clearTimeout(timer);if(pendingSearch.current===run)pendingSearch.current=null;if(queryTimer.current===timer)queryTimer.current=null;const active=current.current
      if(active&&'mode' in active&&active.queryId)void requireWorkspaceClient().retrieval.cancel(active,active.queryId).catch(()=>{});epoch.current++}
  },[key,authority.state,refresh,nearest])
  // Reconcile visible rows immediately, then coalesce inventory updates into a fresh query.
  useEffect(()=>{
    const request=accepted.current,connection=connectionEpoch.current,ids=matchesRef.current.map(m=>m.asset.id)
    if(!request)return
    const reference='mode' in request&&request.mode==='image'?request.imageAssetId:undefined
    if(reference&&!ids.includes(reference))ids.unshift(reference)
    let valid=true
    const stillCurrent=()=>valid&&connected.current&&connection===connectionEpoch.current&&accepted.current===request
    void(async()=>{
      if(request.smartFilter){
        const response=await requireWorkspaceClient().library.smartFilters({
          libraryIdentity:request.libraryIdentity,generation:request.generation
        })
        if(!stillCurrent())return
        if(!response?.success)throw Error('SMART_FILTER_CHECK_FAILED')
        const filter=response.value.filters.find(item=>item.id===request.smartFilter!.id)
        if(!filter||filter.revision!==request.smartFilter.revision)throw Error('smart-filter-conflict')
        if(filter.problem||!filter.criteria)throw Error('smart-filter-paused')
      }
      if(!ids.length){
        if(sourceChange.length || total){setCancelNotice('');setHasUpdates(true)}
        return
      }
      const fresh=new Map<string,Asset>()
      for(let start=0;start<ids.length;start+=100){
        const rows=await requireWorkspaceClient().readSearchAssets({libraryIdentity:request.libraryIdentity,generation:request.generation,ids:ids.slice(start,start+100)})
        if(!stillCurrent())return
        for(const row of rows)fresh.set(row.id,mapSearchAsset(row,request))
      }
      if(!stillCurrent())return
      if(reference&&'mode' in request){
        const source=fresh.get(reference)
        if(!source||request.imageRevision&&source.revision!==request.imageRevision)
          throw Error('RETRIEVAL_QUERY_IMAGE_EXPIRED')
      }
      const refreshed=new Map<string,AssetDiscoveryMatch<Asset>>()
      const requested=new Set(ids)
      for(const match of matchesRef.current){
        const asset=fresh.get(match.asset.id)
        if(!asset || asset.revision!==match.asset.revision || asset.thumbnailPath!==match.asset.thumbnailPath)continue
        const current=refreshAssetDiscoveryMatch(match,asset,request)
        if(current)refreshed.set(asset.id,current)
      }
      setSimilarity(page=>page && page.search===request && page.assets.every(a=>refreshed.has(a.id))
        ?{...page,assets:page.assets.map(a=>refreshed.get(a.id)!.asset)}:null)
      setMatches(old=>old.flatMap(match=>requested.has(match.asset.id)?refreshed.get(match.asset.id)??[]:match))
      // The inventory may finish after a fast empty query. Only a complete,
      // identical inventory can confirm every member without rerunning search.
      const sameInventory=!('mode' in request)&&!request.query.trim()&&!request.smartFilter&&
        !request.folderId&&!request.unclassified&&!request.color&&!cursor&&total<=request.limit&&
        refreshed.size===total&&sourceChange.length===total&&sourceChange.every((asset,i)=>
          asset.id===ids[i]&&refreshed.get(asset.id)?.asset.revision===asset.revision)
      if(!sameInventory){setCancelNotice('');setHasUpdates(true)}
    })().catch(error=>{
      if(!stillCurrent())return
      if(request.smartFilter||reference)reportFailure(error,request)
      else setError('更新失败，已保留原结果。')
    })
    return()=>{valid=false}
  },[sourceChange])
  const loadMore=async()=>{
    if(!connected.current||busy||acceptedKey!==key||!cursor||!accepted.current)return
    const seq=++epoch.current,request=accepted.current
    current.current=request
    setCancelNotice('');setBusy(true);setError('')
    try{
      const page=await ('mode' in request?requireWorkspaceClient().retrieval.query({...request,cursor}):requireWorkspaceClient().searchAssetsPage({...request,cursor}))
      if(seq!==epoch.current||canceled.current===seq||accepted.current!==request)return
      if(obsolete(page))return
      if(imageResponseUnavailable(request,page))
        throw Error(request.smartFilter?'RETRIEVAL_SMART_FILTER_UNAVAILABLE':'RETRIEVAL_NOT_QUALIFIED')
      setMatches(old=>[...new Map([...old,...page.matches.map(m=>({asset:mapSearchAsset(m.asset,request),explanation:m.explanation}))].map(m=>[m.asset.id,m])).values()])
      accept(page)
    }catch(error){
      if(seq!==epoch.current||canceled.current===seq||accepted.current!==request)return
      if(String(error).includes('ASSET_SEARCH_CURSOR_EXPIRED')){
        if('mode' in request){
          discardResults()
          setError('搜索结果已过期，请重试。')
          return
        }
        expiredKey.current=key
        setCursor(null)
        setRefresh(v=>v+1)
      }else reportFailure(error,request)
    }
    finally{if(seq===epoch.current){setBusy(false);if(canceled.current===seq)setCancelNotice(cancelMessage())}}
  }
  useEffect(()=>{
    if(!hasUpdates||held||busy||error||cancelNotice||acceptedKey!==key||!connected.current)return
    const timer=setTimeout(()=>{
      depth.current={key,count:matchesRef.current.length}
      refreshedAt.current=Date.now()
      setRefresh(value=>value+1)
    },Math.max(250,refreshedAt.current+4000-Date.now()))
    return()=>clearTimeout(timer)
  },[hasUpdates,held,busy,error,cancelNotice,acceptedKey,key,sourceChange])
  const rebuild=async()=>{
    if(busy||authority.state!=='ready')return
    const seq=epoch.current;setBusy(true);setError('')
    try{const state=await requireWorkspaceClient().rebuildSearchIndex();if(seq!==epoch.current)return;setIndex(state);setRefresh(v=>v+1)}
    catch{if(seq===epoch.current)setError('文字索引重建未完成，已有结果与素材保留。请重新读取状态。')}
    finally{if(seq===epoch.current)setBusy(false)}
  }
  const cancel=()=>{const request=current.current;if(!request)return
    const seq=epoch.current;canceled.current=seq;pendingFirstPage.current=false
    if(queryTimer.current!==null){pendingSearch.current=null;clearTimeout(queryTimer.current);queryTimer.current=null;setBusy(false);setCancelNotice(cancelMessage());return}
    if(!('mode' in request)||!request.queryId){setBusy(false);setCancelNotice('查询已取消。');return}
    setCancelNotice('正在停止搜索…')
    void requireWorkspaceClient().retrieval.cancel(request,request.queryId).catch(e=>{if(seq===epoch.current)setError(searchError(e))})}
  const invalidateSimilarity=(error:unknown)=>{
    if(!similarity || similarity.search!==accepted.current)return
    discardSwitchedSpace(searchError(error,Boolean(similarity.search.smartFilter)))
    if(options.example?.grant && String(error).includes('RETRIEVAL_QUERY_IMAGE_EXPIRED'))
      recoverExample?.(options.example,'pause')
  }
  const ready=acceptedKey===key&&authority.state==='ready'
  const canShowNearest=ready&&!busy&&!total&&!nearest&&(lane==='hybrid'||lane==='semantic')&&!options.smartFilter
  return {waking:ready&&Boolean(retryAt)&&!error&&!cancelNotice,nearest:nearest&&ready,showNearest:canShowNearest?()=>setNearestKey(key):undefined,invalidateSimilarity,hold,similarity:ready&&!busy&&!error?similarity:null,resultVersion,observeCoverage,holdOrder:()=>{interacted.current++},matches:ready?matches:[],ready,index,total:ready?total:0,busy,error,coverage,colors,hasUpdates,renewed,notice,cancelNotice,lane,submit:()=>{if(pendingSearch.current)pendingSearch.current();else if(cancelNotice&&!busy)setRefresh(v=>v+1)},hasMore:ready&&Boolean(cursor),loadMore,rebuild,cancel,reload:()=>setRefresh(v=>v+1)}
}
function searchError(error:unknown,smart=false){const message=error instanceof Error?error.message:String(error)
  const reasons:Record<string,string>={
    'smart-filter-paused':'搜索条件已变化，请检查已保存的搜索。',
    'smart-filter-conflict':'智能筛选已修改或删除，请重新打开。',
    RETRIEVAL_SMART_FILTER_CONFLICT:'智能筛选已修改或删除，请重新打开。',
    RETRIEVAL_SMART_FILTER_PAUSED:'搜索条件已变化，请检查已保存的搜索。',
    RETRIEVAL_SMART_FILTER_UNAVAILABLE:'暂时无法按画面查找，已暂停筛选。',
    RETRIEVAL_QUERY_TOO_LONG:'请缩短搜索词后再试。',
    RETRIEVAL_NOT_QUALIFIED:'模型暂不可用，请改用文字查找。',
    RETRIEVAL_QUERY_IMAGE_EXPIRED:'示例图授权已到期或资料库已切换，请重新选择一张图片。',
    RETRIEVAL_IMAGE_UNSUPPORTED:'不支持这张图片，请换一张。',
    RETRIEVAL_REVIEW_SOURCE_CHANGED:'图片或筛选范围已变化，请重试。',
    RETRIEVAL_SPACE_CHANGED:'搜索模型已变化，请重试。',
    LOCAL_MODEL_CHANGED:'请在「AI 与模型」重新验证搜索模型。',
    AI_MEMORY_WAIT:'设备繁忙，请稍后重试。'}
  return Object.entries(reasons).find(([code])=>message.includes(code))?.[1]??(smart?'无法读取已保存的搜索，请重试或退出筛选。':'搜索未完成，请重试。')
}
