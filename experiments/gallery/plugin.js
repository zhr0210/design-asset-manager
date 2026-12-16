// Public worker protocol only. No renderer imports.
postMessage({
  type: 'register',
  api: '0.1-experimental',
  permissions: ['selection', 'preview'],
  view: 'list',
  command: 'preview',
  when: 'selected',
})
let selection = [],
  sequence = 0
onmessage = ({ data }) => {
  switch (data.type) {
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
