import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {
  type AiConsoleModelReadinessDisplayInput,
  projectAiConsoleGpuDisplay,
  projectAiConsoleModelReadinessDisplay,
  projectAiConsoleDependencyInstallCopy,
  projectDependencyInstallFailedPackageMessage,
  projectDependencyInstallFailureMessage
} from '../src/shared/workflows/ai-console-overview.workflow'

const unknownGpu = projectAiConsoleGpuDisplay({ telemetryTrusted: false })
assert.equal(unknownGpu.riskTone, 'warn')
assert.equal(unknownGpu.statusLabel, '未知')
assert.equal(unknownGpu.healthLabel, '未知')
assert.equal(unknownGpu.valueLabel, 'Unknown')
assert.equal(unknownGpu.captionLabel, '暂无可信物理显存指标')
assert.equal(unknownGpu.deviceLabel, '物理 GPU 状态未识别')
assert.equal(unknownGpu.barWidthPercent, 0)

const safeGpu = projectAiConsoleGpuDisplay({
  telemetryTrusted: true,
  deviceName: 'Apple M-series GPU',
  totalMb: 32768,
  freeMb: 24576,
  usagePercent: 25,
  maxGpuMemoryUsagePercent: 90,
  minFreeVramGBBeforeQwen8B: 8
})
assert.equal(safeGpu.riskTone, 'good')
assert.equal(safeGpu.statusLabel, '安全')
assert.equal(safeGpu.healthLabel, '正常')
assert.equal(safeGpu.valueLabel, '8.0 GB / 32.0 GB')
assert.equal(safeGpu.captionLabel, '当前占用 25%，可用 24.0 GB')
assert.equal(safeGpu.freeLabel, '24.0 GB')
assert.equal(safeGpu.totalLabel, '32.0 GB')
assert.equal(safeGpu.barToneClass, 'bg-emerald-500')
assert.equal(safeGpu.barWidthPercent, 25)

const highUsageGpu = projectAiConsoleGpuDisplay({
  telemetryTrusted: true,
  totalMb: 32768,
  freeMb: 1024,
  usagePercent: 95,
  maxGpuMemoryUsagePercent: 90,
  minFreeVramGBBeforeQwen8B: 8
})
assert.equal(highUsageGpu.riskTone, 'bad')
assert.equal(highUsageGpu.statusLabel, '高负载')
assert.equal(highUsageGpu.healthLabel, '关注')
assert.equal(highUsageGpu.barToneClass, 'bg-rose-500')

const lowFreeGpu = projectAiConsoleGpuDisplay({
  telemetryTrusted: true,
  totalMb: 32768,
  freeMb: 4096,
  usagePercent: 60,
  maxGpuMemoryUsagePercent: 90,
  minFreeVramGBBeforeQwen8B: 8
})
assert.equal(lowFreeGpu.riskTone, 'warn')
assert.equal(lowFreeGpu.statusLabel, '未知')
assert.equal(lowFreeGpu.healthLabel, '未知')
assert.equal(lowFreeGpu.barToneClass, 'bg-amber-400')

const readyModelInput: AiConsoleModelReadinessDisplayInput = {
  localModelEvidenceCount: 3,
  currentModelReady: true,
  workerOffline: false
}
assert.deepEqual(projectAiConsoleModelReadinessDisplay(readyModelInput), {
  valueLabel: '3 个本地文件证据 · 未验证',
  captionLabel: '当前链路报告可用 / Worker 在线',
  tone: 'good',
  routeEvidenceLabel: '链路报告可用',
  routeStatusLabel: '当前链路报告可用',
  workerStatusLabel: 'Worker 在线'
})

const blockedModelInput: AiConsoleModelReadinessDisplayInput = {
  localModelEvidenceCount: 1,
  currentModelReady: false,
  workerOffline: true
}
assert.deepEqual(projectAiConsoleModelReadinessDisplay(blockedModelInput), {
  valueLabel: '1 个本地文件证据 · 未验证',
  captionLabel: '当前链路尚未证实可用 / Worker 离线',
  tone: 'warn',
  routeEvidenceLabel: '链路未验证',
  routeStatusLabel: '当前链路尚未证实可用',
  workerStatusLabel: 'Worker 离线'
})

const dependencyInstallCopy = projectAiConsoleDependencyInstallCopy('macos')
assert.equal(dependencyInstallCopy.unavailableToast, '安装接口不可用')
assert.equal(dependencyInstallCopy.startToast, '正在安装 macOS AI 依赖 (torch, transformers, onnxruntime)...')
assert.equal(dependencyInstallCopy.startedLog, 'macOS AI deps installation started')
assert.equal(dependencyInstallCopy.successToast, 'macOS AI 依赖安装完成')
assert.equal(dependencyInstallCopy.completedLog({
  installedPackages: ['torch', 'transformers'],
  runtime: { created: true },
  durationMs: 12_345
}), 'macOS AI deps installation completed (2 package checks, managed runtime created, 12s)')
assert.equal(projectDependencyInstallFailedPackageMessage({
  failedPackages: [{ package: 'torch' }, { package: 'onnxruntime' }, { package: null }]
}), 'torch, onnxruntime')
assert.equal(projectDependencyInstallFailedPackageMessage({ failedPackages: [] }), 'unknown package')
assert.equal(projectDependencyInstallFailureMessage({
  error: 'network unavailable',
  exitCode: 2,
  failedPackages: [{ package: 'torch' }]
}), 'network unavailable')
assert.equal(projectDependencyInstallFailureMessage({
  exitCode: 2,
  failedPackages: [{ package: 'torch' }]
}), 'exit=2 failed=torch')
assert.equal(dependencyInstallCopy.failureToast({
  exitCode: 2,
  failedPackages: [{ package: 'torch' }]
}), '安装失败：exit=2 failed=torch')
assert.equal(dependencyInstallCopy.failedLog({
  durationMs: 2345,
  failedPackages: [{ package: 'torch' }]
}), 'macOS AI deps install failed (2s): torch')
assert.equal(dependencyInstallCopy.exceptionToast(new Error('boom')), '安装失败: Error: boom')
assert.equal(dependencyInstallCopy.exceptionLog('boom'), 'macOS AI deps install failed: boom')

const aiConsoleSource = await fs.readFile('src/renderer/routes/AiConsolePage.tsx', 'utf8')
const overviewWorkflowSource = await fs.readFile('src/shared/workflows/ai-console-overview.workflow.ts', 'utf8')
const overviewSliceStart = aiConsoleSource.indexOf('function OverviewWorkspace')
const overviewSliceEnd = aiConsoleSource.indexOf('function PlatformAiBranchStatusPanel', overviewSliceStart)
const overviewSlice = aiConsoleSource.slice(overviewSliceStart, overviewSliceEnd)

assert.match(overviewWorkflowSource, /AI_CONSOLE_GPU_RISK_DISPLAY/)
assert.match(overviewWorkflowSource, /healthLabel: '正常'/)
assert.match(overviewWorkflowSource, /healthLabel: '关注'/)
assert.match(overviewWorkflowSource, /healthLabel: '未知'/)
assert.doesNotMatch(aiConsoleSource, /projectAiConsoleGpuDisplay/)
assert.doesNotMatch(aiConsoleSource, /projectAiConsoleModelReadinessDisplay/)
assert.doesNotMatch(aiConsoleSource, /projectAiConsoleDependencyInstallCopy/)
assert.doesNotMatch(aiConsoleSource, /projectAiConsoleDependencyInstallCopy\('macos'\)/)
assert.doesNotMatch(aiConsoleSource, /aiDependencyInstallCopy\.completedLog\(result\)/)
assert.doesNotMatch(aiConsoleSource, /aiDependencyInstallCopy\.failedLog\(result\)/)
assert.doesNotMatch(aiConsoleSource, /aiDependencyInstallCopy\.exceptionLog\(err\)/)
assert.doesNotMatch(aiConsoleSource, /AiConsoleModelReadinessDisplayInput/)
assert.doesNotMatch(aiConsoleSource, /const modelReadinessInput: AiConsoleModelReadinessDisplayInput/)
assert.doesNotMatch(aiConsoleSource, /modelReadinessInput=\{modelReadinessInput\}/)
assert.doesNotMatch(aiConsoleSource, /modelReadinessInput: AiConsoleModelReadinessDisplayInput/)
assert.doesNotMatch(aiConsoleSource, /projectAiConsoleModelReadinessDisplay\(props\.modelReadinessInput\)/)
assert.doesNotMatch(aiConsoleSource, /currentModelReady=\{currentModelReady\}/)
assert.doesNotMatch(aiConsoleSource, /isWorkerOffline=\{isWorkerOffline\}/)
assert.doesNotMatch(aiConsoleSource, /currentModelReady: boolean/)
assert.doesNotMatch(aiConsoleSource, /isWorkerOffline: boolean/)
assert.doesNotMatch(aiConsoleSource, /effectiveGpu\.usagePercent\s*>=\s*memoryPolicy\.maxGpuMemoryUsagePercent/)
assert.doesNotMatch(aiConsoleSource, /effectiveGpu\.freeMb\s*>\s*0\s*&&\s*effectiveGpu\.freeMb\s*</)
assert.doesNotMatch(aiConsoleSource, /currentModelReady\s*\?\s*['"]当前模型可用['"]/)
assert.doesNotMatch(aiConsoleSource, /isWorkerOffline\s*\?\s*['"]Worker 离线['"]/)
assert.doesNotMatch(aiConsoleSource, /currentModelReady\s*\?\s*['"]可执行['"]/)
assert.doesNotMatch(aiConsoleSource, /tone=\{currentModelReady\s*\?\s*['"]good['"]\s*:\s*['"]warn['"]\}/)
assert.doesNotMatch(aiConsoleSource, /当前占用 \$\{effectiveGpu\.usagePercent/)
assert.doesNotMatch(aiConsoleSource, /riskTone === 'bad' \? 'bg-rose-500'/)
assert.doesNotMatch(overviewWorkflowSource, /riskTone === 'good' \? '安全'|riskTone === 'bad' \? '高负载'|riskTone === 'bad' \? 'bg-rose-500'/)
assert.doesNotMatch(aiConsoleSource, /failedPackages\.map/)
assert.doesNotMatch(aiConsoleSource, /managed runtime created|managed runtime reused/)
assert.doesNotMatch(aiConsoleSource, /macOS AI deps installation completed/)
assert.doesNotMatch(aiConsoleSource, /macOS AI deps install failed/)
assert.doesNotMatch(overviewSlice, /gpuDisplay: AiConsoleGpuDisplay/)
assert.doesNotMatch(overviewSlice, /props\.gpuDisplay\.riskTone/)
assert.doesNotMatch(overviewSlice, /props\.gpuDisplay\.healthLabel/)
assert.doesNotMatch(overviewSlice, /telemetryTrusted: boolean/)
assert.doesNotMatch(overviewSlice, /effectiveGpu: ReturnType/)
assert.doesNotMatch(overviewSlice, /riskTone: 'good' \| 'warn' \| 'bad'/)
assert.doesNotMatch(overviewSlice, /props\.riskTone/)
assert.doesNotMatch(overviewSlice, /riskTone === 'good' \? '正常'|riskTone === 'bad' \? '关注'/)
assert.doesNotMatch(aiConsoleSource, /gpuDisplay: ReturnType<typeof projectAiConsoleGpuDisplay>/)
assert.doesNotMatch(aiConsoleSource, /modelsList: any\[\]/)
assert.doesNotMatch(aiConsoleSource, /installedNativeModels: any\[\]/)
assert.doesNotMatch(aiConsoleSource, /nativeModels: any\[\]/)
assert.doesNotMatch(aiConsoleSource, /loadedModels: Record<string, any>/)

// AiConsolePage is now a compatibility redirect, not the old GPU/installer UI.
// Keep projector behaviour tests and guard retirement, then check current consumers.
assert.match(aiConsoleSource,/export \{default\} from '.\/AiWorkspace'/)
const currentWorkspace=await fs.readFile('src/renderer/routes/AiWorkspace.tsx','utf8')
assert.doesNotMatch(currentWorkspace,/ManagedModelSettings/)
assert.doesNotMatch(currentWorkspace,/RetrievalModelSettings/)
assert.match(currentWorkspace,/, OcrEnvironmentSettings\]/)
assert.match(currentWorkspace,/, AiResourcesPanel\]/)
console.log('ai-console-overview-workflow passed')
