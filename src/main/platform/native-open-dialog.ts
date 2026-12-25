import type { OpenDialogOptions, OpenDialogReturnValue } from 'electron'

interface DialogOwner {
  isDestroyed(): boolean
  isMinimized(): boolean
  restore(): void
  show(): void
  focus(): void
}

type OpenDialog = (options: OpenDialogOptions) => Promise<OpenDialogReturnValue>
const cancelled = (): OpenDialogReturnValue => ({ canceled: true, filePaths: [] })

/** Keep native pickers attached to the trusted app window, including after tray activation. */
export function createNativeOpenDialog<Owner extends DialogOwner>(dependencies: {
  getOwner(): Owner | null
  present(owner: Owner, options: OpenDialogOptions): Promise<OpenDialogReturnValue>
}): OpenDialog & { cancel(): boolean; onScreen(): boolean } {
  let visible = false
  let pending: Promise<unknown> = Promise.resolve()
  const waiting = new Set<() => void>()
  const open = (options: OpenDialogOptions): Promise<OpenDialogReturnValue> => {
    let abandoned = false
    const shown = pending.then(async () => {
      if (abandoned) return cancelled()
      const owner = dependencies.getOwner()
      if (!owner || owner.isDestroyed()) throw new Error('NATIVE_DIALOG_WINDOW_UNAVAILABLE')
      if (owner.isMinimized()) owner.restore()
      owner.show()
      owner.focus()
      visible = true
      try { return await dependencies.present(owner, options) } finally { visible = false }
    })
    // The next dialog waits until this one has really left the screen, even when its answer is no longer wanted.
    pending = shown.catch(() => undefined)
    return new Promise((resolve, reject) => {
      const abandon = () => { abandoned = true; resolve(cancelled()) }
      waiting.add(abandon)
      shown.then(result => { waiting.delete(abandon); resolve(result) }, error => { waiting.delete(abandon); reject(error) })
    })
  }
  return Object.assign(open, {
    /** True until the dialog has really gone, even when its answer is no longer wanted. */
    onScreen: () => visible,
    /** The system offers no way to close its dialog; whoever asked goes on as if it was cancelled. */
    cancel() {
      const any = waiting.size > 0
      for (const abandon of [...waiting]) abandon()
      waiting.clear()
      return any
    }
  })
}

let present: ReturnType<typeof createNativeOpenDialog> | undefined
type ProductSelection = (options: OpenDialogOptions, native: OpenDialog) => Promise<OpenDialogReturnValue>
let productSelection: ProductSelection | undefined

/** Decides per request between the page's own selector and the system dialog; paths stay inside Main. */
export function configureProductOpenDialog(selection: ProductSelection): void {
  productSelection = selection
}

export function configureNativeOpenDialog<Owner extends DialogOwner>(dependencies: {
  getOwner(): Owner | null
  present(owner: Owner, options: OpenDialogOptions): Promise<OpenDialogReturnValue>
}): void {
  present = createNativeOpenDialog(dependencies)
}

const showPresent: OpenDialog = options => present ? present(options) : Promise.reject(new Error('NATIVE_DIALOG_NOT_CONFIGURED'))

export function showNativeOpenDialog(options: OpenDialogOptions): Promise<OpenDialogReturnValue> {
  return productSelection ? productSelection(options, showPresent) : showPresent(options)
}

export function nativeOpenDialogOnScreen(): boolean { return present?.onScreen() ?? false }

/** Ends every wait for a system dialog; true when there was one. */
export function cancelNativeOpenDialogs(): boolean { return present?.cancel() ?? false }
