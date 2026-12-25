import React, { useEffect, useRef, useState } from 'react'
import { Check, Clock, Cloud, FolderOpen, FolderPlus, ImagePlus, Laptop, Server } from 'lucide-react'
import type { WelcomeStep } from '../../../shared/types/settings.types'
import { useSettingsStore } from '../../stores/settings.store'
import { useUIStore } from '../../stores/ui.store'
import PiConnectionsPanel from '../asset/PiConnectionsPanel'
import AutomationPanel from '../settings/AutomationPanel'
import InferenceHostPanel, { useInferenceHost } from '../settings/InferenceHostPanel'
import LocalInferencePanel, { useLocalInference } from '../settings/LocalInferencePanel'
import type { useLibraryControls } from '../library/ActiveLibraryControls'
import { Button, Notice } from '../ui/WorkspacePrimitives'
import './welcome-guide.css'

const steps: Exclude<WelcomeStep, 'done'>[] = ['library', 'ai', 'start']
const setupUrl = 'https://github.com/zhr0210/design-asset-manager/blob/main/host-inference/README.md'
type Place = 'this' | 'other' | 'cloud' | 'later'
const places: Array<{ id: Place; name: string; detail: string; Icon: typeof Laptop }> = [
  { id: 'this', name: '这台电脑', detail: '点一下就能装好，图片不离开本机。需要 Apple 芯片。', Icon: Laptop },
  { id: 'other', name: '我的另一台电脑', detail: '由家里或工作室的主机运行模型，这台电脑保持轻快。', Icon: Server },
  { id: 'cloud', name: '云端服务', detail: '用于标签和描述，发送图片前会请你确认。按意思搜索和助手仍需自己的电脑。', Icon: Cloud },
  { id: 'later', name: '以后再说', detail: '先收藏和整理图片，按文件名和标签查找。', Icon: Clock },
]

/** The guide belongs to the desktop window: folders are chosen there, and a second window should not repeat it. */
export function useWelcomeGuide() {
  const saved = useSettingsStore(state => state.settings.welcomeGuide)
  const readState = useSettingsStore(state => state.readState)
  const updateSettings = useSettingsStore(state => state.updateSettings)
  const [here, setHere] = useState<WelcomeStep>()
  const known = useRef(false)
  known.current ||= readState === 'ready'
  const step = here ?? saved ?? 'library'
  const go = (next: WelcomeStep) => {
    setHere(next)
    // Progress is a convenience. When it cannot be saved the guide simply starts over next time.
    void updateSettings({ welcomeGuide: next }).catch(() => {})
  }
  return { step: known.current && /Electron/.test(navigator.userAgent) && step !== 'done' ? step : null, go }
}

export default function WelcomeGuide({ step, go, ready, library }: {
  step: Exclude<WelcomeStep, 'done'>; go(next: WelcomeStep): void; ready: boolean; library: ReturnType<typeof useLibraryControls>
}) {
  const theme = useUIStore(state => state.theme)
  const assigned = useSettingsStore(state => Boolean(state.settings.aiTaskModels?.tags ?? state.settings.aiTaskModels?.analyze))
  const [host, setHost, failed] = useInferenceHost()
  const [local, setLocal] = useLocalInference()
  const [chosen, setChosen] = useState<Place>()
  const heading = useRef<HTMLHeadingElement>(null), was = useRef(ready)
  useEffect(() => { heading.current?.focus() }, [step])
  useEffect(() => {
    const opened = ready && !was.current
    was.current = ready
    if (opened && step === 'library') go('ai')
  }, [ready, step])
  const installing = local?.state === 'installing'
  const place = chosen ?? (local && local.state !== 'absent' && (local.connected || !host?.configured) ? 'this' : host?.configured ? 'other' : undefined)
  const connected = host?.configured || assigned
  const index = steps.indexOf(step)
  return <div className={'gallery-design minimal-prototype welcome-guide ' + (theme === 'dark' ? 'dark' : '')} role="region" aria-label="开始使用">
    <header>
      <ol aria-label="引导进度">{steps.map((item, at) => <li key={item} aria-current={item === step ? 'step' : undefined} data-done={at < index || undefined}><span className="sr-only">第 {at + 1} 步，共 {steps.length} 步</span></li>)}</ol>
      <button className="welcome-skip" onClick={() => go('done')}>跳过引导</button>
    </header>
    <div className="welcome-body">
      {step === 'library' && <>
        <h1 ref={heading} tabIndex={-1}>图片放在哪里？</h1>
        <p>素材库就是你电脑上的一个文件夹。添加图片时会复制进去，原来的文件不动。</p>
        <div className="welcome-choices">
          <Choice Icon={FolderPlus} name="创建素材库" detail="选一个空文件夹" disabled={library.disabled} onClick={() => library.manage('create')} />
          <Choice Icon={FolderOpen} name="打开已有素材库" detail="选以前用过的素材库文件夹" disabled={library.disabled} onClick={() => library.manage('open')} />
        </div>
        {ready && <Notice><Check aria-hidden="true" /> 素材库已打开，可以继续。</Notice>}
      </>}
      {step === 'ai' && <>
        <h1 ref={heading} tabIndex={-1}>AI 在哪里运行？</h1>
        <p>AI 会给图片加标签、写描述，让你用一句话找图。以后可以在设置里更改。</p>
        <div className="welcome-choices" role="radiogroup" aria-label="AI 运行位置">
          {places.map(({ id, ...item }) => <Choice key={id} {...item} selected={place === id} onClick={() => setChosen(id)} />)}
        </div>
        {place === 'this' && local && <LocalInferencePanel status={local} setStatus={setLocal} host={host} />}
        {place === 'other' && <>
          {(!host?.configured || local?.connected) && <p className="welcome-hint">先在那台电脑上启动 DAM 推理服务，再填写它的地址和访问密钥。连接后会逐个检查看图整理、按意思搜索和助手的模型是否就绪，不会自动下载。
            {' '}<a href={setupUrl} target="_blank" rel="noreferrer">查看安装方法</a></p>}
          <InferenceHostPanel local={local?.connected} status={host} setStatus={setHost} failed={failed} />
        </>}
        {place === 'cloud' && <PiConnectionsPanel />}
      </>}
      {step === 'start' && <>
        <h1 ref={heading} tabIndex={-1}>添加第一批图片</h1>
        <p>也可以随时把图片直接拖进窗口。{connected ? '打开自动整理后，新图片会自己加上标签和描述。' : ''}</p>
        {connected && <AutomationPanel host={host} />}
        {!connected && installing && <Notice>AI 模型还在下载，可以先添加图片。装好后到“设置 → AI”打开自动整理。</Notice>}
        {!connected && !installing && <Notice>还没有连接 AI。图片可以照常收藏、整理和按文字查找，需要时到“设置 → AI”连接。</Notice>}
      </>}
      {library.notice}
    </div>
    <footer>
      {index > 0 && <Button onClick={() => go(steps[index - 1])}>返回</Button>}
      <span />
      {step === 'library' && ready && <Button variant="primary" onClick={() => go('ai')}>继续</Button>}
      {step === 'ai' && <Button variant="primary" disabled={!place} onClick={() => go('start')}>继续</Button>}
      {step === 'start' && <>
        <Button onClick={() => go('done')}>进入素材库</Button>
        <Button variant="primary" disabled={!ready || library.disabled} onClick={() => { go('done'); library.addFiles() }}><ImagePlus />选择图片</Button>
      </>}
    </footer>
  </div>
}

function Choice({ Icon, name, detail, selected, disabled, onClick }: {
  Icon: typeof Laptop; name: string; detail: string; selected?: boolean; disabled?: boolean; onClick(): void
}) {
  return <button className="welcome-choice" aria-label={name} disabled={disabled} onClick={onClick}
    {...(selected === undefined ? {} : { role: 'radio', 'aria-checked': selected })}>
    <Icon aria-hidden="true" /><span><strong>{name}</strong><small>{detail}</small></span>
    {selected && <Check className="welcome-check" aria-hidden="true" />}
  </button>
}
