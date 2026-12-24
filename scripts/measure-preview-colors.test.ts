import assert from 'node:assert/strict'
import sharp from 'sharp'
import {measurePreviewColors,measurePreviewHistogram} from '../src/main/library-lifecycle/measure-preview-colors'
import {matchPreviewColor} from '../src/main/asset-search/color-match'
const pixels=Buffer.from([255,0,0,255,255,0,0,255,0,0,255,255,0,255,0,0])
const png=await sharp(pixels,{raw:{width:4,height:1,channels:4}}).png().toBuffer()
const first=await measurePreviewColors(png);assert.deepEqual(first,await measurePreviewColors(png));assert.equal(first.colors.reduce((n,c)=>n+c.percentage,0),100);assert.equal(first.colors.length,2);assert.equal(first.colors[0].hex,'#FF0000');assert.equal(first.colors[0].percentage,66.67);assert.equal(first.colors[1].percentage,33.33)
const empty=await sharp({create:{width:2,height:2,channels:4,background:'#00000000'}}).png().toBuffer();assert.deepEqual((await measurePreviewColors(empty)).colors,[])
await assert.rejects(measurePreviewColors(Buffer.from('not an image')))
console.log('Preview colors: deterministic ratios, alpha exclusion, total 100%, empty alpha and decode failure passed')
const histogram=await measurePreviewHistogram(png)
assert.equal(histogram.visibleWeight,3)
assert.ok(matchPreviewColor(histogram,{hex:'#FF0000',minimumPercentage:66,tolerance:15}))
assert.equal(matchPreviewColor(histogram,{hex:'#FF0000',minimumPercentage:67,tolerance:15}),null)
assert.equal(matchPreviewColor(histogram,{hex:'#00FF00',minimumPercentage:1,tolerance:45}),null)
assert.equal(matchPreviewColor(await measurePreviewHistogram(empty),{hex:'#000000',minimumPercentage:1,tolerance:45}),null)
const half=await sharp(Buffer.from([255,0,0,255,0,0,255,128]),{raw:{width:2,height:1,channels:4}}).png().toBuffer()
const measuredHalf=await measurePreviewHistogram(half)
assert.ok(matchPreviewColor(measuredHalf,{hex:'#FF0000',minimumPercentage:66,tolerance:15})?.label.includes('66.58%'))
assert.equal(matchPreviewColor(measuredHalf,{hex:'#FF0000',minimumPercentage:67,tolerance:15}),null)

// Transparent border (>128px downscale) must not bleed transparent RGB into measured swatches.
const borderRaw=Buffer.alloc(256*256*4)
for(let y=0;y<256;y++)for(let x=0;x<256;x++){
 const i=(y*256+x)*4
 if(x>=64&&x<192&&y>=64&&y<192){borderRaw[i]=255;borderRaw[i+3]=255}
 else{borderRaw[i+1]=255}
}
const borderPng=await sharp(borderRaw,{raw:{width:256,height:256,channels:4}}).png().toBuffer()
const borderMeasured=await measurePreviewColors(borderPng)
assert.equal(borderMeasured.sampleWidth,128);assert.equal(borderMeasured.sampleHeight,128)
assert.deepEqual(borderMeasured.colors,[{hex:'#FF0000',percentage:100}])
assert.equal(matchPreviewColor(await measurePreviewHistogram(borderPng),{hex:'#00FF00',minimumPercentage:1,tolerance:45}),null)

// EXIF orientation 6 (90° CW) must orient sample dimensions and match physically rotated pixels.
const orientRaw=Buffer.alloc(40*20*3)
for(let y=0;y<20;y++)for(let x=0;x<40;x++){
 const i=(y*40+x)*3
 if(y<10){orientRaw[i]=255}else{orientRaw[i+2]=255}
}
const exifRotated=await sharp(orientRaw,{raw:{width:40,height:20,channels:3}}).withMetadata({orientation:6}).jpeg({quality:100,chromaSubsampling:'4:4:4'}).toBuffer()
const physicalRotated=await sharp(exifRotated).rotate().jpeg({quality:100,chromaSubsampling:'4:4:4'}).toBuffer()
const exifMeasured=await measurePreviewColors(exifRotated)
const physicalMeasured=await measurePreviewColors(physicalRotated)
assert.equal(exifMeasured.sampleWidth,20);assert.equal(exifMeasured.sampleHeight,40)
assert.deepEqual(exifMeasured,physicalMeasured)

// Scaling invariance & aspect-ratio preservation across >128px and <=128px inputs.
const makeSplit=async(w:number,h:number)=>{
 const buf=Buffer.alloc(w*h*4)
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const i=(y*w+x)*4;const left=x<w*0.75
  buf[i]=left?0x22:0xCC;buf[i+1]=left?0x88:0x44;buf[i+2]=left?0xCC:0x22;buf[i+3]=255
 }
 return sharp(buf,{raw:{width:w,height:h,channels:4}}).png().toBuffer()
}
const largeSplitPng=await makeSplit(320,160)
const largeSplit=await measurePreviewColors(largeSplitPng)
const smallSplit=await measurePreviewColors(await makeSplit(64,32))
assert.equal(largeSplit.sampleWidth,128);assert.equal(largeSplit.sampleHeight,64)
assert.deepEqual(smallSplit.colors,[{hex:'#2288CC',percentage:75},{hex:'#CC4422',percentage:25}])
assert.equal(largeSplit.colors[0].hex,'#2288CC');assert.ok(Math.abs(largeSplit.colors[0].percentage-75)<1)
assert.equal(largeSplit.colors[1].hex,'#CC4422');assert.ok(Math.abs(largeSplit.colors[1].percentage-25)<1)
assert.ok(matchPreviewColor(await measurePreviewHistogram(largeSplitPng),{hex:'#2288CC',minimumPercentage:74.9,tolerance:15}))
assert.ok(matchPreviewColor(await measurePreviewHistogram(largeSplitPng),{hex:'#CC4422',minimumPercentage:24.9,tolerance:15}))

// Embedded CMYK ICC profile converts deterministically to sRGB without failing.
const cmykJpg=await sharp({create:{width:16,height:16,channels:3,background:{r:200,g:80,b:40}}}).withIccProfile('srgb',{attach:true}).toColourspace('cmyk').withIccProfile('cmyk').jpeg({quality:100}).toBuffer()
const cmykMeasured=await measurePreviewColors(cmykJpg)
assert.equal(cmykMeasured.source,'controlled-preview')
assert.equal(cmykMeasured.colors.reduce((n,c)=>n+c.percentage,0),100)
assert.ok(matchPreviewColor(await measurePreviewHistogram(cmykJpg),{hex:cmykMeasured.colors[0].hex,minimumPercentage:99,tolerance:15}))

// Six-color histogram: swatch display caps at 5, while search still matches the 6th minor color and honors ΔE tolerance.
const sixPalette:Array<[number,number,number,number]>=[[220,30,30,18],[30,180,50,18],[30,80,220,18],[230,200,20,18],[180,40,200,18],[20,210,210,10]]
const sixBuf=Buffer.alloc(100*4)
let offset=0
for(const [r,g,b,count] of sixPalette){for(let k=0;k<count;k++){sixBuf[offset]=r;sixBuf[offset+1]=g;sixBuf[offset+2]=b;sixBuf[offset+3]=255;offset+=4}}
const sixPng=await sharp(sixBuf,{raw:{width:100,height:1,channels:4}}).png().toBuffer()
const sixSwatches=await measurePreviewColors(sixPng)
assert.equal(sixSwatches.colors.length,5)
assert.equal(sixSwatches.colors.reduce((n,c)=>n+c.percentage,0),100)
const sixHist=await measurePreviewHistogram(sixPng)
assert.ok(matchPreviewColor(sixHist,{hex:'#14D2D2',minimumPercentage:9.5,tolerance:15}))
assert.equal(matchPreviewColor(sixHist,{hex:'#14D2D2',minimumPercentage:11,tolerance:15}),null)
// Near-color ΔE check: #2288CC vs #105898 (Lab ΔE ≈ 19.56) fails strict (15) and passes medium (30).
const blueHist=await measurePreviewHistogram(await makeSplit(64,32))
assert.equal(matchPreviewColor(blueHist,{hex:'#105898',minimumPercentage:70,tolerance:15}),null)
assert.ok(matchPreviewColor(blueHist,{hex:'#105898',minimumPercentage:70,tolerance:30}))
