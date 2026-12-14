import {runComparison,type Task} from './test-support/retrieval-experiment'
import {strata} from './test-support/retrieval-comparison'

// The synthetic control repeats the same geometry in a different basis. No model conclusions.
const basis=(i:number)=>Array.from({length:768},(_,j)=>Number(i===j))
const phrases=['海边 日落','beach sunset','海边 sunset','']
const assets=Array.from({length:100},(_,i)=>({
  id:'image-'+i,view:'r-'+i,createdAt:'2026-12-01',fileType:'png',
  title:i<3?phrases[i]:i%3===0?'beach sunset 海边 日落 '+i:'study-'+i,
  tagAliases:i%5===0?phrases.slice(0,3):[],aiOcrText:i===4?'日落 海边 beach sunset':''
}))
const encoding=(space:string,offset:number)=>({
  images:assets.map(({id,view},i)=>({id,view,space,vector:basis(offset+(i%11))})),
  encoded:{space,vector:basis(offset)}
})
const tasks:Task[]=strata.map((stratum,i)=>({
  id:String(i),stratum,targets:[assets[i].id,assets[11].id],series:'seaside',split:'tune',
  views:assets.map(a=>a.view),input:{
    assets,permitted:new Set(assets.slice(0,90).map(a=>a.id)),
    request:{mode:i===3?'image':'hybrid',query:phrases[i],tagScope:'confirmed-only'},
    ...encoding('control',0)
  },
  candidate:encoding('basis-change',20)
}))

const results=['encoder','phrase','field','boundary','explore'].map(method=>
  runComparison(tasks,method as Parameters<typeof runComparison>[1],'tune'))
console.log(JSON.stringify({kind:'synthetic-scoring-control',eligibleAssets:90,
  realEncoders:'NOT_RUN',coldStart:'NOT_RUN',blindReview:'NOT_RUN',holdout:'NOT_RUN',
  timing:'in-memory filtering, scoring and ranking only',results}))
