import React,{useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {X} from 'lucide-react'
import {type SimilarityReview,type SimilarityReviewRequest} from '../../../../shared/contracts/retrieval-workspace.contract'
import {useUIStore} from '../../../stores/ui.store'
import type {Asset} from '../../../stores/asset.store'
import {requireWorkspaceClient} from '../../../workspace-client'
import {LibraryMedia} from './LibraryMedia'
import './similarity-review.css'

type Source=Omit<SimilarityReviewRequest,'requestId'> & {spaceId:string;assets:Asset[]}
type State={kind:'loading'}|{kind:'failed';retry:boolean}|{kind:'ready';result:SimilarityReview}

function checkPage(value:SimilarityReview,source:Source) {
  const ids=new Set(source.assets.map(a=>a.id))
  const recommendations=new Set<string>(), grouped=new Set<string>()
  if(value.spaceId!==source.spaceId || !Number.isInteger(value.compared) || value.compared<0 || value.compared>ids.size)
    throw Error('RETRIEVAL_REVIEW_EXPIRED')
  for(const {id,relatedId,similarity} of value.recommendations){
    if(!ids.has(id)||!ids.has(relatedId)||id===relatedId||recommendations.has(id)||
        !Number.isFinite(similarity)||similarity<value.related||similarity>1)throw Error('RETRIEVAL_REVIEW_EXPIRED')
    recommendations.add(id)
  }
  for(const group of value.groups){
    if(group.length<2)throw Error('RETRIEVAL_REVIEW_EXPIRED')
    for(const id of group){
      if(!recommendations.has(id)||grouped.has(id))throw Error('RETRIEVAL_REVIEW_EXPIRED')
      grouped.add(id)
    }
  }
  if(recommendations.size>value.compared)throw Error('RETRIEVAL_REVIEW_EXPIRED')
  return value
}

function Results({result,assets}:{result:SimilarityReview;assets:Asset[]}){
  const [grouped,setGrouped]=useState(false)
  const [item,setItem]=useState(0), [group,setGroup]=useState(0)
  const {recommendations,groups,compared,related,group:groupLimit}=result
  const byId=new Map(assets.map((a,i)=>[a.id,{asset:a,label:(i+1)+' · '+a.title}]))
  const pair=recommendations[item]
  const ids=grouped?groups[group]:pair?[pair.id,pair.relatedId]:[]
  return <>
    <p role="status">首批 {assets.length} 份中有 {compared} 份可比较。{compared<assets.length&&'没有可用向量的素材未参与。'}</p>
    {compared<2?<p>至少两张图片准备好后才能查看相似推荐。可在查找方式中检查图文覆盖。</p>:
      !pair?<p>这批图片中没有达到推荐条件的图片对。</p>:<>
        <div className="similarity-switch">
          <button aria-pressed={!grouped} onClick={()=>setGrouped(false)}>相似推荐</button>
          <button aria-pressed={grouped} onClick={()=>setGrouped(true)}>相似分组</button>
        </div>
        {grouped?(groups.length===1?<p>第 1 组 · {groups[0].length} 份</p>:groups.length?<label>选择分组
          <select aria-label="查看相似分组" value={group} onChange={e=>setGroup(Number(e.target.value))}>
            {groups.map((list,i)=><option key={list[0]} value={i}>第 {i+1} 组 · {list.length} 份 · {byId.get(list[0])!.asset.title}</option>)}
          </select>
        </label>:<p>未找到符合分组条件的图片。</p>):<label>从一张图看相似作品
          <select aria-label="查看推荐的素材" value={item} onChange={e=>setItem(Number(e.target.value))}>
            {recommendations.map(({id},i)=><option key={id} value={i}>{byId.get(id)!.label}</option>)}
          </select>
        </label>}
        <div className="similarity-images" aria-live="polite">
          {ids?.map(id=>{
            const {asset,label}=byId.get(id)!
            return <figure key={id}>
              <div><LibraryMedia asset={asset}/></div>
              <figcaption title={label}>{label}</figcaption>
              <small title={asset.aiCaption||asset.fileName}>{asset.aiCaption||asset.fileName}</small>
            </figure>
          })}
        </div>
        <p className="similarity-detail">{grouped?
          <>按原排名依次取组首，与它的余弦相似度至少 {groupLimit.toFixed(2)} 的未分组图片归入同组。</>:
          <>余弦相似度 {pair.similarity.toFixed(3)} · 推荐最相近的一张，最低相似度 {related.toFixed(2)}。</>}
        </p>
      </>}
  </>
}

export default function SimilarityButton({source,invalidate,fallback,hold}:{
  source:Source
  hold:(open:boolean)=>void
  invalidate:(error:unknown)=>void
  fallback:React.RefObject<HTMLButtonElement>
}){
  const theme=useUIStore(s=>s.theme)
  const [state,setState]=useState<State|null>(null)
  const active=useRef<string>(), dialog=useRef<HTMLDialogElement>(null)
  const trigger=useRef<HTMLButtonElement>(null),done=useRef<HTMLButtonElement>(null)
  const {pageId,search}=source
  const client=requireWorkspaceClient().retrieval
  const cancel=()=>{
    const id=active.current
    active.current=undefined
    if(id)void client.cancel(search,id).catch(()=>{})
  }
  useLayoutEffect(()=>cancel,[pageId])
  const visible=state!==null
  useLayoutEffect(()=>{
    if(!visible)return
    const surface=dialog.current!, prior=trigger.current
    surface.showModal()
    hold(true)
    return ()=>{
      hold(false)
      surface.close()
      prior?.focus({preventScroll:true})
      queueMicrotask(()=>{
        if(!prior?.isConnected&&document.activeElement===document.body)fallback.current?.focus({preventScroll:true})
      })
    }
  },[visible])
  const close=()=>{cancel();setState(null)}
  const read=async()=>{
    if(active.current)return
    const requestId=crypto.randomUUID()
    active.current=requestId
    done.current?.focus()
    setState({kind:'loading'})
    try{
      const result=await client.reviewSimilarity({pageId,search,requestId})
      if(active.current===requestId)setState({kind:'ready',result:checkPage(result,source)})
    }catch(error){
      if(active.current!==requestId)return
      if(/RETRIEVAL_(QUERY_IMAGE_EXPIRED|SMART_FILTER_(CONFLICT|PAUSED|UNAVAILABLE)|SPACE_CHANGED|REVIEW_SOURCE_CHANGED)/.test(String(error)))
        invalidate(error)
      else setState({kind:'failed',retry:/BUDGET|MEMORY|BUSY/.test(String(error))})
    }finally{if(active.current===requestId)active.current=undefined}
  }
  return <>
    <button ref={trigger} aria-haspopup="dialog" onClick={()=>void read()}>探索相似</button>
    {state&&createPortal(<div className={'gallery-design minimal-prototype organization-dialog-root '+(theme==='dark'?'dark':'')}>
      <dialog ref={dialog} className="organization-modal similarity-review glass" aria-label="相似推荐与分组"
        onCancel={e=>{e.preventDefault();close()}} onKeyDown={e=>e.stopPropagation()}>
        <header><h2>相似推荐与分组</h2><button ref={done} className="icon" aria-label="关闭相似推荐" onClick={close}><X size={16} aria-hidden="true"/></button></header>
        <p className="similarity-detail">仅查看当前图文空间的结果，保留列表原顺序和勾选。</p>
        {state.kind==='loading'?<p role="status">正在核对图片版本与图文覆盖…</p>:state.kind==='failed'?<>
          <p role="alert">{state.retry?'本机可用资源不足或正忙，请稍后重试。':'无法核对这批结果，请关闭并重新查询。'}</p>
          {state.retry&&<button onClick={()=>void read()}>重试相似推荐</button>}
        </>:<Results result={state.result} assets={source.assets}/>}
      </dialog>
    </div>,document.body)}
  </>
}
