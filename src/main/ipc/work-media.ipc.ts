import type {MainIpcHandleRegistrar} from './ipc-registrar'
import {isBrowserContext, type MainInvokeContext} from '../local-host/client-context'
import type {createWorkMediaController} from '../work-mode/work-media-controller'
export function registerWorkMediaIpc(input:{controller?:ReturnType<typeof createWorkMediaController>;handle:MainIpcHandleRegistrar;isMain:(event:MainInvokeContext)=>boolean;owner:(event:MainInvokeContext)=>string}) {
  const denied={success:false,error:'当前会话没有此操作权限。',code:'UNTRUSTED_SENDER'}
  for(const operation of ['open-existing','drag'] as const){
    input.handle('work-files:'+operation,(event,value)=>{
      if(isBrowserContext(event)||!input.isMain(event)||!input.controller)return denied
      const actor=input.owner(event)
      const guard=()=>{if(!input.isMain(event)||input.owner(event)!==actor)throw Error('桌面窗口已变化，请重新核对副本。')}
      return operation==='drag'?input.controller.dragFile(actor,value,guard):input.controller.openFile(actor,value,guard)
    })
  }
  input.handle('work-files:review-image',async(event,value)=>{
    if(!input.isMain(event) || !input.controller)return denied
    const actor=input.owner(event)
    const review=await input.controller.reviewImage(actor,value)
    return input.isMain(event) && input.owner(event)===actor ? review : denied
  })
  input.handle('work-files:list',(event,value)=>input.isMain(event)?input.controller?.listFiles(value)??{success:false,error:'交付服务尚未就绪。'}:denied)
  for(const name of ['status','enable','read','write','cancel','handoff','clear'] as const){
    const channel=name==='handoff'?'work-files:handoff':name==='clear'?'work-files:clear':'work-media:'+name
    input.handle(channel,(event,value)=>{
      if(!input.isMain(event))return denied
      if(name==='handoff'&&isBrowserContext(event)&&(!value||typeof value!=='object'||!('action' in value)||value.action!=='prepare'))return denied
      const controller=input.controller;if(!controller)return{success:false,error:'视频与交付服务尚未就绪。',code:'CAPABILITY_UNAVAILABLE'}
      return name==='write'||name==='cancel'||name==='handoff'?controller[name](input.owner(event),value):controller[name](value)
    })
  }
}
