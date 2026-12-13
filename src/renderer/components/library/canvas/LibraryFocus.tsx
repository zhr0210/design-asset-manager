import React,{useEffect,useRef,useState} from 'react'
import type { Asset } from '../../../stores/asset.store'
import { useUIStore } from '../../../stores/ui.store'
import { workspaceMediaUrl } from '../../../workspace-client'
import { focusMediaPrefix } from '../../../../shared/contracts/focus-media.contract'
import { FocusView, type NotebookAdapter } from '../../gallery/FocusView'
import { LibraryMedia, controlledPreview } from './LibraryMedia'
import type { GalleryAsset } from '../../gallery/types'
import type { WorkSetModel } from './useWorkSets'

export function toGalleryAsset(asset: Asset): GalleryAsset {
  return {id:asset.id,title:asset.title,src:controlledPreview(asset),pixelLabel:'预览像素 1:1',kind:/^(mp4|webm|mov)$/i.test(asset.fileType)?'video':'image'}
}

interface Props {
  error?:string
  dismiss?:()=>void
  asset:Asset
  unavailable?:boolean
  expectedRevision?:string
  items:Asset[]
  workSets:WorkSetModel
  selectFrame:(setId?:string)=>void
  change:(id:string)=>void
  close:()=>void
  details:React.ReactNode
  notebook:NotebookAdapter
}

function FocusVideo({asset,workSets,selectFrame,original}:{original?:string}&Pick<Props,'asset'|'workSets'|'selectFrame'>){
  const player=useRef<HTMLVideoElement>(null)
  const [failed,setFailed]=useState(false)
  const sets=workSets.catalog?.sets.filter(s=>s.assetIds.includes(asset.id)&&!s.unavailableIds.includes(asset.id))
  useEffect(()=>{
    const video=player.current
    const pause=()=>video?.pause()
    window.addEventListener('blur',pause)
    document.addEventListener('visibilitychange',pause)
    return ()=>{
      pause()
      window.removeEventListener('blur',pause)
      document.removeEventListener('visibilitychange',pause)
    }
  },[failed,original])
  return <div className="focus-video-player">
    {original&&!failed?
      <video controls muted ref={player} src={original} preload="metadata" aria-label="播放库内原视频" onError={()=>setFailed(true)}/>:
      <div className="focus-video-failure">
        <LibraryMedia asset={asset}/>
        <p role="alert">原视频暂时无法播放。这里仅显示受控预览，仍可核对已保存的参考帧。</p>
        {original&&<button onClick={()=>setFailed(false)}>重试播放</button>}
      </div>}
    <section aria-label="视频参考帧">
      <span>选择工作集以核对参考帧、位置和备注</span>
      {sets?.map(set=><button key={set.id} onClick={()=>selectFrame(set.id)}>查看参考帧 · {set.name}</button>)}
      {asset.revision&&<button onClick={()=>selectFrame()}>加入工作集选帧</button>}
    </section>
  </div>
}

export function LibraryFocus(props:Props) {
  const {asset,items,workSets,selectFrame,change,close,details,notebook,expectedRevision}=props
  const theme=useUIStore(s=>s.theme)
  const {libraryIdentity,generation}=workSets.scope
  const changed=props.unavailable||expectedRevision!==asset.revision
  const blocked=changed?'素材暂不可用或版本已变化。已保留当前输入，请退出并重新核对素材。':undefined
  const originalSrc=asset.revision&&!changed
    ?workspaceMediaUrl(focusMediaPrefix+[libraryIdentity,generation,asset.id,asset.revision].map(encodeURIComponent).join('/'))
    :undefined
  const current={...toGalleryAsset(asset),originalSrc}
  return <div className={`gallery-design minimal-prototype formal-focus-surface ${theme==='dark'?'dark':''}`} data-testid="asset-quick-look" data-view-mode="focus" data-mode-phase="idle">
    <FocusView overlay={props.error&&<div role="alert" className="focus-window-notice">{props.error}<button onClick={props.dismiss}>关闭定位提示</button></div>}
      asset={current} items={items.map(toGalleryAsset)} change={change} close={close} blocked={blocked}
      details={blocked?<p role="alert">{blocked}</p>:details} notebook={notebook}
      video={blocked?null:<FocusVideo key={asset.id} asset={asset} original={originalSrc} workSets={workSets} selectFrame={selectFrame}/>}
      media={onLoad=><LibraryMedia key={asset.id} asset={asset} onLoad={onLoad}/>}/>
  </div>
}
