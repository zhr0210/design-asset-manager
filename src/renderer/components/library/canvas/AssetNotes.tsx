import React,{useEffect,useRef,useState} from 'react'
import type {Asset} from '../../../stores/asset.store'
import {useUIStore} from '../../../stores/ui.store'
import {workspaceMediaUrl} from '../../../workspace-client'
import {focusMediaPrefix} from '../../../../shared/contracts/focus-media.contract'
import type {OrganizationScope} from '../../../../shared/contracts/library-organization.contract'
import {NotebookDialog,type NotebookAdapter} from '../../gallery/NotebookDialog'
import {LibraryMedia,controlledPreview} from './LibraryMedia'

export function sourceUrl(scope:OrganizationScope,asset:Asset){
  return asset.revision ? workspaceMediaUrl(focusMediaPrefix+
    [scope.libraryIdentity,scope.generation,asset.id,asset.revision].map(encodeURIComponent).join('/')) : undefined
}

export function AssetNotes({asset,current,scope,notebook,close,notice}:{
  asset:Asset;notice?:string;current:Asset|undefined;scope:OrganizationScope;notebook:NotebookAdapter;close:()=>void
}){
  const theme=useUIStore(s=>s.theme)
  const blocked=!current||current.revision!==asset.revision?'素材暂不可用或已改变，请关闭笔记后重新检查。':undefined
  return <div className={`gallery-design minimal-prototype notebook-surface ${theme==='dark'?'dark':''}`}>
    <NotebookDialog notice={notice} close={close} notebook={notebook} blocked={blocked}
      asset={{id:asset.id,title:asset.title,src:controlledPreview(asset),kind:'image',pixelLabel:'预览像素 1:1',
        originalSrc:blocked?undefined:sourceUrl(scope,asset)}}
      media={onLoad=><LibraryMedia asset={asset} onLoad={onLoad}/>}/>
  </div>
}

export function InspectorVideo({asset,scope,autoPlay}:{asset:Asset;scope:OrganizationScope;autoPlay?:boolean}){
  const original=sourceUrl(scope,asset)
  const player=useRef<HTMLVideoElement>(null)
  const [failed,setFailed]=useState(false)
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
  return <div className="inspector-video-player">
    {original&&!failed?
      <video controls muted autoPlay={autoPlay} poster={controlledPreview(asset)} ref={player} src={original} preload="metadata" aria-label="播放库内原视频" onError={()=>setFailed(true)}/>:
      <div className="inspector-video-failure">
        <LibraryMedia asset={asset}/>
        <p role="alert">原视频暂时无法播放。这里仅显示预览图。</p>
        {original&&<button onClick={()=>setFailed(false)}>重试播放</button>}
      </div>}
  </div>
}
