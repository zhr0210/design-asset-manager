import type { SearchOptions } from './useHostAssetSearch'

export interface CanvasBookmark {
  query: string
  site: string
  tags: string[]
  options: SearchOptions
  quick: string[]
  category: string
  order: string[]
  focusId?: string
  inspect: boolean
  neighborIds: string[]
  offset?: number
  scrollTop: number
  depth: number
  at: number
}
export interface CanvasLocation {
  destination:'all'|'folders'|'work'|'trash'
  folder?:string
  ai?:string
  palettes?:boolean
  bookmark?:CanvasBookmark
}
export interface CanvasSession {history:CanvasLocation[];cursor:number;density:number;quick:string[];category:string;scrollTop:number}
let snapshot:{scope:string;value:CanvasSession}|null=null

export function pushLocation(history:CanvasLocation[],cursor:number,leaving:CanvasLocation,next:CanvasLocation) {
  // Bound retained searches to the most recent navigation steps in this renderer.
  return [...history.slice(0,cursor),leaving,next].slice(-32)
}
export function rememberSearch(options:SearchOptions):SearchOptions {
  return options.example?.grant ? {...options,example:{}} : options
}
export function holdCanvasSession(scope:string,value:CanvasSession){
  if(!scope.startsWith('['))return
  const copy=structuredClone(value)
  for(const {bookmark} of copy.history)if(bookmark)bookmark.options=rememberSearch(bookmark.options)
  snapshot={scope,value:copy}
}
export function readCanvasSession(scope:string):CanvasSession|null{return snapshot?.scope===scope?structuredClone(snapshot.value):null}
let assistantInput: {scope: string; question: string} | null = null
export function holdAssistantInput(scope: string, question: string) {
  assistantInput = question ? { scope, question } : null
}
export function readAssistantInput(scope: string) {
  return scope === assistantInput?.scope ? assistantInput.question : ''
}
export function clearCanvasSession(){snapshot=null; assistantInput=null}
