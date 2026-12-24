export function installInbox({ rpc, image, element }) {
  const $ = (id) => document.getElementById(id)
  let inboxRead = 0
  const decisionLabel = (state) =>
    ({ committed: '已保存', rejected: '已拒绝', conflict: '版本冲突，未保存' })[state] ??
    '结果未知，请核对回执'
  $('exitOffers').onclick = () => $('external').close()
  $('external').onclose = () => $('dock').append($('renew'))
  $('inbox').onclick = async () => {
    const read = ++inboxRead
    const offers = $('offers')
    offers.textContent = '正在核对…'
    $('external').showModal()
    try {
      const { items, history } = await rpc('inbox')
      if (read !== inboxRead || !$('external').open) return
      offers.textContent = items.length ? '' : '暂无待审提案'
      for (const item of items) {
        const row = element('article')
        row.append(
          element('b', item.caller + ' · ' + item.action + ' · ' + item.target),
          element('small', '提案号 ' + item.id),
          image(item),
        )
        if (item.companion) row.append(element('p', '参考图 · ' + item.companion))
        if (item.source) row.append(element('p', '来源 · ' + item.source))
        if (item.text) row.append(element('p', '原内容 · ' + (item.before || '空')), element('p', item.text))
        const decision = element('div')
        const accept = element('button', '批准提案'),
          reject = element('button', '拒绝提案')
        accept.className = 'primary'
        decision.append(accept, reject)
        const decide = async (yes) => {
          accept.disabled = reject.disabled = true
          try {
            const result = await rpc('decide', item.id, yes)
            decision.textContent = decisionLabel(result.state)
          } catch (e) {
            decision.textContent =
              e.code === 'STALE' ? '提案已失效或已处理，请核对结果' : '结果未知，请核对回执'
          }
        }
        accept.onclick = () => decide(true)
        reject.onclick = () => decide(false)
        row.append(decision)
        offers.append(row)
      }
      if (history.length) offers.append(element('h3', '已处理回执'))
      for (const record of history) {
        const result = decisionLabel(record.state)
        offers.append(
          element('p', record.caller + ' · ' + record.target + ' · ' + result + ' · 提案号 ' + record.id),
        )
      }
    } catch {
      if (read !== inboxRead || !$('external').open) return
      offers.textContent = '未能读取提案，请检查连接后重试。'
    }
  }
}
