export type PublicModelFetch = (url: string, init: RequestInit) => Promise<Response>
export const CHINA_MODEL_MIRROR = 'https://modelscope.cn'
export interface ChinaMirrorFile { name: string; bytes: number; sha256: string; revision: string; downloadUrl: string }
const approved = new Set(['modelscope.cn','www.modelscope.cn','cdn-lfs-cn-1.modelscope.cn'])
export function assertChinaModelUrl(value: string) {
  const url=new URL(value)
  if(url.protocol!=='https:'||url.username||url.password||url.port||!approved.has(url.hostname)) throw Error('MODEL_SOURCE_REDIRECT_REJECTED')
}
/** Follow only the approved domestic storage hosts, including on resumed reads.
 * Temporary CDN signatures stay inside this request and are never persisted. */
export async function openChinaMirrorFile(file: ChinaMirrorFile, offset: number, fetch: PublicModelFetch, signal: AbortSignal) {
  let url=file.downloadUrl
  for(let redirects=0;redirects<=5;redirects++) {
    assertChinaModelUrl(url)
    const response=await fetch(url,{signal,method:'GET',credentials:'omit',redirect:'manual',headers:{
      'Accept-Encoding':'identity',...(offset?{Range:`bytes=${offset}-`}:{})}})
    if(![301,302,303,307,308].includes(response.status))return response
    const location=response.headers.get('location');await response.body?.cancel()
    if(!location)throw Error('MODEL_SOURCE_REDIRECT_REJECTED')
    url=new URL(location,url).href
  }
  throw Error('MODEL_SOURCE_REDIRECT_REJECTED')
}
