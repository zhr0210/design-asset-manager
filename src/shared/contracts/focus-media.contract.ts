export const focusMediaPrefix='dam-workmedia://focus/'

export function parseFocusReference(path:string){
  const parts=path.split('/').map(decodeURIComponent)
  if(parts.length!==4||parts.some(part=>!/^[A-Za-z0-9][A-Za-z0-9._:~-]{0,255}$/.test(part)))throw Error('MEDIA_DENIED')
  const [libraryIdentity,generation,assetId,revision]=parts
  return {libraryIdentity,generation,assetId,revision}
}
