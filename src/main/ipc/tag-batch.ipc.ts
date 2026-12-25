import { workspaceOwner } from '../local-host/client-context'
import * as C from '../../shared/contracts/tag-batch.contract'
import {tagExecutionMessage} from '../independent-tags/tag-execution-controller'
import type {createTagBatchController} from '../independent-tags/tag-batch-controller'
import type {MainIpcHandleRegistrar} from './ipc-registrar'
import type { MainInvokeContext as IpcMainInvokeEvent } from '../local-host/client-context'
export function registerTagBatchIpc(deps:{controller?:ReturnType<typeof createTagBatchController>;isMain(event:IpcMainInvokeEvent):boolean;handle:MainIpcHandleRegistrar}){
 const bind=(channel:string,action:(owner:string,input:any)=>unknown)=>deps.handle(channel,async(event,input)=>{
  try{
   if(!deps.controller)throw Error('TAG_BATCH_UNAVAILABLE')
   if(!deps.isMain(event))throw Error('TAG_INTENT_SCOPE_EXPIRED')
   return{ok:true,value:await action(workspaceOwner(event),input)}
  }catch(error){return{ok:false,error:tagExecutionMessage(error)}}
 })
 bind(C.TAG_BATCH_PREPARE,(o,i)=>deps.controller!.prepare(o,i));bind(C.TAG_BATCH_RUN,(o,i)=>deps.controller!.run(o,i));bind(C.TAG_BATCH_DISCARD,(o,i)=>deps.controller!.discard(o,i));bind(C.TAG_BATCH_INSPECT,(o,i)=>deps.controller!.inspect(o,i));bind(C.TAG_BATCH_CANCEL,(o,i)=>deps.controller!.cancel(o,i))
}
