import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface GatewayModel {
  name: string; command: string[]; fingerprint: string; memoryBytes: number; idleSeconds: number; parallel: number; startSeconds: number
  maxImages?: number; ready?: string; transport?: 'stdio' | 'http'; env?: Record<string, string>
}
export interface GatewayConfig {
  listen: string; port: number; keySha256: string
  models: Partial<Record<'analysis' | 'assistant' | 'embeddings', GatewayModel>>
}
export interface Gateway { server: Server; listen(): Promise<AddressInfo>; close(): Promise<void> }
export function createGateway(input: GatewayConfig, env?: { availableBytes?: () => Promise<number> | number }): Gateway
