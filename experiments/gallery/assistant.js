import { installInspector } from './inspector.js'
export function installAssistant({ selected, rpc, element, image, show }) {
  const $ = (id) => document.getElementById(id)
  let attachments = [],
    asking = false,
    task,
    answer
  let limit = 0,
    modelName = ''
  async function loadModel() {
    const model = await rpc('model').catch(() => ({
      name: '本机助手信息不可用，请刷新重试',
      limit: 0,
    }))
    limit = model.limit
    modelName = model.name
    $('model').textContent = model.name + ' · 仅将附件和问题交给本机，无云端费用'
    $('models').textContent = model.name + ' · 搜索覆盖见画廊。索引仅用于当前实验库。'
    if (!task && asking && !answer) renderAttachments()
  }
  function sync() {
    answer = null
    attachments = [...selected.values()]
    renderAttachments()
  }
  function renderAttachments() {
    $('attachments').replaceChildren(
      ...attachments.map((a, i) => {
        const li = element('li')
        li.append(image(a), element('span', '#' + (i + 1) + ' · ' + a.name + ' v' + a.version))
        return li
      }),
    )
    $('send').disabled = attachments.length < 1 || attachments.length > limit
    $('job').textContent = $('send').disabled ? '请确认本机模型就绪并勾选一至两张图片。' : ''
    show('review', false)
  }
  function toggle(on) {
    asking = on
    if (on && !attachments.length) sync()
    for (const id of ['query', 'search', 'ask', 'filters']) show(id, !on)
    for (const id of ['assistant', 'question', 'send']) show(id, on)
    $(on ? 'question' : 'ask').focus()
  }
  $('ask').onclick = () => toggle(true)
  $('back').onclick = () => toggle(false)
  window.addEventListener('keydown', (e) => {
    if (
      e.key === 'Escape' &&
      !e.isComposing &&
      asking &&
      !$('workspace').hidden &&
      !document.querySelector('dialog[open]')
    )
      toggle(false)
  })
  $('update').onclick = sync
  $('send').onclick = async () => {
    const question = $('question').value.trim()
    if (!question || task) return
    $('send').disabled = $('update').disabled = true
    show('review', false)
    $('job').textContent = '正在准备本机分析…'
    task = crypto.randomUUID()
    sessionStorage.setItem('analysis', JSON.stringify({ task, question, attachments }))
    try {
      await rpc(
        'start',
        attachments.map((a) => a.ref),
        question,
        true,
        task,
      )
    } catch (e) {
      if (['STALE', 'INVALID', 'CONSENT', 'NO_MODEL', 'DENIED'].includes(e.code)) {
        $('job').textContent = '未启动分析，请核对模型和附件。'
        finishTask()
        return
      }
      $('job').textContent = '任务未确认，请核对连接。'
      show('resume', true)
      show('cancel', true)
      return
    }
    await poll()
  }
  async function poll() {
    show('resume', false)
    show('cancel', true)
    try {
      while (task) {
        const job = await rpc('status', task)
        if (job.state === 'running' && job.stage) {
          const labels = {
            admitting: '正在核对本机资源…',
            loading: '本机加载 ' + modelName + '…',
            generating: '本机流式生成中…',
          }
          const status = element(
            'strong',
            labels[job.stage] + ' · ' + (job.elapsedMs / 1000).toFixed(1) + 's',
          )
          const output = element('div', job.partialText)
          const container = $('job')
          const follow = container.scrollTop + container.clientHeight >= container.scrollHeight - 8
          container.replaceChildren(status, output)
          if (follow) container.scrollTop = container.scrollHeight
        }
        if (job.state === 'done') {
          answer = { id: task, output: job.output, images: attachments }
          $('job').textContent = '模型推演 · ' + answer.output
          show('review', true)
          break
        }
        if (job.state !== 'running') {
          $('job').textContent = job.state === 'cancelled' ? '已取消' : '分析失败，请核对后重试'
          break
        }
        await new Promise((r) => setTimeout(r, 250))
      }
    } catch (e) {
      if (e.code === 'STALE') {
        $('job').textContent = '本次会话未找到原任务，请核对后再发送。'
        finishTask()
        return
      }
      $('job').textContent = '未能确认分析结果，请核对原任务。'
      show('resume', true)
      return
    }
    finishTask()
  }
  function finishTask() {
    task = null
    sessionStorage.removeItem('analysis')
    show('cancel', false)
    show('resume', false)
    $('update').disabled = false
    $('send').disabled = !attachments.length || attachments.length > limit
  }
  $('resume').onclick = poll
  $('cancel').onclick = async () => {
    try {
      await rpc('cancel', task)
      if (!$('resume').hidden) await poll()
    } catch {
      $('job').textContent = '取消未确认，请核对原任务。'
    }
  }
  const recover = installInspector({ rpc, image, current: () => answer })
  void loadModel()
  const activeTask = JSON.parse(sessionStorage.getItem('analysis'))
  if (activeTask) {
    task = activeTask.task
    attachments = activeTask.attachments
    $('question').value = activeTask.question
    renderAttachments()
    toggle(true)
    $('send').disabled = $('update').disabled = true
    $('job').textContent = '任务未确认，请核对原任务。'
    show('resume', true)
    show('cancel', true)
  }
  recover()
  return sync
}
