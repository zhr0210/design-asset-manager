import { forgetReviewInputs } from './inspector.js'
export function installSession({ expired, changed }) {
  const $ = (id) => document.getElementById(id)
  if (location.hash) {
    sessionStorage.setItem('gallery-session', location.hash.slice(1))
    history.replaceState(null, '', location.pathname)
  }

  const key = sessionStorage.getItem('gallery-session')
  const scope = document.documentElement.dataset.scope
  if (sessionStorage.getItem('scope') !== scope) {
    sessionStorage.clear()
    sessionStorage.setItem('gallery-session', key)
    sessionStorage.setItem('scope', scope)
  }
  const headers = { 'x-gallery': key, 'x-scope': scope }
  async function rpc(method, ...args) {
    const localFeedback = ['detail', 'inferTags', 'applyTags', 'cancelTags'].includes(method)
    try {
      const response = await fetch('/rpc', {
        method: 'POST',
        headers,
        body: JSON.stringify({ method, args }),
      })
      const result = await response.json()
      if (result.error) throw Object.assign(Error(result.error), { code: result.error })
      if (!localFeedback && method !== 'search') $('error').textContent = ''
      return result.value
    } catch (e) {
      if (e.code === 'EXPIRED') {
        expired()
        const container = document.querySelector('dialog[open]') ?? $('dock')
        container.append($('renew'))
        $('renew').hidden = false
        $('renew').focus()
        $('error').textContent = '会话已到期，请重新申请并核对素材。'
        throw e
      }
      if (!localFeedback && method !== 'search')
        $('error').textContent =
          e.message === 'STALE'
            ? '素材已换版，请重新查询并确认附件。'
            : '连接或任务不可用，请核对状态后重试。'
      throw e
    }
  }
  function useRenewedSession(next) {
    forgetReviewInputs()
    sessionStorage.setItem('gallery-session', next)
    sessionStorage.removeItem('renewing')
    sessionStorage.removeItem('analysis')
    location.reload()
  }
  async function checkRenewal(next) {
    try {
      const response = await fetch('/rpc', {
        method: 'POST',
        headers: { ...headers, 'x-gallery': next },
        body: JSON.stringify({ method: 'model', args: [] }),
      })
      if (!(await response.json()).value) return false
      useRenewedSession(next)
      return true
    } catch {
      return false
    }
  }
  $('renew').onclick = async () => {
    $('renew').disabled = true
    const next = sessionStorage.getItem('renewing') ?? crypto.randomUUID()
    sessionStorage.setItem('renewing', next)
    try {
      await rpc('renew', next)
      useRenewedSession(next)
    } catch {
      if (!(await checkRenewal(next))) {
        $('renew').disabled = false
        $('renew').textContent = '重新申请会话失败，请重试'
      }
    }
  }
  $('inspector').addEventListener('close', () => $('dock').append($('renew')))
  async function observeLibrary() {
    try {
      const result = await fetch('/changes', { method: 'POST', headers })
      if ((await result.text()) === 'changed') {
        changed()
        location.reload()
        return
      }
    } catch {}
    setTimeout(observeLibrary, 1000)
  }
  void observeLibrary()

  const renewing = sessionStorage.getItem('renewing')
  if (renewing) void checkRenewal(renewing)
  async function readImage(route, ref, signal) {
    const response = await fetch(route + encodeURIComponent(ref), {
      headers,
      signal,
    })
    if (!response.ok || response.headers.get('content-type') !== 'image/png') throw Error('PREVIEW')
    return response.blob()
  }
  rpc.preview = (ref, signal) => readImage('/preview/', ref, signal)
  rpc.fullImage = (ref, signal) => readImage('/asset/', ref, signal)
  return rpc
}
