import type {Locator} from 'playwright'
import sharp from 'sharp'

// The <img> box also contains letterboxing, potentially including the outer focus ring.
export async function renderedArtwork(image:Locator) {
  const size=await image.evaluate(async(el:HTMLImageElement)=>{
    await el.decode()
    if(getComputedStyle(el).objectFit!=='contain')throw Error('Unexpected image fit')
    return {width:el.naturalWidth,height:el.naturalHeight}
  })
  const box=await image.screenshot()
  const {width,height}=await sharp(box).metadata()
  const scale=Math.min(width/size.width,height/size.height)
  const left=Math.ceil((width-size.width*scale)/2)
  const top=Math.ceil((height-size.height*scale)/2)
  const pixels=await sharp(box).extract({left,top,width:width-2*left,height:height-2*top}).png().toBuffer()
  return {box,pixels}
}
