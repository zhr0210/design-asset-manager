import { requireWorkspaceClient } from '../workspace-client'
import React,{useEffect,useState} from 'react'
import {Link} from 'react-router-dom'
import {PageHeader} from '../components/ui/WorkspacePrimitives'
import {Group,Row} from '../components/ui/Group'
export default function AboutPage({embedded=false}:{embedded?:boolean}){
 const [identity,setIdentity]=useState<any>(null),[error,setError]=useState(false)
 useEffect(()=>{let alive=true;void requireWorkspaceClient().buildIdentity().then((value:any)=>{if(alive)setIdentity(value)}).catch(()=>{if(alive)setError(true)});return()=>{alive=false}},[])
 const facts=identity&&[['构建编号',identity.buildId],['构建时间',new Date(identity.builtAt).toLocaleString()],['运行环境',`${identity.platform} / ${identity.arch} · ${identity.profileKind==='synthetic-isolated'?'受控测试':'普通运行'}`]]
 return <div className="ui-page ui-tool-page"><PageHeader title="帮助与关于" actions={embedded?undefined:<Link className="ui-button ui-button-secondary" to="/library">返回素材工作区</Link>}/>
  <Group title="当前构建" footer="这些信息不含账号和资料库内容，反馈问题时可以放心附上。">
   {error?<div className="ui-group-form" role="alert">构建信息暂不可读。</div>:facts?facts.map(([label,value]:string[])=><Row key={label} label={label}><span className="ui-meta">{value}</span></Row>):<div className="ui-group-form" role="status">正在读取构建信息…</div>}
  </Group>
  <Group title="从哪里开始">
   <Row label="打开一个资料库" detail="拖进图片或视频，就能开始整理"><Link className="ui-button ui-button-secondary" to="/library">去素材</Link></Row>
   <Row label="接上推理主机" detail="自动打标签、写描述、识别文字，用一句话找图"><Link className="ui-button ui-button-secondary" to="/settings/ai/connections" aria-label="管理 AI 与模型">去设置</Link></Row>
  </Group></div>
}
