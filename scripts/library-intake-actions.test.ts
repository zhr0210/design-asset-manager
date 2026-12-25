import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withLibraryRoute } from './test-support/library-route'

await test('a drop while closed or an unsupported selection never dispatches, and recovery takes one action', async () => {
  await withLibraryRoute(async page => {
    const button = (name:string) => page.getByRole('button', { name, exact:true })
    await button('查看 Blue poster').waitFor()
    await page.evaluate(() => {
      const w = window as any
      const client = w.damClient
      const actions = w.actions = [] as string[]
      const plan = {kind:'planned',plan:{confirmable:false,summary:{eligibleCount:0},items:[
        {receivedFileName:'sample.txt', eligibility:{kind:'excluded',code:'unsupported-format'}}
      ]}}
      client.library.dropPrepare = async () => { actions.push('drop'); return plan }
      client.library.addPrepare = async () => { actions.push('pick'); return plan }
      client.library.dropDispatch = client.library.addDispatch = async () => { actions.push('unexpected dispatch') }
      client.libraryRecovery = {
        list:async()=>({success:true,value:{items:[{id:'image',fileName:'Interrupted.png',state:'intake',kind:'copy'}]}}),
        prepare:async()=>{actions.push('prepare');return {success:true,value:{receipt:'continued',kind:'copy'}}},
        run:async(receipt:string)=>{actions.push(receipt);return {success:true}}
      }
      w.drop = () => {
        const dataTransfer = new DataTransfer()
        dataTransfer.items.add(new File(['test'], 'sample.txt'))
        window.dispatchEvent(new DragEvent('dragover',{dataTransfer,cancelable:true}))
        window.dispatchEvent(new DragEvent('drop',{dataTransfer,cancelable:true}))
      }
    })
    const actions = () => page.evaluate(() => (window as any).actions)
    await button('添加素材').click()
    await page.getByText('没有可添加的文件，跳过 1 个').click()
    await page.getByText('sample.txt · 格式不支持').waitFor()
    assert.deepEqual(await actions(),['pick'])
    await button('关闭提示').click()
    await page.evaluate(() => (window as any).drop())
    await page.getByText('没有可添加的文件，跳过 1 个').waitFor()
    await page.getByRole('link',{name:'资料库管理'}).click()
    await button('继续添加').click()
    await button('继续添加').waitFor({state:'detached'})
    await button('关闭素材库').click()
    await button('重新打开上次素材库').waitFor()
    await page.evaluate(() => (window as any).drop())
    await page.getByText('请先创建或打开素材库。',{exact:true}).waitFor()
    assert.deepEqual(await actions(),['pick','drop','prepare','continued'])
  })
})
