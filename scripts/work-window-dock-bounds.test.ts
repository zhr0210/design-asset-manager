import assert from 'node:assert/strict'
import {validateWorkLayout} from '../src/shared/contracts/work-set.contract'
import {recoverWorkBounds,recoverCardBounds,nativeShelfLayout,visibleWorkBounds,dockWorkBounds,expandedWorkBounds} from '../src/main/work-mode/work-window-bounds'
const area={x:0,y:24,width:1200,height:800},normal={x:200,y:100,width:420,height:640,pinned:true,open:true}
assert.deepEqual(validateWorkLayout(normal),normal,'old JSON layout gains no extra fields')
const left=dockWorkBounds(normal,'left',[area]);assert.equal(left.x,0);assert.equal(left.width,72);assert.equal(left.height,160);assert.deepEqual(left.dock,{edge:'left',normalBounds:{x:200,y:100,width:420,height:640}})
assert.deepEqual(validateWorkLayout(JSON.parse(JSON.stringify(left))),left)
assert.deepEqual(expandedWorkBounds(left,[area]),normal)
const right=dockWorkBounds(normal,'right',[area]);assert.equal(right.x,1128)
const relocated=visibleWorkBounds({...right,x:9999,y:9999},[{x:40,y:50,width:800,height:600}]);assert.equal(relocated.x,768);assert.equal(relocated.y,490);assert.deepEqual(relocated.dock,right.dock,'recovery retains original expansion record')
const expanded=expandedWorkBounds(relocated,[{x:40,y:50,width:800,height:600}]);assert.equal(expanded.width,420);assert.equal(expanded.height,600);assert.equal(expanded.y,50);assert.equal('dock'in expanded,false)
for(const invalid of [{...normal,width:72},{...normal,height:160},{...left,width:73},{...left,dock:{edge:'top',normalBounds:normal}},{...left,dock:{edge:'left',normalBounds:{x:0,y:0,width:72,height:160}}},{...left,dock:{...left.dock!,unexpected:true}},{...left,dock:{...left.dock!,normalBounds:{...left.dock!.normalBounds,x:NaN}}}])assert.throws(()=>validateWorkLayout(invalid))
console.log('Dock layout parser/bounds: unchanged old JSON, strict compact/normal bounds and edge, reversible expansion, bounded work-area recovery retaining expansion record. Pure geometry fixture; no physical display qualification.')

const west={x:-1440,y:-96,width:1440,height:940}
const east={x:1200,y:24,width:1280,height:750}
const areas=[area,west,east]
for(const [side,x] of [['left',12],['right',968]] as const){
  const shelf={...normal,x,width:220,height:240,presentation:'compact' as const}
  const docked=dockWorkBounds(shelf,side,[area],'edge-slide')
  const expectedX=side==='left'?12:area.width-232
  assert.equal(expandedWorkBounds(docked,areas).x,expectedX,'expansion follows the exposed strip, even with an adjacent display')
  assert.deepEqual(recoverWorkBounds(docked,[area]),docked)
  for(const moved of [recoverWorkBounds(docked,areas),nativeShelfLayout(docked,areas)]){
    assert.equal(moved.dock,undefined,'do not hide a shelf on an adjacent display after hot-plug')
    assert.equal(moved.x,expectedX)
    assert.equal(moved.pinned,true)
  }
  assert.equal(dockWorkBounds(shelf,side,areas,'edge-slide').dock,undefined)
  const below={...east,y:400}
  assert.ok(dockWorkBounds(shelf,'right',[area,below],'edge-slide').dock,'offset screen leaves this edge clear')
}
for(const [side,x] of [['left',1080],['right',-80]] as const){
  const shelf={...normal,x,width:220,height:240,presentation:'compact' as const}
  const docked=dockWorkBounds(shelf,side,side==='left'?[area,east]:[area,west],'edge-slide')
  assert.equal(docked.x,side==='left'?-185:1165,'dock targets screen with most of the expanded shelf')
}
const span={...normal,x:-180,y:90}
assert.deepEqual(recoverWorkBounds(span,areas),span,'a user can straddle two adjacent screens')
const large={...normal,x:1290,y:60,width:1100,height:690}
assert.deepEqual(recoverWorkBounds(large,areas),large,'unrelated displays keep their own DIPs')
assert.deepEqual(recoverWorkBounds(large,[]),large,'no fictitious screen during wakeup')
assert.deepEqual(recoverWorkBounds(large,[area]),{...large,x:100,y:60},'disconnected external display')
const resized={x:1200,y:24,width:660,height:400}
assert.deepEqual(recoverWorkBounds(large,[area,resized]),{...large,x:1200,y:24,width:660,height:400})
const card={x:-1300,y:-84,width:440,height:730}
assert.deepEqual(recoverCardBounds(card,areas),card)
assert.deepEqual(recoverCardBounds(card,[area]),{...card,x:0,y:24})
assert.deepEqual(recoverCardBounds({...card,x:1280,y:22},[resized]),{x:1280,y:24,width:440,height:450})
assert.deepEqual(recoverCardBounds(card,[]),card)
