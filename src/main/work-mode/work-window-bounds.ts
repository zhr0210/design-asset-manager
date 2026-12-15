export interface WorkArea{x:number;y:number;width:number;height:number}
const areaFor=(value:{x:number;y:number;width:number;height:number},areas:readonly WorkArea[])=>{
 const fallback=areas[0]||{x:0,y:0,width:1280,height:800}
 const overlap=(area:WorkArea)=>Math.max(0,Math.min(value.x+value.width,area.x+area.width)-Math.max(value.x,area.x))*Math.max(0,Math.min(value.y+value.height,area.y+area.height)-Math.max(value.y,area.y))
 return areas.reduce((best,next)=>overlap(next)>overlap(best)?next:best,fallback)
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
