import assert from 'node:assert/strict'

export async function checkTextContrast(locator, pseudo = null) {
  await locator.first().waitFor({state:'visible'})
  const samples = await locator.evaluateAll((elements, pseudo) => {
    const rgba = color => {
      const [r,g,b,a=1] = color.match(/[.\d]+/g).map(Number)
      return [r,g,b,a]
    }
    const over = ([r,g,b,a], base) => [r,g,b].map((v,i)=>v*a+base[i]*(1-a))
    const luminance = color => {
      const [r,g,b]=color.map(v=>v/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4)
      return 0.2126*r+0.7152*g+0.0722*b
    }
    return elements.filter(node=>node.getClientRects().length).map(node=>{
      const style=getComputedStyle(node,pseudo)
      const ink=rgba(style.color)
      ink[3]*=Number(style.opacity)
      const layers=[]
      for(let item=node;item;item=item.parentElement)layers.unshift(rgba(getComputedStyle(item).backgroundColor))
      let minimum=Infinity
      for(let shade=0;shade<=255;shade++){
        const paper=layers.reduce((base,layer)=>over(layer,base),[shade,shade,shade])
        const a=luminance(paper),b=luminance(over(ink,paper))
        minimum=Math.min(minimum,(Math.max(a,b)+0.05)/(Math.min(a,b)+0.05))
      }
      return {color:style.color,minimum}
    })
  },pseudo)
  assert.ok(samples.length>0)
  const weakest=samples.reduce((a,b)=>a.minimum<b.minimum?a:b)
  assert.ok(weakest.minimum>=4.5, 'Text contrast on neutral backgrounds '+JSON.stringify(weakest))
  return weakest
}
