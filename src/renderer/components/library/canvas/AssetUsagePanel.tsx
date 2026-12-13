import React, {useState} from 'react'
import {usageFields, type UsageEntry, type UsageSnapshot} from '../../../../shared/contracts/asset-usage.contract'
import type {OrganizationScope} from '../../../../shared/contracts/library-organization.contract'
import {usageAlerts,usageLabels} from './usage-review'
import {useAssetUsage} from './useAssetUsage'
import './asset-usage.css'

function FileStatements({view}:{view:UsageSnapshot}) {
  const {exif,xmp}=view.evidence??{}
  const fields=[
    ['EXIF 作者',exif?.author],['EXIF 版权声明',exif?.copyright],
    ['XMP 作者',xmp?.author],['XMP 来源',xmp?.source],['XMP 版本',xmp?.version],
    ['XMP 使用范围',xmp?.terms],['XMP 版权声明',xmp?.copyright]
  ].filter(([,text])=>text)
  const alerts=usageAlerts(view,new Date())
  return <>
    <p className="usage-state" role="status">{view.entry?.checked && view.evidence?.checked && alerts.length===0
      ? '人工已核对' : '待核对'}</p>
    {alerts.map(text=><p className="usage-warning" key={text}>{text}</p>)}
    <h4>随文件带入</h4>
    {fields.length>0?<dl>{fields.map(([label,text])=><React.Fragment key={label}><dt>{label}</dt><dd>{text}</dd></React.Fragment>)}</dl>
      :<p>{view.evidence?.checked?'未读到可展示的作者或使用声明。':'随附信息暂不可用。'}</p>}
    <details>
      <summary>核对原件版本</summary>
      <p>素材修订 {view.assetRevision}</p>
      <p>入库 SHA-256 · {view.sourceGeneration.slice(7)}</p>
      <p>{view.evidence?.checked?'本次读取时原件摘要一致。':'尚未验证原件摘要。'}</p>
    </details>
  </>
}

function SavedUsage({view}:{view:UsageSnapshot}) {
  const {entry,recordedFor}=view
  return <>
    <h4>人工记录{entry && ' · 第 '+view.revision+' 版'}</h4>
    {entry?<><dl>{usageFields.map(key=><React.Fragment key={key}>
      <dt>{usageLabels[key]}</dt><dd>{entry[key]||'未记录'}</dd>
    </React.Fragment>)}</dl>
      {recordedFor&&<p className="subtle">{new Date(recordedFor.updatedAt).toLocaleString()} · 修订 {recordedFor.assetRevision}</p>}
    </>:!view.problem&&<p>还没有人工说明。</p>}
  </>
}

interface Props {scope:OrganizationScope;assetId:string;revision:string;channel:string;readOnly?:boolean}
export function AssetUsagePanel({scope,assetId,revision,channel,readOnly=false}:Props) {
  const state=useAssetUsage({...scope,assetId,assetRevision:revision},readOnly)
  const {draft,view,working,waiting,missing,permitUpgrade,changed,conflict}=state
  const [discard,setDiscard]=useState(false)
  function patch(change:Partial<UsageEntry>) {
    if (draft) state.edit({...draft,entry:{...draft.entry,checked:false,...change}})
  }
  return <details className="detail-section asset-usage" open={state.open} onToggle={event=>state.setOpen(event.currentTarget.open)}>
    <summary>来源与使用条件</summary>
    <p>收录渠道 · {channel || '未知'}</p>
    <p className="subtle">请按实际用途核对授权。人工说明仅保存在库内，不写回文件，也不随交付副本附加。</p>
    {view&&<><FileStatements view={view}/><SavedUsage view={view}/></>}
    {working&&<p role="status">正在核对…</p>}
    {state.error&&<p role="alert">{state.error}</p>}
    {state.notice&&<p role="status">{state.notice}</p>}
    {draft===null&&<p role="alert">此版本无法载入草稿。请保留草稿并检查恢复记录。</p>}
    {!waiting&&<div className="usage-actions">
      {view&&!readOnly&&draft===undefined&&!view.problem&&<button disabled={working} onClick={state.start}>编辑使用说明</button>}
      <button disabled={working} onClick={state.refresh}>重新读取来源</button>
    </div>}
    {draft&&<form onSubmit={event=>{event.preventDefault();void state.save()}}>
      <fieldset disabled={working||waiting||changed||Boolean(view?.problem)}>
        <legend>本次修改</legend>
        {usageFields.map(key=><label key={key}>{usageLabels[key]}
          {key==='terms'||key==='basis'
            ? <textarea rows={3} maxLength={2048} value={draft.entry[key]} onChange={e=>patch({[key]:e.target.value})}/>
            : <input type={key==='expiresOn'?'date':'text'} maxLength={512} value={draft.entry[key]} onChange={e=>patch({[key]:e.target.value})}/>}
        </label>)}
        <label><input type="checkbox" disabled={!draft.entry.checked&&!view?.evidence?.checked} checked={draft.entry.checked} onChange={e=>patch({checked:e.target.checked})}/>我已按依据核对作者、来源、版本和范围</label>
        {permitUpgrade&&<label><input type="checkbox" checked={state.upgrade} onChange={e=>state.setUpgrade(e.target.checked)}/>
          备份并升级到 v18，旧版应用将无法打开此库。{view!.schemaVersion<16&&'升级会清理工作集历史备注和用色，素材笔记和原件保留。'}</label>}
      </fieldset>
      {changed&&<p role="alert">草稿对应的素材版本已变化。请保留草稿，重新核对原件。</p>}
      {conflict&&!changed&&!waiting&&!view?.problem&&<div>
        <p>请对照上方人工记录。仅合并本次改过的字段，保留其他位置对其余字段的更新。</p>
        {state.overlapping.length>0&&<p className="usage-warning">两端都改了{state.overlapping.join('、')}。合并会采用本次输入，保存前仍可修改。</p>}
        <button type="button" disabled={working} onClick={state.merge}>保留我的修改并合并</button>
      </div>}
      {waiting&&<div className="usage-actions">
        <button type="button" disabled={working} onClick={state.refresh}>核对说明保存结果</button>
        {missing&&<button type="button" disabled={working} onClick={state.resume}>确认未保存并返回编辑</button>}
      </div>}
      {discard?<div>
        <p>放弃本次使用说明修改？已保存的记录保留。</p>
        <div className="usage-actions">
          <button type="button" onClick={()=>setDiscard(false)}>继续编辑</button>
          <button type="button" onClick={()=>{state.discard();setDiscard(false)}}>确认放弃说明草稿</button>
        </div>
      </div>:<div className="usage-actions">
        {!waiting&&<button type="submit" className="primary" disabled={working||!view||Boolean(view.problem)||draft.entry.checked&&!view.evidence?.checked||changed||conflict||permitUpgrade&&!state.upgrade}>保存使用说明</button>}
        {(!waiting||missing)&&<button type="button" disabled={working} onClick={()=>setDiscard(true)}>放弃本次修改</button>}
      </div>}
    </form>}
  </details>
}
