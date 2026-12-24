export function installCommands({ element, search }) {
  const $ = (id) => document.getElementById(id)
  const commands = new Map([
    ['全部', () => $('reset').click()],
    ['刷新', search],
  ])
  const pins = []
  function registerPreview(action) {
    if (action) commands.set('预览所选', action)
    else commands.delete('预览所选')
    $('contribution').onclick = action
    renderPins()
  }
  const shortcuts = new Map([
    ['KeyP', '预览所选'],
    ['KeyR', '刷新'],
  ])
  window.addEventListener('keydown', (event) => {
    if (
      !event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.repeat ||
      event.isComposing ||
      $('workspace').hidden ||
      document.querySelector('dialog[open]') ||
      event.target.matches('input,textarea,select')
    )
      return
    const command = commands.get(shortcuts.get(event.code))
    if (command) {
      event.preventDefault()
      command()
    }
  })
  function renderPins() {
    $('pins').replaceChildren()
    $('commands').replaceChildren()
    function add(parent, label, action) {
      const button = element('button', label)
      button.onclick = action
      $(parent).append(button)
    }
    const visible = (key) => commands.has(key) && (key !== '预览所选' || !$('contribution').hidden)
    for (const key of pins)
      if (visible(key)) add('pins', key === '预览所选' ? '预览' : key, commands.get(key))
    $('menu').replaceChildren()
    for (const [code, key] of shortcuts)
      if (visible(key)) add('menu', key + ' · Alt+' + code.slice(-1), commands.get(key))
    for (const key of commands.keys()) {
      const index = pins.indexOf(key)
      add('commands', (index < 0 ? '固定 ' : '取消固定 ') + key, () => {
        if (index < 0) pins.push(key)
        else pins.splice(index, 1)
        renderPins()
      })
      if (index > 0)
        add('commands', '上移 ' + key, () => {
          pins.splice(index, 1)
          pins.splice(index - 1, 0, key)
          renderPins()
        })
    }
  }
  renderPins()

  return { registerPreview, renderPins }
}
