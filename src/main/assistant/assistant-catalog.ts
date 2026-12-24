import { createHash } from 'node:crypto'
import {
  assistantModel,
  assistantQuants,
  assistantRepository,
  type AssistantQuant,
  type AssistantEngine,
} from '../../shared/contracts/assistant.contract'
import type {
  AssistantCatalog,
  AssistantBundle,
  AssistantPart,
} from '../../shared/contracts/assistant-models.contract'
import type { AiDeviceResourceSample } from '../../shared/contracts/local-ai-resources.contract'
import { platformEngine } from './assistant-model'
import pins from './qwen4-artifacts.json'

export interface AssistantDevice {
  platform: NodeJS.Platform
  arch: string
  version: string
  processor: string
  memory: number
  devices: AiDeviceResourceSample[]
}
export function pinnedBytes(files: readonly AssistantPart[]) {
  return [...new Map(files.map(f => [f.sha256, f.bytes])).values()].reduce((a, b) => a + b, 0)
}
export function assistantBundle(engine: AssistantEngine, quant: AssistantQuant): AssistantBundle {
  if (!assistantQuants.includes(quant) || !['Splash', 'Strata'].includes(engine))
    throw Error('ASSISTANT_UNKNOWN_BUNDLE')
  const splash = engine === 'Splash'
  const revision = splash ? pins.revision : pins.strataRevision
  const weights = pins.weights[quant],
    ple = weights.ple as keyof typeof pins.ple
  const base = assistantModel + '-' + quant
  const files: AssistantPart[] = [
    {
      role: 'weights',
      folder: quant,
      name: base + '-00001-of-00002.gguf',
      bytes: weights.bytes,
      sha256: splash ? weights.sha256 : weights.strataSha256,
    },
    { role: 'ple', folder: quant, name: base + '-00002-of-00002.gguf', ...pins.ple[ple] },
    { role: 'projector', folder: '', name: 'mmproj-BF16.gguf', ...pins.projector },
  ]
  if (splash)
    files.push(
      { role: 'draft-config', folder: 'DFlash2', name: 'config.json', ...pins.draftConfig },
      { role: 'draft', folder: 'DFlash2', name: 'model.safetensors', ...pins.draftModel },
    )
  const fingerprint = createHash('sha256')
    .update(
      JSON.stringify([
        assistantRepository,
        revision,
        engine,
        splash ? pins.splash : pins.strata,
        splash ? pins.draftRevision : null,
        quant,
        files,
      ]),
    )
    .digest('hex')
  return {
    quant,
    ple,
    repository: assistantRepository,
    revision,
    standard: splash || pins.strataStandard.includes(quant),
    files,
    fingerprint,
    bytes: pinnedBytes(files),
  }
}
const validBytes = (n: number | null): n is number => Number.isSafeInteger(n) && n !== null && n > 0
export function deviceEligibility(d: AssistantDevice): string {
  if (!validBytes(d.memory)) return '暂时无法确认本机内存。'
  if (d.platform === 'darwin') {
    const chip = /^Apple M(\d+)(?:\s|$)/i.exec(d.processor.trim())
    if (d.arch !== 'arm64' || !chip || Number(chip[1]) < 3) return '官方 Splash 1.7.6 需要 Apple M3 或更新芯片。'
    const version = /^(\d+)\.(\d+)(?:\.\d+)?$/.exec(d.version)
    if (!version || +version[1] < 26 || (+version[1] === 26 && +version[2] < 4))
      return '需要 macOS 26.4 或更新版本。'
    if (d.memory < 24 * 1024 ** 3) return '本次对照至少需要 24 GB 统一内存。'
    return ''
  }
  if (d.platform === 'win32') {
    if (d.arch !== 'x64') return '本次 Strata 对照仅覆盖 Windows x64。'
    if (
      !d.devices.some(
        g =>
          g.state === 'known' &&
          g.source === 'nvidia-smi' &&
          g.topology === 'dedicated' &&
          g.driver &&
          g.computeCapability &&
          validBytes(g.freeBytes) &&
          validBytes(g.totalBytes) &&
          g.freeBytes <= g.totalBytes,
      )
    )
      return '需要确认 NVIDIA 独立显卡、驱动和可用显存。'
    return ''
  }
  return '此系统暂无本机助手验证方案。'
}
export function assistantCatalog(d: AssistantDevice): AssistantCatalog {
  const engine = platformEngine(d.platform),
    splash = engine === 'Splash',
    reason = deviceEligibility(d)
  return {
    engine,
    engineVersion: splash ? '1.7.6' : engine ? '0.2.29' : '',
    engineRevision: splash ? pins.splash : engine ? pins.strata : '',
    archives: engine && engine !== 'Host' ? pins[engine] : [],
    ...(splash ? { draftRevision: pins.draftRevision } : {}),
    processor: d.processor,
    version: d.version,
    memory: d.memory,
    devices: d.devices.map(({ name, driver, state, topology, totalBytes, freeBytes }) => ({
      name,
      driver,
      topology,
      totalBytes,
      freeBytes: state === 'known' ? freeBytes : null,
    })),
    eligible: !reason,
    reason,
    bundles: engine && engine !== 'Host' ? assistantQuants.map(quant => assistantBundle(engine, quant)) : [],
    recommendation: null,
    active: null,
  }
}
