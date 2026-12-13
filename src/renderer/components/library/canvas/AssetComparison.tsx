import React, {useLayoutEffect, useRef, useState} from 'react'
import {Check, Link2, Minus, Plus, X} from 'lucide-react'
import type {Asset} from '../../../stores/asset.store'
import type {WorkSetSource} from '../../../../shared/contracts/work-set.contract'
import {LibraryMedia} from './LibraryMedia'
import './asset-comparison.css'

type Slot = 0|1
type View = {scale:number;x:number;y:number}
const fit:View={scale:1,x:50,y:50}
const clamp=(x:number)=>Math.max(0,Math.min(100,x))
const caption=(a:Asset)=>a.aiCaptionIsUserEdited&&a.aiCaption?a.aiCaption:a.title
type Props={
  selection:Asset[]
  assets:ReadonlyMap<string,Asset>
  shown:ReadonlySet<string>
  ready:boolean
  close():void
  add(sources:WorkSetSource[]):void
}

export function AssetComparison({selection,assets,shown,ready,close,add}:Props){
  const dialog=useRef<HTMLDialogElement>(null)
  const rail=useRef<HTMLOListElement>(null)
  const [slots,setSlots]=useState<[number,number]>([0,1])
  const [target,setTarget]=useState<Slot>(0)
  const [single,setSingle]=useState(false)
  const [linked,setLinked]=useState(true)
  const [views,setViews]=useState<[View,View]>([fit,fit])
  const [included,setIncluded]=useState(()=>new Set(selection.map(a=>a.id)))
  const drag=useRef<{slot:Slot;start:View;x:number;y:number;width:number;height:number}|null>(null)
  const status=selection.map(a=>{
    const actual=assets.get(a.id)
    if(!actual)return '素材暂不可用'
    if(!a.revision||a.revision!==actual.revision)return '来源版本已变化'
    return ''
  })
  const hidden=selection.filter(a=>!shown.has(a.id)).length
  const review=selection.some((a,i)=>included.has(a.id)&&status[i])
  const canAdd=ready&&included.size>0&&included.size<=200&&!review
  const save=()=>{
    if(canAdd)add(selection.filter(a=>included.has(a.id)).map(a=>({assetId:a.id,revision:a.revision!})))
  }
  useLayoutEffect(()=>{
    const el=dialog.current!
    const previous=document.activeElement as HTMLElement|null
    el.showModal()
    return ()=>{
      el.close()
      if(previous?.isConnected)previous.focus({preventScroll:true})
    }
  },[])
  useLayoutEffect(()=>{
    const list=rail.current
    const item=list?.children[slots[target]]
    if(!list||!item)return
    const active=document.activeElement
    if(active&&list.contains(active)){
      item.querySelector<HTMLElement>(active instanceof HTMLInputElement?'input':'button')?.focus({preventScroll:true})
    }
    const bounds=list.getBoundingClientRect(),rect=item.getBoundingClientRect()
    if(rect.left<bounds.left)list.scrollLeft-=bounds.left-rect.left+3
    else if(rect.right>bounds.right)list.scrollLeft+=rect.right-bounds.right+3
  },[slots,target])
  const select=(i:number)=>{
    const next:[number,number]=[...slots]
    const other=target===0?1:0
    if(next[other]===i)next[other]=next[target]
    next[target]=i
    setSlots(next)
  }
  const change=(i:Slot,view:View)=>{
    if(linked)setViews([view,view])
    else setViews(old=>i===0?[view,old[1]]:[old[0],view])
  }
  const zoom=(step:number)=>{
    const view=views[target],scale=Math.max(1,Math.min(8,view.scale+step))
    change(target,scale===1?fit:{...view,scale})
  }
  const keyboard=(e:React.KeyboardEvent)=>{
    if(e.altKey||e.metaKey||e.ctrlKey||e.nativeEvent.isComposing)return
    const view=views[target]
    if(e.shiftKey&&e.key.startsWith('Arrow')&&view.scale>1){
      const x=e.key==='ArrowRight'?10:e.key==='ArrowLeft'?-10:0
      const y=e.key==='ArrowDown'?10:e.key==='ArrowUp'?-10:0
      change(target,{...view,x:clamp(view.x+x),y:clamp(view.y+y)})
    }else if(e.key==='+'||e.key==='=')zoom(.5)
    else if(e.key==='-')zoom(-.5)
    else if(e.key==='0')change(target,fit)
    else if(e.key==='1'||e.key==='2')setTarget(e.key==='1'?0:1)
    else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
      const n=selection.length
      select((slots[target]+(e.key==='ArrowLeft'?-1:1)+n)%n)
    }else return
    e.preventDefault()
    e.stopPropagation()
  }
  return <dialog ref={dialog} aria-label="比较已选素材" className="asset-comparison"
    onCancel={e=>{e.preventDefault();close()}} onKeyDown={keyboard}>
    <header>
      <h2>比较 · {selection.length} 份</h2>
      {hidden>0&&<span>当前未显示 {hidden} 份</span>}
      <button onClick={()=>setSingle(!single)}>{single?'并排查看':'单图切换'}</button>
      <button aria-pressed={linked} onClick={()=>{
        if(!linked)setViews([views[target],views[target]])
        setLinked(!linked)
      }}><Link2 aria-hidden="true" size={15}/>联动缩放</button>
      <button aria-label="缩小" disabled={views[target].scale<=1} onClick={()=>zoom(-.5)}><Minus aria-hidden="true" size={16}/></button>
      <button aria-label="放大" disabled={views[target].scale>=8} onClick={()=>zoom(.5)}><Plus aria-hidden="true" size={16}/></button>
      <button onClick={()=>change(target,fit)}>适合窗口</button>
      <button aria-label="退出比较" onClick={close}><X aria-hidden="true" size={18}/></button>
    </header>
    <div className="comparison-stage">
      {([0,1] as const).map(slot=>{
        if(single&&slot!==target)return null
        const i=slots[slot],asset=selection[i],view=views[slot]
        return <section key={slot} role="group" aria-label={`比较位 ${slot+1} · ${caption(asset)}`} data-current={target===slot}>
          <div className="comparison-heading">
            <button aria-label={`替换第 ${slot+1} 位`} aria-pressed={target===slot} onClick={()=>setTarget(slot)}>
              {target===slot&&<Check aria-hidden="true" size={13}/>}第 {slot+1} 位
            </button>
            <strong title={caption(asset)}>{i+1} · {caption(asset)}</strong>
            <output>{view.scale*100}%</output>
          </div>
          <div className="comparison-image" data-zoomed={view.scale>1}
            onPointerDown={event=>{
              setTarget(slot)
              if(view.scale===1||event.button!==0)return
              const box=event.currentTarget.querySelector('img')
              if(!box)return
              event.currentTarget.setPointerCapture(event.pointerId)
              drag.current={slot,start:view,x:event.clientX,y:event.clientY,width:box.clientWidth,height:box.clientHeight}
            }}
            onLostPointerCapture={()=>{drag.current=null}}
            onPointerMove={event=>{
              const d=drag.current
              if(!d||d.slot!==slot||!event.currentTarget.hasPointerCapture(event.pointerId))return
              const {scale,x,y}=d.start
              change(slot,{scale,x:clamp(x+(d.x-event.clientX)*100/(d.width*(scale-1))),
                y:clamp(y+(d.y-event.clientY)*100/(d.height*(scale-1)))})
            }}
            style={{'--image-ratio':(asset.width||1)/(asset.height||1),'--scale':view.scale,
              '--origin':view.x+'% '+view.y+'%'} as React.CSSProperties}>
            {status[i]?<span role="alert">{status[i]}</span>:<LibraryMedia key={asset.id} asset={asset} onLoad={image=>{
              if(image.naturalHeight)image.style.setProperty('--image-ratio',String(image.naturalWidth/image.naturalHeight))
            }}/>}
          </div>
        </section>
      })}
    </div>
    <div className="comparison-actions">
      <span role="status">替换第 {target+1} 位 · 当前为候选 {slots[target]+1} · {linked?'同步缩放':'独立缩放'}</span>
      <small>1 / 2 选位　← → 切图　+ − 缩放　0 复位　拖动或 Shift + 方向键平移</small>
    </div>
    <ol ref={rail} aria-label="按原选择顺序排列的候选">
      {selection.map((asset,i)=><li key={asset.id}>
        <button aria-label={`候选 ${i+1} · ${caption(asset)}`} aria-pressed={slots[target]===i} onClick={()=>select(i)}>
          {!status[i]&&<LibraryMedia asset={asset}/>}
          <span>{i+1} · {status[i]||caption(asset)}</span>
        </button>
        <label><input type="checkbox" checked={included.has(asset.id)} aria-label={`加入候选 ${i+1}`}
          onChange={()=>setIncluded(old=>{
            const next=new Set(old)
            if(!next.delete(asset.id))next.add(asset.id)
            return next
          })}/>加入{!shown.has(asset.id)&&' · 未显示'}</label>
      </li>)}
    </ol>
    <footer>
      <span>{review?'有素材已变化或不可用，请取消勾选或退出后重新核对。':
        included.size>200?'一个工作集最多 200 份，请减少勾选。':!ready?'工作集暂不可用。':`将加入 ${included.size} 份 · 原选区不变`}</span>
      <button disabled={!canAdd} onClick={save}>按选择顺序加入工作集</button>
    </footer>
  </dialog>
}
