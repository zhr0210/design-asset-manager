import React,{useLayoutEffect,useRef,useState} from 'react'
import {Minus,Plus,ScanLine,X} from 'lucide-react'
import type {ImageToolScope} from '../../../shared/contracts/image-tools.contract'
import type {TraceOptions,VectorApi} from '../../../shared/contracts/vector-trace.contract'
import {useVectorTrace} from './useVectorTrace'
import './vector-trace.css'

type Props = {api:VectorApi;scope:ImageToolScope;revision:string}

function TraceDialog({api,scope,revision,close}:Props & {close:()=>void}) {
  const element=useRef<HTMLDialogElement>(null)
  const trace=useVectorTrace(api,scope,revision)
  const {params,prepared,busy,error,notice,unknown,intake,locked}=trace
  const waiting=busy==='export'||busy==='save'||busy==='check'
  const [upgrade,setUpgrade]=useState(false)
  const needsUpgrade=prepared && prepared.review.schemaVersion<19
  const {source,options}=params
  const [scale,setScale]=useState(1)
  const panels=useRef<Array<HTMLDivElement|null>>([])
  const [background,setBackground]=useState<'grid'|'light'|'dark'>('grid')
  useLayoutEffect(()=>{
    const dialog=element.current!
    dialog.showModal()
    return ()=>dialog.close()
  },[])
  useLayoutEffect(()=>{
    if (intake==='review') {
      const dialog=element.current!
      dialog.scrollTop=dialog.scrollHeight
      dialog.querySelector<HTMLElement>('.vector-confirm input, footer button')?.focus({preventScroll:true})
    }
  },[intake])
  function settings(next:Partial<TraceOptions>) {
    trace.reset({...params,options:{...options,...next}})
  }
  function synchronize(target:HTMLDivElement,index:number) {
    const other=panels.current[1-index]
    if (!other) return
    if (other.scrollLeft!==target.scrollLeft) other.scrollLeft=target.scrollLeft
    if (other.scrollTop!==target.scrollTop) other.scrollTop=target.scrollTop
  }
  return <dialog ref={element} aria-label="SVG 描摹" className="vector-dialog" data-intake={intake}
    onKeyDown={event=>event.stopPropagation()} onCancel={event=>{event.preventDefault();if(!waiting)close()}}>
    <header>
      <h2>SVG 描摹</h2>
      <button type="button" aria-label="关闭描摹" disabled={waiting} onClick={close}><X aria-hidden="true" size={17}/></button>
    </header>
    <p>适用于标志、图标、线稿和扁平插画。照片、渐变、纹理和小字可能丢失细节。文字会转成轮廓。</p>
    <fieldset disabled={busy!==undefined||unknown||locked} className="vector-options">
      <label>描摹来源<select value={source} onChange={e=>trace.reset({...params,source:e.target.value as typeof source})}>
        <option value="original">受管原件</option><option value="preview">受控预览</option>
      </select></label>
      <label>颜色上限<select value={options.colors} onChange={e=>settings({colors:Number(e.target.value)})}>
        {[2,4,6,8,12,16].map(n=><option key={n} value={n}>{n} 色</option>)}
      </select></label>
      <label>简化程度<select value={options.detail} onChange={e=>settings({detail:e.target.value as TraceOptions['detail']})}>
        <option value="pixel">沿像素边缘</option><option value="balanced">均衡</option><option value="smooth">精简节点</option>
      </select></label>
      <label><input type="checkbox" checked={options.denoise} onChange={e=>settings({denoise:e.target.checked})}/>轻度去噪</label>
    </fieldset>
    <p>本机处理，最长边 1024 像素。原件和预览分别取样，去噪可能抹去细线。</p>
    {prepared&&<>
      <div className="vector-bar">
        <button aria-label="缩小对照" disabled={scale===1} onClick={()=>setScale(scale/2)}><Minus aria-hidden="true" size={16}/></button>
        <button aria-label="还原对照" onClick={()=>setScale(1)}>{scale}×</button>
        <button aria-label="放大对照" disabled={scale===8} onClick={()=>setScale(scale*2)}><Plus aria-hidden="true" size={16}/></button>
        <select aria-label="对照底色" value={background} onChange={e=>setBackground(e.target.value as typeof background)}>
          <option value="grid">透明网格</option><option value="light">白底</option><option value="dark">深底</option>
        </select>
        <span>{prepared.review.paths} 条路径 · {prepared.review.nodes} 个节点 · {prepared.review.bytes.toLocaleString()} 字节</span>
      </div>
      <div className="vector-images">
        {[prepared.before,prepared.after].map((url,i)=>{
          const title=i===1?'描摹结果':source==='original'?'受管原件':'受控预览'
          const {sourceWidth,sourceHeight,width,height}=prepared.review
          return <figure key={url}><figcaption>{title} · {i?width:sourceWidth} × {i?height:sourceHeight}</figcaption>
            <div className={'vector-viewport vector-bg-'+background} aria-label={title+'对照区'} role="group" tabIndex={0}
              ref={node=>{panels.current[i]=node}} onScroll={event=>synchronize(event.currentTarget,i)}>
              <img alt={title} src={url} draggable={false} style={{width:scale*100+'%',height:scale*100+'%'}}/>
            </div>
          </figure>
        })}
      </div>
      <details><summary>{prepared.review.fileName}</summary><code>SHA-256 {prepared.review.digest}</code></details>
    </>}
    {intake==='review'&&prepared&&<section className="vector-confirm" aria-label="核对入库">
      <strong>将 {prepared.review.fileName} 另存为独立素材</strong>
      <p>保留来源和处理参数，不改原图。需要独立文件时请使用「导出 SVG 文件」。</p>
      {needsUpgrade&&<>
        <p>将先备份数据库。升级后旧版应用无法打开此库。{prepared.review.schemaVersion<16?'升级会移除工作集旧备注和用色，保留素材笔记与独立色板。':''}</p>
        <label><input type="checkbox" checked={upgrade} onChange={e=>setUpgrade(e.target.checked)} disabled={waiting}/>同意升级素材库至 v19</label>
      </>}
    </section>}
    {error&&<p role="alert">{error}</p>}
    {(busy||notice)&&<p role="status">{busy==='trace'?'正在描摹…':busy==='export'?'正在核对文件…':busy==='save'?'正在另存入库…':busy==='check'?'正在核对入库结果…':notice}</p>}
    <footer>
      {intake==='review'?<>
        <button disabled={waiting} onClick={()=>trace.reviewSave(false)}>取消入库</button>
        <button className="primary" disabled={waiting||Boolean(needsUpgrade&&!upgrade)} onClick={()=>void trace.save(upgrade)}>确认另存入库</button>
      </>:intake==='unknown'?<button className="primary" disabled={waiting} onClick={()=>void trace.save(false)}>核对入库结果</button>:<>
      {busy==='trace'?<button onClick={trace.cancel}>取消描摹</button>:
        <button className={prepared?'':'primary'} disabled={!!busy||unknown} onClick={()=>{setScale(1);void trace.generate()}}>生成描摹预览</button>}
      {unknown&&<button onClick={trace.acknowledge}>已核对文件，允许再次导出</button>}
      {prepared&&intake==='idle'&&<button disabled={!!busy||unknown} onClick={()=>{setUpgrade(false);trace.reviewSave(true)}}>另存 SVG 入库</button>}
      {prepared&&<button className="primary" disabled={!!busy||unknown} onClick={()=>void trace.output()}>导出 SVG 文件</button>}
      </>}
    </footer>
  </dialog>
}

export function VectorTraceTool(props:Props) {
  const [open,setOpen]=useState(false)
  return <>
    <button type="button" aria-haspopup="dialog" className="vector-trigger" onClick={()=>setOpen(true)}>
      <ScanLine aria-hidden="true" size={16}/>SVG 描摹
    </button>
    {open&&<TraceDialog {...props} close={()=>setOpen(false)}/>}
  </>
}
