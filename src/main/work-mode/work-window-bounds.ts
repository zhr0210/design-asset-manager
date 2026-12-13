import type {WorkWindowLayout} from '../../shared/contracts/work-set.contract'
export interface WorkArea{x:number;y:number;width:number;height:number}
const areaFor=(value:{x:number;y:number;width:number;height:number},areas:readonly WorkArea[])=>{
 const fallback=areas[0]||{x:0,y:0,width:1280,height:800}
 const overlap=(area:WorkArea)=>Math.max(0,Math.min(value.x+value.width,area.x+area.width)-Math.max(value.x,area.x))*Math.max(0,Math.min(value.y+value.height,area.y+area.height)-Math.max(value.y,area.y))
 return areas.reduce((best,next)=>overlap(next)>overlap(best)?next:best,fallback)
}
function exposedStrip(value:WorkWindowLayout):WorkArea{
 if(value.dock?.style!=='edge-slide')return value
 const width=value.width*.16
 return {x:value.dock.edge==='left'?value.x+value.width-width:value.x,y:value.y,width,height:value.height}
}
function visibleDock(value:WorkWindowLayout,area:WorkArea,areas:readonly WorkArea[]){
 const dock=value.dock!
 const x=Math.round(dock.edge==='left'?area.x-value.width*.84:area.x+area.width-value.width*.16)
 const y=Math.round(Math.max(area.y,Math.min(value.y,area.y+area.height-value.height)))
 const overlaps=areas.some(other=>other!==area&&x<other.x+other.width&&x+value.width>other.x&&y<other.y+other.height&&y+value.height>other.y)
 if(overlaps)return expandedWorkBounds({...value,x,y},[area])
 return {...value,x,y,dock:{...dock,normalBounds:{...dock.normalBounds}}}
}
function covered(window:WorkArea,areas:readonly WorkArea[]){
 const right=window.x+window.width,bottom=window.y+window.height
 const edges=[window.x,right,...areas.flatMap(d=>[d.x,d.x+d.width]).filter(x=>x>window.x&&x<right)].sort((a,b)=>a-b)
 for(let i=1;i<edges.length;i++){
  const left=edges[i-1],end=edges[i]
  if(left===end)continue
  let y=window.y
  const screens=areas.filter(d=>d.x<=left&&d.x+d.width>=end).sort((a,b)=>a.y-b.y)
  for(const screen of screens){
   if(screen.y>y)break
   y=Math.max(y,screen.y+screen.height)
  }
  if(y<bottom)return false
 }
 return true
}
function fitArea(value:WorkArea,area:WorkArea,minimum:Pick<WorkArea,'width'|'height'>):WorkArea{
 const width=Math.max(minimum.width,Math.min(area.width,value.width))
 const height=Math.max(minimum.height,Math.min(area.height,value.height))
 return {width,height,x:Math.round(Math.max(area.x,Math.min(value.x,area.x+area.width-width))),
   y:Math.round(Math.max(area.y,Math.min(value.y,area.y+area.height-height)))}
}
export function recoverCardBounds(value:WorkArea,areas:readonly WorkArea[]){
 if(!areas.length||covered(value,areas))return value
 return fitArea(value,areaFor(value,areas),{width:360,height:450})
}
export function recoverWorkBounds(value:WorkWindowLayout,areas:readonly WorkArea[]):WorkWindowLayout{
 if(!areas.length||(!value.dock&&covered(value,areas)))return value
 return visibleWorkBounds(value,areas)
}
export function visibleWorkBounds(saved:WorkWindowLayout|null,areas:readonly WorkArea[],offset=0):WorkWindowLayout{
 const fallback=areas[0]||{x:0,y:0,width:1280,height:800},value=saved||{x:fallback.x+40+(offset%Math.max(1,Math.floor((fallback.width-40)/444)))*444,y:fallback.y+40+Math.floor(offset/Math.max(1,Math.floor((fallback.width-40)/444)))*36,width:420,height:640,pinned:true,open:true}
 const area=areaFor(exposedStrip(value),areas)
 if(value.dock?.style==='edge-slide')return visibleDock(value,area,areas)
 if(value.dock)return{...value,width:72,height:160,x:value.dock.edge==='left'?area.x:area.x+area.width-72,y:Math.round(Math.max(area.y,Math.min(value.y,area.y+area.height-160))),dock:{...value.dock,normalBounds:{...value.dock.normalBounds}}}
 const minimum=value.presentation==='compact'?{width:220,height:240}:{width:value.presentation==='expanded'?220:290,height:value.presentation==='expanded'?160:310}
 return {...value,...fitArea(value,area,minimum)}
}
export function dockWorkBounds(value:WorkWindowLayout,edge:'left'|'right',areas:readonly WorkArea[],style?:'edge-slide'):WorkWindowLayout{
 const normalBounds=value.dock?value.dock.normalBounds:{x:value.x,y:value.y,width:value.width,height:value.height}
 const area=areaFor(exposedStrip(value),areas)
 if(style==='edge-slide')return visibleDock({...value,...normalBounds,presentation:'compact',dock:{edge,style,normalBounds:{...normalBounds}}},area,areas)
 return visibleWorkBounds({...value,width:72,height:160,dock:{edge,normalBounds:{...normalBounds}}},[area])
}
export function expandedWorkBounds(value:WorkWindowLayout,areas:readonly WorkArea[]):WorkWindowLayout{
 if(!value.dock)return visibleWorkBounds(value,areas)
 const {dock,...normal}=value
 if(dock.style==='edge-slide'){
  const area=areaFor(exposedStrip(value),areas)
  const expanded=visibleWorkBounds({...normal,...dock.normalBounds,y:value.y},[area])
  expanded.x=Math.round(dock.edge==='left'?area.x+12:area.x+area.width-expanded.width-12)
  return visibleWorkBounds(expanded,[area])
 }
 return visibleWorkBounds({...normal,...dock.normalBounds},areas)
}
/** A clicked shelf leaves the magnet zone while retaining its last size/y. */
export function insetShelfBounds(value:WorkWindowLayout,areas:readonly WorkArea[]):WorkWindowLayout{
 const area=areaFor(exposedStrip(value),areas),safe=Math.min(32,Math.max(0,(area.width-value.width)/2))
 return {...value,x:Math.round(Math.max(area.x+safe,Math.min(value.x,area.x+area.width-value.width-safe)))}
}

/** Normalize only the B presentation; other platform adapters retain legacy layouts. */
export function nativeShelfLayout(saved:WorkWindowLayout,areas:readonly WorkArea[]):WorkWindowLayout {
 const compact=(value:WorkWindowLayout):WorkWindowLayout=>{
  const {dock,expansion:_expansion,...base}=value
  const normal={...base,...(dock?.normalBounds??{}),width:220,height:240,presentation:'compact' as const}
  if(!dock)return visibleWorkBounds(normal,areas)
  const area=areaFor(exposedStrip(value),areas)
  const target=dockWorkBounds({...normal,y:value.y},dock.edge,[area],'edge-slide')
  return visibleDock(target,area,areas)
 }
 if(saved.presentation)return saved.presentation==='compact'?compact(saved):visibleWorkBounds(saved,areas)
 if(saved.dock){
  const {dock,...base}=saved,normal={...base,...dock.normalBounds}
  if(normal.width>=420)return visibleWorkBounds({...normal,presentation:'expanded'},areas)
  return compact({...saved,presentation:'compact'})
 }
 const legacyDefault=saved.width===420&&saved.height===640
 return legacyDefault||saved.width<420?compact(saved):visibleWorkBounds({...saved,presentation:'expanded'},areas)
}
