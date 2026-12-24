// Public worker protocol only. No renderer imports.
postMessage({
  type: 'register',
  api: '0.2-experimental',
  permissions: ['selection', 'preview'],
  panel: 'selection-preview',
  view: 'list',
  command: 'preview',
  when: 'selected',
})
let selection = [],
  sequence = 0
onmessage = ({ data }) => {
  switch (data.type) {
    case 'layout':
      postMessage({
        type: 'rows',
        epoch: data.epoch,
        thumbnail: 96,
        labels: Array.from({ length: data.count }, (_, i) => '第 ' + (i + 1) + ' 张'),
      })
      break
    case 'reread':
      postMessage({ type: 'snapshot' })
      break
    case 'library':
      if (data.sequence <= sequence) return
      sequence = data.sequence
      selection = []
      postMessage({ type: 'available', sequence, enabled: false })
      break
    case 'selection':
      if (data.sequence <= sequence) return
      sequence = data.sequence
      selection = data.refs
      postMessage({ type: 'available', sequence, enabled: selection.length > 0 })
      break
    case 'invoke':
      if (selection.length) postMessage({ type: 'preview', sequence, ref: selection[0] })
      break
    case 'crash':
      throw Error('controlled worker failure')
  }
}
