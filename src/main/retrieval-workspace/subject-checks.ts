import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import type { RetrievalQualification } from '../../shared/contracts/retrieval-workspace.contract'
import { validateRetrievalVectors } from './vector-storage'

const subjects = [
  ['astronaut.jpg','e54bf41617611bb18a83e8b8dd5ab49ac32b6b9fa25be5b507343da78ea29b9c'],
  ['flag.jpg','80c6f7565f45f9e51c4c0e288521136dad77e14c4b739af746c46858ecda4ead']
] as const

export async function readSubjectImages(runner:string){
  const images:Buffer[]=[]
  for (const [name,sha] of subjects) {
    const bytes=await fs.readFile(path.join(path.dirname(runner),'retrieval_probe',name))
    if(createHash('sha256').update(bytes).digest('hex')!==sha)throw Error('RETRIEVAL_PROBE_CHANGED')
    images.push(bytes)
  }
  return images
}

export const subjectQuestions = [
  ['zh',['一名身穿橙色太空服的宇航员','红白蓝三色的荷兰国旗']],
  ['en',['an astronaut wearing an orange space suit','the red white blue flag of the Netherlands']],
  ['mixed',['宇航员 astronaut portrait','荷兰 red white blue flag']]
] as const

export const dot=(a:number[],b:number[])=>a.reduce((sum,value,i)=>sum+value*b[i],0)

export async function checkRetrievalSubjects(images:number[][], encode:(texts:string[])=>Promise<number[][]>) {
  const imageVectors=validateRetrievalVectors(images,2)
  const languages:RetrievalQualification['languages']=[],subjectScores:Record<string,number[][]>={}
  for(const [language,texts] of subjectQuestions){
    const textVectors=validateRetrievalVectors(await encode([...texts]),2)
    const scores=textVectors.map(v=>imageVectors.map(image=>dot(v,image)))
    subjectScores[language]=scores
    const correct=scores.filter((row,i)=>row[i]>row[1-i]).length
    languages.push({language,correct,total:2})
  }
  const imageChecks={correct:imageVectors.filter((v,i)=>dot(v,v)>dot(v,imageVectors[1-i])).length,total:2}
  return {imageChecks,languages,subjectScores}
}
