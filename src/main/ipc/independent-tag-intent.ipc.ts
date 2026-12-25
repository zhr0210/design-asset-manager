import { workspaceOwner } from '../local-host/client-context'
import { TAG_INTENT_PREPARE,TAG_INTENT_CONFIRM,TAG_INTENT_READ } from '../../shared/contracts/independent-tag-intent.contract'
import { tagIntentMessage, type createTagIntentController } from '../independent-tags/tag-intent-controller'
import type { MainIpcHandleRegistrar } from './ipc-registrar'
import type { MainInvokeContext as IpcMainInvokeEvent } from '../local-host/client-context'

export function registerTagIntentIpc(deps:{ controller?:ReturnType<typeof createTagIntentController>; isMain(event:IpcMainInvokeEvent):boolean; handle:MainIpcHandleRegistrar }) {
  const bind=(channel:string,action:(owner:string,input:any)=>unknown)=>deps.handle(channel,async(event,input)=>{
    try {
      if (!deps.controller) throw Error('TAG_INTENT_UNAVAILABLE')
      if (!deps.isMain(event)) throw Error('TAG_INTENT_SCOPE_EXPIRED')
      return {ok:true,value:await action(workspaceOwner(event),input)}
    } catch(error) { return {ok:false,error:tagIntentMessage(error)} }
  })
  bind(TAG_INTENT_PREPARE,(owner,input)=>deps.controller!.prepare(owner,input))
  bind(TAG_INTENT_CONFIRM,(owner,input)=>deps.controller!.confirm(owner,input))
  bind(TAG_INTENT_READ,(_owner,input)=>deps.controller!.read(input))
}
