import type { RetrievalQualification } from '../../shared/contracts/retrieval-workspace.contract'
import { validateRetrievalVectors } from './vector-storage'

export const dot=(a:number[],b:number[])=>a.reduce((sum,value,i)=>sum+value*b[i],0)

export async function checkRetrievalSubjects(images:number[][], encode:(texts:string[])=>Promise<number[][]>) {
  const imageVectors=validateRetrievalVectors(images,2)
  const languages:RetrievalQualification['languages']=[],subjectScores:Record<string,number[][]>={}
  for(const [language,texts] of [['zh',['一名身穿橙色太空服的宇航员','红白蓝三色的荷兰国旗']],['en',['an astronaut wearing an orange space suit','the red white blue flag of the Netherlands']],['mixed',['宇航员 astronaut portrait','荷兰 red white blue flag']]] as const){
    const textVectors=validateRetrievalVectors(await encode([...texts]),2)
    const scores=textVectors.map(v=>imageVectors.map(image=>dot(v,image)))
    subjectScores[language]=scores
    const correct=scores.filter((row,i)=>row[i]>row[1-i]).length
    languages.push({language,correct,total:2})
  }
  const imageChecks={correct:imageVectors.filter((v,i)=>dot(v,v)>dot(v,imageVectors[1-i])).length,total:2}
  return {imageChecks,languages,subjectScores}
}
