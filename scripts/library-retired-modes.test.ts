import assert from 'node:assert/strict'
import {withLibraryRoute} from './test-support/library-route'
import {createWorkspaceClient} from '../src/shared/client/workspace-client'

await withLibraryRoute(async page=>{
  page.setDefaultTimeout(4000)
  await page.locator(".asset-open").first().waitFor()
  const absent=async()=>{
    assert.equal(await page.getByRole('button',{name:/工作集|工作模式|工作窗口|专注/}).count(),0)
    assert.equal(await page.locator('.focus-mode').count(),0)
  }
  await absent()
  const open=page.locator('.asset-open').first()
  const large=page.getByRole('dialog',{name:'快速查看'})
  for(const show of [()=>open.press('Space'),()=>open.dblclick()]){
    await show()
    await large.waitFor()
    await absent()
    await page.keyboard.press('Escape')
    await large.waitFor({state:'detached'})
  }
  await open.press('Enter')
  const inspector=page.getByRole('complementary',{name:'素材检查器'})
  await inspector.waitFor()
  await absent()
  await inspector.getByRole('button',{name:'图片笔记',exact:true}).click()
  const notes=page.getByRole('dialog',{name:'图片笔记',exact:true})
  await notes.waitFor()
  assert.equal(await notes.getByRole('button',{name:/上一张|下一张/}).count(),0)
  await notes.getByRole('button',{name:'关闭图片笔记'}).click()
  await page.locator('.select-asset').first().press('Space')
  await absent()
  await page.getByRole('button',{name:'筛选',exact:true}).click()
  assert.equal(await page.getByRole('dialog',{name:'筛选',exact:true}).getByRole('button',{name:/工作集|工作窗口/}).count(),0)
})
const client=createWorkspaceClient({invoke:async()=>{},on:()=>{},removeListener:()=>{}} as any)
assert.ok(!('workSets' in client))
