import {validateSmartCriteria,type SmartCriteria,type SmartFilter} from '../../../../shared/contracts/smart-filter.contract'
import type {CanvasLocation} from './canvas-session'
import type {SearchOptions} from './useHostAssetSearch'
import type {Asset} from '../../../stores/asset.store'
import type {AssetMediaType} from '../../../../shared/contracts/asset-search.contract'
import {canSearchByImage,type RetrievalCoverage} from '../../../../shared/contracts/retrieval-workspace.contract'
/** AI suggestions take part in searching, marked as suggestions, unless the user leaves them out. */
export const searchesSuggestions=(options:Pick<SearchOptions,'includePending'|'fields'>)=>options.includePending!==false||Boolean(options.fields?.includes('ai-tags'))

export const mediaByCategory:Record<string,AssetMediaType|undefined> = {
  图片:'image',视频:'video',文字:'text',字体:'font',文档:'document'
}
export const mediaName=(media?:AssetMediaType)=>Object.keys(mediaByCategory).find(k=>mediaByCategory[k]===media)??'全部素材'
export const sortNames={relevance:'相关程度',oldest:'最早收录',newest:'最新收录'}
export const modeNames={lexical:'文字与标签',semantic:'语义',hybrid:'混合',image:'库内例图'}
export const fieldNames={name:'名称',tags:'确认标签与别名','ai-tags':'AI 建议标签',description:'描述',ocr:'画面文字',prompt:'提示词'}

export function currentCriteria(query:string,site:string,tags:string[],options:SearchOptions,
  assets:ReadonlyMap<string,Asset>,coverage?:RetrievalCoverage|null):SmartCriteria{
  const {example,fields,folderId,aiFolderId,untagged,unclassified,mediaType,color}=options
  if(example&&(!example.assetId||example.grant))throw Error('外部例图不能保存。请先独立收录素材，再使用库内例图。')
  const dated=options.sort&&options.sort!=='relevance'
  const mode=example?'image':options.mode!=='auto'?options.mode:query.trim()&&!dated&&canSearchByImage(coverage)?'hybrid':'lexical'
  const spaceId=mode!=='lexical'?coverage?.spaceId:undefined
  const serving=coverage?.spaces?.find(row=>row.spaceId===spaceId)
  if(mode!=='lexical'&&(!spaceId||!coverage||!(coverage.spaces?serving?.runnerAvailable:spaceId===coverage.selectedSpaceId)))throw Error('当前图文检索空间未准备好，请先检查索引或改用文字。')
  const imageRevision=example?.assetId?assets.get(example.assetId)?.revision:undefined
  if(example&&(!imageRevision||example.revision&&example.revision!==imageRevision))
    throw Error('不能确认库内例图的版本，请重新选择。')
  if(!query.trim()&&mode!=='lexical'&&mode!=='image')throw Error('请先输入要保存的语义查询。')
  return validateSmartCriteria({
    query,mode,tagScope:searchesSuggestions({...options,fields})?'includes-pending':'confirmed-only',
    sort:mode==='lexical'?options.sort??'relevance':'relevance',
    ...(tags.length&&{tagQueries:tags}),...(site&&{sourceSiteId:site}),...(fields&&{fields}),
    ...(color&&{color}),...(mediaType&&{mediaType}),...(untagged&&{untagged}),...(unclassified&&{unclassified}),
    ...(folderId&&{folderId}),...(aiFolderId&&{aiFolderId}),...(spaceId&&{spaceId}),
    ...(example&&{imageAssetId:example.assetId,imageRevision})
  })
}

export function filterLocation(item:SmartFilter):CanvasLocation {
  const c=item.criteria
  if(!c||item.problem)throw Error(item.problem||'条件不完整，请先修复。')
  const {folderId,aiFolderId}=c
  return {destination:folderId||aiFolderId?'folders':'all',folder:folderId,ai:aiFolderId,bookmark:{
    query:c.query,site:c.sourceSiteId??'',tags:[...(c.tagQueries??[])],
    options:{mode:c.mode==='image'?'auto':c.mode,includePending:c.tagScope==='includes-pending',sort:c.sort,
      fields:c.fields,color:c.color,example:c.imageAssetId?{assetId:c.imageAssetId}:undefined,
      smartFilter:{id:item.id,revision:item.revision,name:item.name}},
    category:mediaName(c.mediaType),quick:[...(c.untagged?['untagged']:[]),...(c.unclassified?['unclassified']:[])],
    inspect:false,order:[],neighborIds:[],scrollTop:0,depth:0,at:Date.now()
  }}
}
