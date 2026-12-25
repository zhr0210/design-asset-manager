import { INFERENCE_HOST_ID } from '../../shared/contracts/inference-host.contract'
import { RETIRED_MANAGED_VISION_ID } from '../../shared/constants/retired-managed-vision'
import type { SettingsServicePort } from '../ipc/settings.ipc'

/** Turns off a saved Qwen3-VL connection and moves its tasks to the connected host, or leaves them unassigned without one. */
export function retireManagedVision(settings: Pick<SettingsServicePort, 'getSettings' | 'saveSettings'>) {
  const { aiBackends: backends = [], aiTaskModels: tasks = {} } = settings.getSettings()
  const saved = backends.find(backend => backend.id === RETIRED_MANAGED_VISION_ID)
  const active = saved && (saved.enabled || saved.capabilities.vision || saved.capabilities.jsonOutput)
  const held = Object.values(tasks).some(choice => choice?.backendId === RETIRED_MANAGED_VISION_ID)
  if (!active && !held) return
  const host = backends.find(backend => backend.id === INFERENCE_HOST_ID && backend.enabled && backend.defaultModel)
  const reassigned = Object.entries(tasks).flatMap(([task, choice]) => {
    if (choice?.backendId !== RETIRED_MANAGED_VISION_ID) return [[task, choice]]
    // The host analyses and tags pictures. It does not write reverse prompts.
    return host && task !== 'reverse' ? [[task, { backendId: host.id, model: host.defaultModel }]] : []
  })
  try {
    settings.saveSettings({ aiTaskModels: Object.fromEntries(reassigned), aiBackends: backends.map(backend => backend === saved
      ? { ...saved, enabled: false, capabilities: { ...saved.capabilities, vision: false, jsonOutput: false } } : backend) })
  } catch {
    // An unwritable settings file must not stop the app. The connection service refuses this id either way.
  }
}
