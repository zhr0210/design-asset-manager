import { workspaceOwner } from '../local-host/client-context'
import {TAG_DECISION_PREPARE,TAG_DECISION_CONFIRM,TAG_DECISION_DISCARD} from '../../shared/contracts/tag-decision.contract'
import {tagDecisionMessage,type createTagDecisionController} from '../independent-tags/tag-decision-controller'
import type {MainIpcHandleRegistrar} from './ipc-registrar'
import type { MainInvokeContext as IpcMainInvokeEvent } from '../local-host/client-context'
export function registerTagDecisionIpc(deps:{controller?:ReturnType<typeof createTagDecisionController>;isMain(event:IpcMainInvokeEvent):boolean;handle:MainIpcHandleRegistrar}){
 const bind=(channel:string,action:(owner:string,input:any)=>unknown)=>deps.handle(channel,async(event,input)=>{
  try{
   if(!deps.controller)throw Error('TAG_DECISION_UNAVAILABLE')
   if(!deps.isMain(event))throw Error('TAG_INTENT_SCOPE_EXPIRED')
   return{ok:true,value:await action(workspaceOwner(event),input)}
  }catch(error){return{ok:false,error:tagDecisionMessage(error)}}
 })
 bind('tag-decision:undo',(o,i)=>deps.controller!.undo(o,i))
 bind(TAG_DECISION_PREPARE,(o,i)=>deps.controller!.prepare(o,i));bind(TAG_DECISION_CONFIRM,(o,i)=>deps.controller!.confirm(o,i));bind(TAG_DECISION_DISCARD,(o,i)=>deps.controller!.discard(o,i))
}
