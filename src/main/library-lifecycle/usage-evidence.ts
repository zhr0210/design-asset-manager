import sharp from 'sharp'
import {DOMParser, type Element as XmlElement} from '@xmldom/xmldom'
import type {UsageEvidence} from '../../shared/contracts/asset-usage.contract'

function field(value: string) {
  const text = value.replace(/\s+/gu,' ').trim()
  if (!text) return undefined
  if (/(?:^|\s)(?:file:|[a-z]:[\\/]|\\\\|~\/|\/\S+\/)/iu.test(text) ||
      /https?:\/\/\S*[?#@]/iu.test(text)) throw Error('PRIVATE_USAGE_FIELD')
  if (text.length > 2048 || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(text)) throw Error('INVALID_USAGE_FIELD')
  return text
}

// Only IFD0 Artist and Copyright belong in the review. Do not traverse GPS, previews or maker notes.
export function exifUsage(input: Buffer): UsageEvidence['exif'] {
  const bytes = input.subarray(input.subarray(0,6).toString('ascii')==='Exif\0\0' ? 6 : 0)
  const order = bytes.toString('ascii',0,2)
  const short = (offset: number) => order==='II' ? bytes.readUInt16LE(offset) : bytes.readUInt16BE(offset)
  const word = (offset: number) => order==='II' ? bytes.readUInt32LE(offset) : bytes.readUInt32BE(offset)
  if (!['II','MM'].includes(order) || short(2)!==42) throw Error('INVALID_IFD')
  const start = word(4), count = short(start)
  if (start<8 || count>2048 || start+2+count*12>bytes.length) throw Error('INVALID_IFD')
  const result: NonNullable<UsageEvidence['exif']> = {}
  for (let i=0;i<count;i++) {
    const item = start+2+i*12
    const id = short(item)
    if (id!==0x013b && id!==0x8298) continue
    const size = word(item+4)
    const offset = size<=4 ? item+8 : word(item+8)
    if (short(item+2)!==2 || size>4096 || offset+size>bytes.length) throw Error('INVALID_USAGE_FIELD')
    const key = id===0x013b ? 'author' : 'copyright'
    const text = field(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(offset,offset+size)).replace(/\0+$/u,'').replace(/\0/gu,' · '))
    if (text && result[key] && result[key]!==text) throw Error('AMBIGUOUS_USAGE_FIELD')
    if (text) result[key]=text
  }
  return result
}

const rdf = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#'
const dc = 'http://purl.org/dc/elements/1.1/'
const tags = [
  ['author',dc,'creator'],
  ['source',dc,'source'],
  ['copyright',dc,'rights'],
  ['terms','http://ns.adobe.com/xap/1.0/rights/','UsageTerms'],
  ['version','http://ns.adobe.com/xap/1.0/mm/','VersionID']
] as const

function children(node: XmlElement) {
  return Array.from(node.childNodes).filter((child): child is XmlElement=>child.nodeType===1)
}

function xmpValues(node: XmlElement) {
  const nested = children(node)
  if (!nested.length) return [node.textContent ?? '']
  if (nested.length!==1 || nested[0].namespaceURI!==rdf || !['Seq','Bag','Alt'].includes(nested[0].localName??'')) throw Error('INVALID_XMP_LIST')
  const items = children(nested[0])
  if (items.length>32) throw Error('INVALID_XMP_LIST')
  return items.map(item=>{
    if (item.namespaceURI!==rdf || item.localName!=='li' || children(item).length) throw Error('INVALID_XMP_VALUE')
    return item.textContent ?? ''
  })
}

export function xmpUsage(input: Buffer): UsageEvidence['xmp'] {
  if (input.length > 256*1024) throw Error('XMP_TOO_LARGE')
  const xml = new TextDecoder('utf-8',{fatal:true}).decode(input)
  if (/<!DOCTYPE|<!ENTITY/i.test(xml) || xml.split('<',4098).length>4097) throw Error('INVALID_XMP')
  const doc = new DOMParser({onError:()=>{throw Error('INVALID_XMP')}}).parseFromString(xml,'application/xml')
  const result: NonNullable<UsageEvidence['xmp']> = {}
  for (const d of Array.from(doc.getElementsByTagNameNS(rdf,'Description'))) {
    if (d.parentNode?.nodeType!==1 || (d.parentNode as XmlElement).localName!=='RDF' || (d.parentNode as XmlElement).namespaceURI!==rdf) continue
    for (const [key,uri,tag] of tags) {
      const raw = d.getAttributeNS(uri,tag)
      const values = children(d).filter(child=>child.namespaceURI===uri && child.localName===tag).flatMap(xmpValues)
      if (raw) values.unshift(raw)
      const items = [...new Set(values.map(field).filter(Boolean))]
      if (!items.length) continue
      const text = field(items.join('、'))
      if (result[key] && result[key]!==text) throw Error('AMBIGUOUS_USAGE_FIELD')
      if (text) result[key]=text
    }
  }
  return result
}

export async function readUsageEvidence(bytes: Uint8Array): Promise<UsageEvidence> {
  const {exif,xmp} = await sharp(bytes,{limitInputPixels:50_000_000}).metadata()
  const data: UsageEvidence = {checked:true}
  const failed: string[] = []
  try { if (exif) data.exif = exifUsage(exif) } catch { failed.push('EXIF') }
  try { if (xmp) data.xmp = xmpUsage(xmp) } catch { failed.push('XMP') }
  if (failed.length) data.problem = failed.join('、')+' 信息未能完整读取，请核对来源。'
  return data
}
