const sample = document.querySelector('img[alt=MIST]')
if (sample && location.origin === LAB_ORIGIN) {
  const panel = document.createElement('div')
  sample.after(panel)
  const button = (label, run) => {
    const el = document.createElement('button')
    el.textContent = label
    el.onclick = (event) => {
      if (event.isTrusted) run()
    }
    panel.append(el)
  }
  const call = async (method, args = []) => {
    const response = await fetch('/capture', {
      method: 'POST',
      headers: { 'x-lab': GRANT },
      body: JSON.stringify({ method, args }),
    })
    if (!response.ok) throw Error('capture rejected')
    return response.json()
  }
  sample.addEventListener('click', async (event) => {
    if (!event.isTrusted) return
    const ref = await call('stage', [sample.src.split(',')[1]])
    panel.textContent = '已选入临时区'
    const allowDiscard = () =>
      button('取消采集', async () => {
        await call('discard', [ref])
        panel.textContent = '已取消'
      })
    allowDiscard()
    button('仅本机分析 · Qwen4', async () => {
      const id = await call('start', [ref])
      panel.textContent = '分析中'
      let job
      do {
        await new Promise((r) => setTimeout(r, 500))
        job = await call('status', [id])
      } while (job.state === 'running')
      panel.textContent = job.output || '失败'
      allowDiscard()
      if (job.state === 'done')
        button('提交收录提案', async () => {
          await call('offer', [ref])
          panel.textContent = '待核对'
        })
    })
  })
}
