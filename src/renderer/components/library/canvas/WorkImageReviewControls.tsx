import React, {useRef, useState} from 'react'
import type {
  WorkHandoffReceipt, WorkImageAnnotation, WorkImageRect, WorkImageReview, WorkImageTransform
} from '../../../../shared/contracts/work-media.contract'
import './work-image-review.css'

const full:WorkImageRect={x:0,y:0,width:1,height:1}
const fields = {x:'起点横向',y:'起点纵向',width:'宽度',height:'高度'} as const
const percent = (v:number) => Number.isFinite(v) ? Number((v*100).toFixed(4)) : ''
const valid = (r:WorkImageRect) => r.x>=0 && r.y>=0 && r.width>0 && r.height>0 &&
  r.x+r.width<=1+1e-10 && r.y+r.height<=1+1e-10
const extent = (r:WorkImageRect) => [r.x,r.y,r.width,r.height].map(v=>percent(v)+'%').join(' · ')
const time = (ticks:number) => (ticks/1e7).toFixed(7).replace(/\.?0+$/,'')+' 秒'

function RectFields({label,value,change}:{label:string;value:WorkImageRect;change:(r:WorkImageRect)=>void}){
  return <div className="image-rect-inputs">
    {(Object.keys(fields) as Array<keyof WorkImageRect>).map(field=><label key={field}>{fields[field]} %
      <input type="number" aria-label={label+fields[field]+'百分比'} min={0} max={100} step="any" value={percent(value[field])}
        onChange={event=>change({...value,[field]:event.currentTarget.valueAsNumber/100})}/>
    </label>)}
    {!valid(value)&&<p role="alert">请指定画面内有宽度和高度的区域。</p>}
  </div>
}

interface SourceProps{
  source:WorkImageReview
  transform:WorkImageTransform
  disabled:boolean
  change:(value:WorkImageTransform)=>void
}

function Marking({source,transform,disabled,change}:SourceProps){
  const [mode,setMode]=useState<WorkImageAnnotation['kind']>('redact')
  const [rect,setRect]=useState<WorkImageRect>({x:.1,y:.1,width:.3,height:.2})
  const [bare,setBare]=useState(false)
  const [dragging,setDragging]=useState<WorkImageRect>()
  const origin=useRef<{id:number;x:number;y:number}>()
  const marks=transform.annotations??[]
  const fullPage=marks.length>=100
  const position=(event:React.PointerEvent<HTMLImageElement>)=>{
    const frame=event.currentTarget.getBoundingClientRect()
    const clamp=(v:number)=>Math.min(1,Math.max(0,v))
    return {x:clamp((event.clientX-frame.left)/frame.width),y:clamp((event.clientY-frame.top)/frame.height)}
  }
  const area=(event:React.PointerEvent<HTMLImageElement>)=>{
    const start=origin.current
    if(!start||start.id!==event.pointerId)return
    const end=position(event)
    return {x:Math.min(start.x,end.x),y:Math.min(start.y,end.y),width:Math.abs(start.x-end.x),height:Math.abs(start.y-end.y)}
  }
  function add(r:WorkImageRect,assisted=false){
    if(disabled||fullPage||!valid(r))return
    const kind=assisted?'redact':mode
    const mark={...r,kind,color:kind==='redact'?'#101010':'#ff5934'}
    const evidence=assisted&&source.positions
    setBare(false)
    change({...transform,annotations:[...marks,mark],stripMetadata:kind==='redact'||transform.stripMetadata,
      ...(evidence?{ocr:{evidenceId:evidence.evidenceId,revision:evidence.revision}}:{})})
  }
  return <div className="image-marking">
    <figure>
      <figcaption>处理前 · {source.sourceWidth} × {source.sourceHeight}
        {source.frameTicks!==undefined&&<> · 参考帧 {time(source.frameTicks)}</>}
      </figcaption>
      <div className="image-mark-stage">
        <img alt="处理前原图" draggable={false} src={'data:image/png;base64,'+source.sourcePng}
          onPointerDown={event=>{
            if(disabled||fullPage||!event.isPrimary||event.button!==0)return
            origin.current={id:event.pointerId,...position(event)}
            event.currentTarget.setPointerCapture(event.pointerId)
          }}
          onPointerMove={event=>{if(origin.current?.id===event.pointerId)setDragging(area(event))}}
          onLostPointerCapture={()=>{origin.current=undefined;setDragging(undefined)}}
          onPointerUp={event=>{
            const region=area(event)
            if(!region)return
            origin.current=undefined
            setDragging(undefined)
            if(valid(region)){setRect(region);add(region)}
          }}/>
        {!bare&&marks.map((mark,i)=><Overlay key={i} rect={mark} color={mark.color} fill={mark.kind==='redact'}/>)}
        {dragging&&<Overlay rect={dragging} color="#38bdf8" fill={false}/>}
      </div>
    </figure>
    <div>
      <label>标记方式<select aria-label="标记方式" value={mode} onChange={e=>setMode(e.target.value as typeof mode)}>
        <option value="redact">手动遮挡 · 不透明</option><option value="outline">框线标注 · 橙红</option>
      </select></label>
      <p>在处理前的图上拖出区域，或按百分比添加。遮挡覆盖框线，副本移除元数据。请检查每个边缘。</p>
      {marks.length>0&&<label><input type="checkbox" checked={bare} onChange={e=>setBare(e.target.checked)}/>对照未标记原图</label>}
      <RectFields label="标记" value={rect} change={setRect}/>
      <button disabled={fullPage||!valid(rect)} onClick={()=>add(rect)}>添加标记</button>
      {fullPage&&<p role="status">已达 100 个标记。请撤销或清除后再添加。</p>}
      {source.positions?.blocks.length?<details open className="image-ocr-regions">
        <summary>可辅助遮挡的文字 · {source.positions.blocks.length}</summary>
        <p>核对文字和范围后逐项选择。识别可能遗漏或偏移。</p>
        <ol>{source.positions.blocks.map(({text,rect},i)=><li key={i}>
          <span>{text}</span>
          <button aria-label={'遮挡文字区域 '+(i+1)} disabled={fullPage} onClick={()=>add(rect,true)}>遮挡区域 {i+1}</button>
        </li>)}</ol>
      </details>:<p>没有可核对的文字位置，可手动遮挡。</p>}
    </div>
  </div>
}

function Overlay({rect,color,fill}:{rect:WorkImageRect;color:string;fill:boolean}){
  return <span aria-hidden style={{
    left:rect.x*100+'%',top:rect.y*100+'%',width:rect.width*100+'%',height:rect.height*100+'%',
    ...(fill?{backgroundColor:color}:{boxShadow:'inset 0 0 0 2px '+color})
  }}/>
}

interface Props extends Omit<SourceProps,'source'> {
  source?: WorkImageReview
  proof?: WorkImageReview
  undo?:()=>void
  preview:()=>void
  working:boolean
}
export function WorkImageReviewControls({source,proof,transform,change,preview,working,undo,disabled}:Props){
  const marks=transform.annotations??[]
  const rotate=()=>change({...transform,rotation:(((transform.rotation??0)+90)%360) as WorkImageTransform['rotation']})
  return <fieldset className="image-review-controls" disabled={disabled}>
    <legend>预览与核对</legend>
    <p>校正方向 → 标记 → 顺时针旋转 {transform.rotation??0}° → {transform.mirror?'水平镜像 → ':''}
      {transform.crop?'裁剪 → ':''}{transform.resize?'等比缩小 → ':''}{transform.format.toUpperCase()} · sRGB</p>
    <div className="ui-actions">
      <button onClick={rotate}>向右旋转 90°</button>
      <label><input type="checkbox" checked={!!transform.mirror} onChange={e=>change({...transform,mirror:e.target.checked})}/>水平镜像</label>
      <label><input type="checkbox" checked={!!transform.crop} onChange={e=>change({...transform,crop:e.target.checked?full:undefined})}/>裁剪画面</label>
    </div>
    {transform.crop&&<>
      <p>在旋转与镜像后的画面上，从左上角按百分比裁剪。</p>
      <RectFields label="裁剪" value={transform.crop} change={crop=>change({...transform,crop})}/>
    </>}
    {source?<Marking source={source} transform={transform} disabled={disabled} change={change}/>:
      <p>先预览源图，再选择遮挡或标注区域。预览不会创建交付副本。</p>}
    <div className="ui-actions">
      <button disabled={!undo} onClick={undo}>撤销上一步处理</button>
      {!!marks.length&&<button onClick={()=>change({...transform,annotations:undefined,ocr:undefined})}>清除处理标记</button>}
      <button disabled={Boolean(transform.crop&&!valid(transform.crop))} onClick={preview}>{working?'正在核对图像…':'预览处理结果'}</button>
    </div>
    {marks.length>0&&<p>遮挡 {marks.filter(x=>x.kind==='redact').length} 处 · 框线 {marks.filter(x=>x.kind==='outline').length} 处</p>}
    {proof?<figure className="image-review-output">
      <figcaption>处理后 · {proof.image.width} × {proof.image.height} · {proof.image.format.toUpperCase()} · sRGB
        {proof.image.jpegAlphaFlattened?' · 透明区域已转白底':proof.image.hasAlpha?' · 含透明通道':''}
      </figcaption>
      <img alt="处理结果预览" src={'data:image/png;base64,'+proof.outputPng}/>
      <p role="status">已核对处理结果。预览最长边为 1600 像素。请在交付前确认范围和边缘。</p>
    </figure>:<p>请先预览当前设置，再准备副本。</p>}
  </fieldset>
}

export function ProcessingRecord({record,sha256}:{record:NonNullable<WorkHandoffReceipt['processing']>;sha256:string}){
  const {transform:t}=record
  const crop=record.operations.find(op=>op.startsWith('crop/'))?.split('/').slice(1)
  return <details className="image-processing-record">
    <summary>核对来源与处理范围</summary>
    <p>{record.sourceWidth} × {record.sourceHeight}{record.frameTicks!==undefined&&' · 参考帧 '+time(record.frameTicks)} · sRGB</p>
    <p>校正方向后标记 · 顺时针 {t.rotation??0}°{t.mirror?' · 水平镜像':''}
      {crop&&' · 裁剪起点和宽高 '+crop.join(' / ')+' 像素'}
      {t.resize&&' · 等比限制 '+t.resize.width+' × '+t.resize.height} · {t.format.toUpperCase()}{t.format!=='png'&&' · 质量 '+t.quality}</p>
    {t.annotations?.length?<><p>源图横向起点、纵向起点、宽度、高度</p><ol>
      {t.annotations.map((r,i)=><li key={i}>{r.kind==='redact'?'不透明遮挡':'框线'} · {extent(r)} · {r.color}</li>)}
    </ol></>:null}
    <p>来源 SHA-256 <code>{record.sourceSha256}</code></p>
    <p>副本 SHA-256 <code>{sha256}</code></p>
  </details>
}
