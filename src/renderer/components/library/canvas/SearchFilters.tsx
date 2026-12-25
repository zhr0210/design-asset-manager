import React,{useState,useEffect,useRef} from 'react'
import type {AssetSearchField,AssetColorCoverage} from '../../../../shared/contracts/asset-search.contract'
import type {SearchOptions} from './useHostAssetSearch'
import {searchesSuggestions} from './smart-filter-view'

const fields:{id:AssetSearchField;name:string}[]=[{id:'name',name:'标题与文件名'},{id:'tags',name:'确认标签与别名'},
 {id:'ai-tags',name:'AI 建议标签'},{id:'description',name:'当前描述'},{id:'ocr',name:'画面文字'},{id:'prompt',name:'反推提示词'}]
export default function SearchFilters(p:{suggestedColor?:{hex:string};options:SearchOptions;setOptions(v:SearchOptions):void;colors:AssetColorCoverage|null}){
 const [hex,setHex]=useState(p.options.color?.hex??'#2288CC'),[percentage,setPercentage]=useState(String(p.options.color?.minimumPercentage??25))
 const [tolerance,setTolerance]=useState(String(p.options.color?.tolerance??30)),[error,setError]=useState('')
 const details=useRef<HTMLDetailsElement>(null)
 useEffect(()=>{
   const filter=p.options.color
   if(p.suggestedColor||filter){
     if(details.current)details.current.open=true
     setHex(p.suggestedColor?.hex??filter?.hex??'#2288CC')
     setPercentage(String(filter?.minimumPercentage??25))
     setTolerance(String(filter?.tolerance??30))
   }
   setError('')
 },[p.suggestedColor,p.options.color])
 const apply=()=>{const value=Number(percentage)
   if(!/^#[a-f0-9]{6}$/i.test(hex)||!Number.isFinite(value)||value<1||value>100){setError('请输入 #RRGGBB 颜色和 1–100 的占比。');return}
   setError('');p.setOptions({...p.options,color:{hex:hex.toUpperCase(),minimumPercentage:value,tolerance:Number(tolerance)}})
 }
 return <div className="search-filters">
  <details ref={details}><summary>颜色占比{p.options.color?` · ${p.options.color.hex} ≥${p.options.color.minimumPercentage}%`:''}</summary>
   <div className="search-color-fields"><label>颜色<input aria-label="查找颜色代码" value={hex} maxLength={7} placeholder="#2288CC" onChange={e=>setHex(e.target.value)}/></label>
    <label>至少占比 %<input aria-label="颜色最低占比" type="number" min="1" max="100" step="1" value={percentage} onChange={e=>setPercentage(e.target.value)}/></label>
    <label>近色范围<select aria-label="颜色近色范围" value={tolerance} onChange={e=>setTolerance(e.target.value)}><option value="15">较严格</option><option value="30">适中</option><option value="45">较宽</option></select></label>
    <button onClick={apply}>应用颜色筛选</button>{p.options.color&&<button onClick={()=>{setError('');p.setOptions({...p.options,color:undefined})}}>移除颜色筛选</button>}
   </div>
   {p.colors&&p.colors.measured<p.colors.total&&<p>有 {p.colors.total-p.colors.measured} 个素材暂时无法按颜色查找。</p>}
   {error&&<p role="alert">{error}</p>}
  </details>
  <label>文字来源<select aria-label="文字搜索来源" value={p.options.fields?.[0]??'all'} onChange={e=>p.setOptions({...p.options,fields:e.target.value==='all'?undefined:[e.target.value as AssetSearchField]})}>
   <option value="all">全部文字来源</option>{fields.map(field=><option key={field.id} value={field.id}>{field.name}</option>)}
  </select></label>
  <label><input type="checkbox" aria-label="包含待确认的 AI 建议标签"
    checked={searchesSuggestions(p.options)}
    disabled={p.options.fields?.includes('ai-tags')}
    onChange={e=>p.setOptions({...p.options,includePending:e.target.checked})}/> 包含待确认的 AI 建议标签</label>
  {['auto','lexical'].includes(p.options.mode)&&!p.options.example&&<label>结果排序<select aria-label="结果排序" value={p.options.sort??'relevance'}
    onChange={e=>p.setOptions({...p.options,sort:e.target.value as SearchOptions['sort']})}>
    <option value="relevance">相关程度</option><option value="newest">最新收录</option><option value="oldest">最早收录</option>
  </select></label>}
  {p.options.fields&&p.options.mode!=='lexical'&&<small>文字来源仅影响文字搜索。</small>}
 </div>
}
