const sample = document.querySelector('img[alt=MIST]')
if (sample && location.origin === LAB_ORIGIN) {
  const panel = document.createElement('div')
  sample.after(panel)
  let occupied = false
  const button = (label, run) => {
    const el = document.createElement('button')
    el.textContent = label
    el.onclick = async (event) => {
      if (!event.isTrusted || !el.isConnected) return
      el.disabled = true
      try {
        await run()
      } catch {
        if (el.isConnected) {
          el.disabled = false
          panel.prepend('连接中断，请核对结果。')
        }
      }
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
    if (!event.isTrusted || occupied) return
    occupied = true
    let ref
    try {
      ref = await call('stage', [sample.src.split(',')[1]])
    } catch {
      occupied = false
      panel.textContent = '临时采集失败'
      return
    }
    panel.textContent = '已选入临时区'
    const discard = async () => {
      await call('discard', [ref])
      panel.textContent = '已取消'
      occupied = false
    }
    button('取消采集', discard)
    button('仅本机分析 · Qwen4', async () => {
      panel.textContent = '分析中'
      const id = crypto.randomUUID()
      let stopping = false
      const check = async () => {
        panel.textContent = '分析中'
        button('取消分析', async () => {
          stopping = true
          await call('cancel', [id])
          await discard()
        })
        try {
          while (!stopping) {
            const job = await call('status', [id])
            if (stopping) return
            if (job.state === 'running') {
              await new Promise((r) => setTimeout(r, 250))
              continue
            }
            panel.textContent = job.output || '分析未完成'
            button('取消采集', discard)
            if (job.state === 'done')
              button('提交收录提案', async () => {
                panel.textContent = '正在送审'
                const submit = async () => {
                  try {
                    await call('offer', [ref])
                    panel.textContent = '待核对'
                  } catch {
                    panel.textContent = '送审结果未知'
                    button('核对原提案', submit)
                  }
                }
                await submit()
              })
            break
          }
        } catch {
          if (!stopping) {
            panel.textContent = '任务状态未知'
            button('核对任务', check)
            button('取消采集', async () => {
              await call('cancel', [id])
              await discard()
            })
          }
        }
      }
      try {
        await call('start', [ref, id])
      } catch {
        panel.textContent = '任务未确认'
        button('核对任务', check)
        return
      }
      await check()
    })
  })
}
