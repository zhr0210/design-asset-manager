import React, { useEffect, useRef } from 'react'
import type { Asset } from '../../../stores/asset.store'

export default function SelectionReview({ ids, assets, shown, remove, close }: {
  ids: string[]
  assets: ReadonlyMap<string,Asset>
  shown: ReadonlySet<string>
  remove(id:string):void
  close():void
}) {
  const done=useRef<HTMLButtonElement>(null)
  const dialog=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const surface=dialog.current!
    surface.showModal()
    return ()=>surface.close()
  },[])
  return <dialog ref={dialog} className="organization-modal glass" aria-label="核对已选素材" onCancel={e=>{e.preventDefault();close()}}>
    <section className="selection-review">
      <header><h2>核对已选素材 · {ids.length} 份</h2><button ref={done} onClick={close}>完成</button></header>
      <p>按选择顺序排列。批量操作会包含当前未显示的素材。</p>
      <ol>{ids.map((id,i)=>{
        const asset=assets.get(id), title=asset?.title||'正在核对素材'
        return <li key={id}>
          <span>{i+1}</span>
          <div><strong>{title}</strong>
            <small>{asset?.aiCaption||asset?.fileName}{!shown.has(id)&&' · 当前未显示'}</small>
          </div>
          <button aria-label={'移除 '+title} onClick={e=>{
            const item=e.currentTarget.closest('li')
            const next=(item?.nextElementSibling??item?.previousElementSibling)?.querySelector('button')
            remove(id)
            if(ids.length===1)close()
            else (next??done.current)?.focus()
          }}>移除</button>
        </li>
      })}</ol>
    </section>
  </dialog>
}
