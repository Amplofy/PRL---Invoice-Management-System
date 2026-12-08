/** Print a generated document after its webfonts settle, without inline scripts. */
export function printWhenReady(win: Window, delayMs = 300): void {
  let printed = false
  const run = () => {
    if (printed) return
    printed = true
    try {
      win.focus()
      win.print()
    } catch {
      /* the window may have been closed */
    }
  }
  const timer = window.setTimeout(run, delayMs)
  const fonts = win.document.fonts
  if (fonts?.ready) {
    fonts.ready.then(() => {
      window.clearTimeout(timer)
      run()
    }).catch(() => undefined)
  }
}
