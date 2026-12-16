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
      panel.textContent = '正在取消'
      try {
        await call('discard', [ref])
        panel.textContent = '已取消'
        occupied = false
      } catch {
        panel.textContent = '取消未确认'
        button('重试取消', discard)
      }
    }
    button('取消采集', discard)
    button(ANALYSIS_LABEL, async () => {
      panel.textContent = '分析中'
      const id = crypto.randomUUID()
      let stopping = false
      const stop = async () => {
        stopping = true
        panel.textContent = '正在取消'
        try {
          await call('cancel', [id])
          await discard()
        } catch {
          panel.textContent = '取消未确认'
          button('重试取消', stop)
        }
      }
      const check = async () => {
        panel.textContent = '分析中'
        button('取消分析', stop)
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
            if (job.state === 'done') {
              let proposal
              const inspect = async (method) => {
                if (method === 'offer') proposal = crypto.randomUUID()
                panel.textContent = method === 'offer' ? '正在送审' : '正在核对'
                try {
                  const state = await call(method, method === 'offer' ? [ref, proposal] : [proposal])
                  const states = {
                    unknown: '未查到提案',
                    pending: '待核对',
                    committed: '已收录',
                    rejected: '已拒绝',
                    conflict: '版本冲突',
                    expired: '提案已过期',
                  }
                  if (typeof state !== 'string' || !Object.hasOwn(states, state))
                    throw Error('invalid receipt')
                  panel.textContent = states[state]
                  if (state === 'unknown') {
                    button('提交收录提案', () => inspect('offer'))
                    button('取消采集', discard)
                  }
                  if (state === 'unknown' || state === 'pending')
                    button('核对原提案', () => inspect('lookup'))
                } catch {
                  panel.textContent = '送审结果未知'
                  button('核对原提案', () => inspect('lookup'))
                }
              }
              button('提交收录提案', () => inspect('offer'))
            }
            break
          }
        } catch {
          if (!stopping) {
            panel.textContent = '任务状态未知'
            button('核对任务', check)
            button('取消采集', stop)
          }
        }
      }
      try {
        await call('start', [ref, id])
      } catch {
        panel.textContent = '任务未确认'
        button('核对任务', check)
        button('取消采集', stop)
        return
      }
      await check()
    })
  })
}
