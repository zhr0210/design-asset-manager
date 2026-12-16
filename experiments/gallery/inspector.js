const recovery = 'gallery-review'
export function forgetReviewInputs() {
  const saved = JSON.parse(sessionStorage.getItem(recovery))
  if (!saved?.inputs) return
  delete saved.inputs
  sessionStorage.setItem(recovery, JSON.stringify(saved))
}

export function installInspector({ rpc, image, current }) {
  const $ = (id) => document.getElementById(id)
  const conflicts = new Map()
  const baselines = new Map()
  let entry,
    saving = false
  function lock(locked) {
    $('field').disabled = $('draft').readOnly = $('save').disabled = locked
  }
  function remember() {
    sessionStorage.setItem(entry.key, JSON.stringify({ text: entry.text, answer: entry.answer }))
  }
  function render() {
    const images = current()?.id === entry.answer ? current().images : []
    $('inspector')
      .querySelector('.review-images')
      .replaceChildren(...images.map(image))
    $('field').value = entry.field
    $('target').textContent = entry.description
    $('suggestion').textContent = entry.suggestion
    $('draft').setAttribute('aria-label', $('field').selectedOptions[0].textContent)
    $('draft').value = entry.text
    $('receipt').textContent = ''
    $('lookup').hidden = true
    $('bind').hidden = true
    lock(!!entry.operation)
    $('retryVersion').hidden = $('rebase').hidden = true
    const conflict = conflicts.get(entry.key)
    if (conflict?.answer === entry.answer && entry.answer === current()?.id && !entry.operation) {
      $('save').disabled = true
      $('receipt').textContent = conflict.message
      $('rebase').hidden = !conflict.latest
      if (!conflict.latest && !conflict.staleAttachment) void readLatest(conflict)
    }
  }
  function select() {
    const { id, images, output } = current()
    const field = $('field').value
    const key = JSON.stringify(['draft', images[0].draftKey, field])
    const target = { ...images[0], ...baselines.get(id + field) }
    const saved = JSON.parse(sessionStorage.getItem(key))
    entry = {
      key,
      field,
      answer: saved?.answer ?? id,
      suggestion: output,
      text: saved?.text ?? output,
      inputs: [target.ref, ...images.slice(1).map((a) => a.ref)],
      description:
        '推演建议 → ' +
        target.name +
        ' · ' +
        target.folder +
        ' · v' +
        target.version +
        ' · 原内容 ' +
        (target[field] || '空'),
    }
    render()
    if (entry.answer !== id) {
      $('bind').hidden = false
      $('save').disabled = true
      $('receipt').textContent = '保留了本端草稿，请核对新建议和版本。'
    }
  }
  $('bind').onclick = () => {
    conflicts.delete(entry.key)
    entry.answer = current().id
    remember()
    render()
  }
  $('rebase').onclick = () => {
    const { latest } = conflicts.get(entry.key)
    baselines.set(entry.answer + entry.field, latest)
    conflicts.delete(entry.key)
    select()
  }
  $('draft').oninput = () => {
    entry.text = $('draft').value
    remember()
  }
  $('field').onchange = select
  $('review').onclick = () => {
    if (saving || recover()) return
    $('field').value = 'prompt'
    select()
    $('inspector').showModal()
  }
  async function receipt(result) {
    const { state } = result
    if (!['unknown', 'pending'].includes(state)) sessionStorage.removeItem(recovery)
    $('save').disabled = state !== 'pending'
    if (state === 'committed') {
      sessionStorage.removeItem(entry.key)
      if (entry.answer === current()?.id) $('review').hidden = true
    }
    $('receipt').textContent =
      state === 'committed'
        ? '已保存'
        : state === 'pending'
          ? '等待确认，仍使用原提案。'
          : state === 'expired'
            ? '提案已过期未保存，重新送审可沿用草稿。'
            : result.staleAttachment
              ? '另一张附件已换版，请重新查询并确认。当前草稿未写入。'
              : state === 'conflict'
                ? '内容冲突，当前版本为 ' + result.current + '。草稿保留在上方。'
                : '未确认保存 · ' + state
    $('lookup').hidden = !['unknown', 'pending'].includes(state)
    if (state === 'conflict' && entry.answer === current()?.id) {
      const conflict = {
        answer: entry.answer,
        message: $('receipt').textContent,
        staleAttachment: result.staleAttachment,
      }
      conflicts.set(entry.key, conflict)
      entry.operation = null
      $('draft').readOnly = $('field').disabled = false
      if (!result.staleAttachment) await readLatest(conflict)
    }
  }
  async function readLatest(conflict) {
    const original = entry
    const latest = await rpc('latest', current().images[0].ref).catch(() => null)
    if (original !== entry || conflicts.get(entry.key) !== conflict) return
    if (!latest) {
      $('receipt').textContent = conflict.message + ' 未取得版本，请重试。'
      $('retryVersion').hidden = false
      return
    }
    conflict.latest = latest
    conflict.message =
      '内容冲突，当前版本为 v' + latest.version + ' · ' + (latest[entry.field] || '空') + '。草稿保留在上方。'
    $('receipt').textContent = conflict.message
    $('rebase').hidden = false
  }
  $('retryVersion').onclick = () => {
    $('retryVersion').hidden = true
    void readLatest(conflicts.get(entry.key))
  }
  $('save').onclick = async () => {
    if (saving) return
    if (!entry.text.trim() || entry.text.length > 4096) {
      $('receipt').textContent = '请输入 1 至 4096 个字符，正文不能全为空白。'
      return
    }
    saving = $('dismiss').disabled = true
    lock(true)
    $('lookup').hidden = true
    try {
      remember()
      if (!entry.operation) {
        entry.operation = crypto.randomUUID()
        entry.creating = true
        sessionStorage.setItem(recovery, JSON.stringify(entry))
        await rpc('propose', entry.inputs, entry.text, entry.field, entry.operation, entry.answer)
      }
      entry.creating = false
      const { inputs, ...saved } = entry
      sessionStorage.setItem(recovery, JSON.stringify(saved))
      await receipt(await rpc('review', entry.operation, true))
    } catch {
      $('receipt').textContent = entry.operation
        ? '结果未知，请查回执'
        : '未送审，检查连接或素材版本，草稿已保留'
      $('lookup').hidden = !entry.operation
      lock(!!entry.operation)
    } finally {
      saving = $('dismiss').disabled = false
    }
  }
  $('inspector').oncancel = (e) => {
    if (saving) e.preventDefault()
  }
  $('lookup').onclick = async () => {
    const original = entry
    $('lookup').disabled = true
    try {
      const result = await rpc('receipt', original.operation)
      if (entry !== original) return
      if (result.state === 'unknown' && entry.creating) {
        sessionStorage.removeItem(recovery)
        entry.operation = null
        entry.creating = false
        $('lookup').hidden = true
        lock(false)
        const sameAnswer = entry.answer === current()?.id
        $('field').disabled = !sameAnswer
        $('save').disabled = !entry.inputs
        $('receipt').textContent = entry.inputs
          ? '未查到提案，未请求保存。请核对草稿后再确认。'
          : '未查到提案，原会话已过期。可继续编辑草稿，关闭后请重新分析并核对新建议。'
        return
      }
      await receipt(result)
    } catch {
      if (entry === original) $('receipt').textContent = '查回执失败，请恢复连接后重试'
    } finally {
      $('lookup').disabled = false
    }
  }
  $('dismiss').onclick = () => $('inspector').close()
  function recover() {
    const saved = sessionStorage.getItem(recovery)
    if (!saved) return false
    entry = JSON.parse(saved)
    render()
    receipt({ state: 'unknown' })
    $('inspector').append($('renew'))
    $('inspector').showModal()
    return true
  }
  return recover
}
