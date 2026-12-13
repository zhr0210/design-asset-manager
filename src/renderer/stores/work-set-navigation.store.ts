import {create} from 'zustand'
import type {WindowLocation} from '../asset-workspace-session.internal'
import type {Asset} from './asset.store'
interface WorkNavigation {request:(WindowLocation & {asset?:Asset})|null;receive:(request:NonNullable<WorkNavigation['request']>)=>void;clear:()=>void}
export const useWorkSetNavigation=create<WorkNavigation>(set=>({request:null,receive:request=>set({request}),clear:()=>set({request:null})}))
