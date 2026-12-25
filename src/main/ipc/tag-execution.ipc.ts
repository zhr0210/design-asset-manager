import { workspaceOwner } from '../local-host/client-context'
import {TAG_EXECUTION_PREPARE,TAG_EXECUTION_RUN,TAG_EXECUTION_INSPECT,TAG_EXECUTION_CANCEL,TAG_EXECUTION_READ} from '../../shared/contracts/tag-execution.contract'
import {tagExecutionMessage,type createTagExecutionController} from '../independent-tags/tag-execution-controller'
import type {MainIpcHandleRegistrar} from './ipc-registrar'
import type { MainInvokeContext as IpcMainInvokeEvent } from '../local-host/client-context'

export function registerTagExecutionIpc(deps:{controller?:ReturnType<typeof createTagExecutionController>;isMain(event:IpcMainInvokeEvent):boolean;handle:MainIpcHandleRegistrar}){
 const bind=(channel:string,action:(owner:string,input:any)=>unknown)=>deps.handle(channel,async(event,input)=>{
  try{
   if(!deps.controller)throw Error('TAG_EXECUTION_UNAVAILABLE')
   if(!deps.isMain(event))throw Error('TAG_INTENT_SCOPE_EXPIRED')
   return{ok:true,value:await action(workspaceOwner(event),input)}
  }catch(error){return{ok:false,error:tagExecutionMessage(error)}}
 })
 bind(TAG_EXECUTION_PREPARE,(o,i)=>deps.controller!.prepare(o,i))
 bind('tag-execution:discard-review',(o,i)=>deps.controller!.discardReview(o,i))
 bind(TAG_EXECUTION_RUN,(o,i)=>deps.controller!.run(o,i))
 bind(TAG_EXECUTION_INSPECT,(o,i)=>deps.controller!.inspect(o,i))
 bind(TAG_EXECUTION_CANCEL,(o,i)=>deps.controller!.cancel(o,i))
 bind(TAG_EXECUTION_READ,(o,i)=>deps.controller!.read(o,i))
}
