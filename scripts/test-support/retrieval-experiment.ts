import { exploreOrder } from './exploration-order'
import { checkSeries, compareExact, gradeRanking, rankSearch, strata, summarize, type ImageCase, type Stratum, type Reviews } from './retrieval-comparison'

export interface Task {
  id:string
  series:string
  views:string[]
  split:'tune'|'holdout'
  stratum:Stratum
  targets:string[]
  input:ImageCase
  candidate?:Pick<ImageCase,'images'|'encoded'>
  reviews?:Reviews
}

export function nearestP95(values:number[]) {
  if(!values.length || values.some(v=>!Number.isFinite(v)||v<0))throw Error('INVALID_MEASUREMENTS')
  return [...values].sort((a,b)=>a-b)[Math.ceil(.95*values.length)-1]
}

type Trial='phrase'|'field'|'boundary'|'explore'|'encoder'
type Arm='A'|'B'

function prepare(task:Task,trial:Trial) {
  const {input,candidate}=task
  const reference=rankSearch(input)
  if(task.targets.some(id=>!reference.eligible.has(id)))throw Error('TARGET_UNAVAILABLE')
  if(trial==='encoder'){
    if(!candidate || candidate.encoded.space===input.encoded.space)throw Error('ENCODER_UNAVAILABLE')
    const ids=new Set(input.images.filter(row=>reference.eligible.has(row.id)).map(row=>row.id))
    const other=candidate.images.filter(row=>reference.eligible.has(row.id))
    if(other.length!==ids.size || other.some(row=>!ids.has(row.id)))throw Error('UNEQUAL_COVERAGE')
  }
  return {task,reference,exact:reference.ordered.filter(item=>item.exact).map(item=>item.id),
    originals:reference.ordered.map(item=>item.id),members:new Set(reference.ordered.map(r=>r.id)),images:new Map(input.images.map(row=>[row.id,row]))}
}

export function runComparison(tasks:Task[],trial:Trial,split:Task['split']='holdout') {
  checkSeries(tasks)
  const cases=tasks.filter(t=>t.split===split).map(task=>prepare(task,trial))
  if(!cases.length)throw Error('EMPTY_TRIAL')
  const eligibleSeries=Object.fromEntries(strata.map(key=>[key,new Set(cases.filter(({task})=>
    task.stratum===key && task.targets.length).map(({task})=>task.series)).size])) as Record<Stratum,number>
  const fallbacks:Record<string,number>={}
  const grades:Record<Arm,ReturnType<typeof gradeRanking>[]>= {A:[],B:[]}
  const decreases=new Set<number>()
  function measure(arm:Arm) {
    const time:number[]=[],overhead:number[]=[]
    const report=!grades[arm].length
    for(const [i,{task,reference,originals,exact,images,members}] of cases.entries()) {
      const experiment=arm==='B'?trial:undefined
      const input=experiment==='encoder'?{...task.input,images:task.candidate!.images,encoded:task.candidate!.encoded}:task.input
      const start=performance.now()
      const ranked=rankSearch(input,experiment==='explore'||experiment==='encoder'?undefined:experiment)
      const beforeExplore=performance.now()
      const result=experiment==='explore'?exploreOrder(ranked.ordered,
        ranked.ordered.slice(0,80).flatMap(row=>images.get(row.id)??[]),input.encoded.space):{items:ranked.ordered}
      const finish=performance.now(),duration=finish-start
      time.push(duration)
      if(experiment==='explore'){
        if(result.reason)fallbacks[result.reason]=(fallbacks[result.reason]??0)+1
        overhead.push(finish-beforeExplore)
      }
      const ids=result.items.map(row=>row.id)
      if(!compareExact(originals,ids,exact))decreases.add(i)
      if(exact.some(id=>!ids.includes(id)))throw Error('LOST_EXACT_HIT')
      if(ranked.lexical.length!==reference.lexical.length || (experiment!=='encoder'&&
          (ids.length!==originals.length || new Set(ids).size!==ids.length || ids.some(id=>!members.has(id)) ||
           reference.semantic.length!==ranked.semantic.length || ranked.semantic.some((id,index)=>id!==reference.semantic[index]))))throw Error('RANK_INTEGRITY')
      if(report)grades[arm].push(gradeRanking(task.stratum,ids,task.targets,task.reviews))
    }
    return {arm,p95Ms:nearestP95(time),count:time.length,extraP95Ms:overhead.length?nearestP95(overhead):null}
  }
  const rounds=['A','A','A','AB','BA','AB','BA','AB','BA'].map(order=>({
    order,measurements:[...order].map(arm=>measure(arm as Arm))
  }))
  const baseline=rounds.slice(0,3).map(r=>r.measurements[0].p95Ms)
  return {trial,split,eligibleSeries,enoughSeries:strata.every(key=>eligibleSeries[key]>=30),
    rounds,baselineSpreadMs:Math.max(...baseline)-Math.min(...baseline),reference:summarize(grades.A),variant:summarize(grades.B),
    exactRegressions:decreases.size,fallbacks}
}
