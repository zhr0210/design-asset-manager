const mark = (x,y) => {
  const ring = Math.hypot(x-128,y-128)
  const center = Math.abs(x-128)+Math.abs(y-128)
  const body = ring < 108 && ring > 77 || center < 64 && center > 27
  return body ? 0x183c3eff : 0
}
const camera = (x,y) => {
  const roundRect = (w,h,r) => Math.hypot(Math.max(0,Math.abs(x-128)-w+r), Math.max(0,Math.abs(y-141)-h+r)) < r
  const d = Math.hypot(x-123,y-141)
  const body = roundRect(101,66,17) && !roundRect(97,62,13)
  const lens = d < 46 && d > 42 || d < 31 && d > 29
  const strap = x>=45 && x<79 && y>=59 && y<75 && (y<62 || x<48 || x>=76)
  const dot = Math.hypot(x-199,y-101)<5
  return body || lens || strap || dot ? 0x783329ff : 0
}
const landscape = (x,y) => {
  if (x<20 || x>=236 || y<20 || y>=236) return 0
  if (y>=190) return y<199 ? 0xf2cfa2ff : 0x156a78ff
  if (y>=108+Math.abs(x-175)*0.58) return 0x236459ff
  if (y>=87+Math.abs(x-78)*0.77) return 0x64a796ff
  if (Math.hypot(x-173,y-74)<26) return 0xe96934ff
  return 0xfff2daff
}
const swatches = (x,y) => {
  if (y<28 || y>=228 || x<26) return 0
  const strip = Math.floor((x-26)/52)
  if (strip>3 || (x-26)%52>48) return 0
  return [0x173955ff,0x91ac47d0,0xc4504084,0x275e6b58][strip]
}

export const flatArt = {mark,camera,landscape,swatches}

export function sampleShape(shape, noisy = false) {
  const width=256, height=256
  const data = Buffer.alloc(width*height*4)
  let seed = 0x4af3061a
  const random = () => (seed = (Math.imul(1664525,seed)+1013904223)>>>0)/4294967296
  for (let y=0; y<height; y++) for (let x=0; x<width; x++) {
    const i = (width*y+x)*4
    let red=0,green=0,blue=0,alpha=0
    for (let j=0; j<4; j++) for(let k=0; k<4; k++) {
      const rgba = shape(x+(k+0.5)/4,y+(j+0.5)/4)
      const a=rgba&255
      alpha+=a
      red+=(rgba>>>24)*a
      green+=((rgba>>>16)&255)*a
      blue+=((rgba>>>8)&255)*a
    }
    if (!alpha) continue
    data[i]=Math.round(red/alpha)
    data[i+1]=Math.round(green/alpha)
    data[i+2]=Math.round(blue/alpha)
    data[i+3]=Math.round(alpha/16)
    if (noisy) {
      if (random() < 0.018) data.fill(random()<0.5 ? 0 : 255,i,i+3)
      else for (let j=0; j<3; j++) data[i+j] = Math.max(0,Math.min(255,data[i+j]+Math.floor(random()*11)-5))
    }
  }
  return {width,height,data}
}

function holes(mask,w,h) {
  const stack = new Int32Array(w*h)
  let total = 0
  for (let i=0; i<mask.length; i++) {
    if (mask[i]) continue
    let outside=false, n=0
    const visit = k => { if (!mask[k]) { mask[k]=2; stack[n++]=k } }
    visit(i)
    while (n>0) {
      const p=stack[--n], x=p%w, y=Math.floor(p/w)
      if (!x || x===w-1 || !y || y===h-1) outside=true
      if (x) visit(p-1)
      if (x<w-1) visit(p+1)
      if (y) visit(p-w)
      if (y<h-1) visit(p+w)
    }
    if (!outside) total++
  }
  return total
}

export function compareTracing({width,height,data},output) {
  if (output.length !== data.length) throw Error('Output size changed')
  const pixels=width*height
  const left=new Uint8Array(pixels), right=new Uint8Array(pixels)
  let union=0, diff=0, color=0, alpha=0
  for (let i=0; i<pixels; i++) {
    const k=4*i, a=data[k+3], b=output[k+3]
    left[i]=Number(a>=128)
    right[i]=Number(b>=128)
    if (left[i]||right[i]) union++
    if (left[i]!==right[i]) diff++
    alpha+=Math.abs(a-b)
    for (let j=0; j<3; j++) color+=Math.abs((255-data[k+j])*a-(255-output[k+j])*b)/255
  }
  return {holes:holes(left,width,height),tracedHoles:holes(right,width,height),
    contourPercent:100*diff/Math.max(union,1),color:color/(3*pixels),alpha:alpha/pixels}
}

const rings = (x,y) => {
  const distance = dx=>Math.hypot(x-dx,y-128)
  const ink = r=>r>45 && r<66
  return ink(distance(89)) || ink(distance(167)) ? 0x382968ff : 0
}
const letter = (x,y) => {
  if (x<18 || x>=238 || y<54 || y>=202) return 0
  const frame=x<22 || x>=234 || y<58 || y>=198
  const u=Math.abs(x-128)
  const seam=Math.abs(y-147+0.82*u)<2.3 || (u>47 && Math.abs(y-69-1.18*u)<2)
  return frame||seam ? 0x1d4087ff : 0
}
const cabin = (x,y) => {
  if (x<18 || x>=238 || y<18 || y>=238) return 0
  if (y>206) return 0x6a9354ff
  if (Math.abs(x-128)<92 && y>42+Math.abs(x-128)*0.92 && y<=128) return 0x9e3d2bff
  if (Math.abs(x-128)<71 && y>128) {
    if (x>=73 && x<104 && y<171 && y>142) return 0x374c60ff
    if (x>=139 && x<179 && y>147) return 0xa97049ff
    return 0xffc954ff
  }
  return 0xaad6e5ff
}
const discs = (x,y) => {
  const index=Number(x>=128)+2*Number(y>=128)
  const distance=Math.hypot(x%128-64,y%128-64)
  return distance<51 ? [0x269272ff,0x792e9aab,0x24539664,0xf8ad2796][index] : 0
}

export const alternateArt = {rings,letter,cabin,discs}
