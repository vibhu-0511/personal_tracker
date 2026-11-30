// Native (Capacitor) detection and plugin loading. Capacitor injects window.Capacitor
// into the iOS web view; on the web it is absent, so detection needs no import and the
// @capacitor/* packages are fetched with dynamic import() on native only.
// Every helper here and in the sibling adapters is total: it never throws, and on the
// web (or on any plugin error) it resolves to its fallback.

export function isNative(win = globalThis) {
  try {
    return Boolean(win?.Capacitor?.isNativePlatform?.())
  } catch {
    return false
  }
}

const LOADERS = {
  haptics: () => import('@capacitor/haptics'),
  keyboard: () => import('@capacitor/keyboard'),
  statusBar: () => import('@capacitor/status-bar'),
  secureStorage: () => import('@aparajita/capacitor-secure-storage'),
}

// opts.win and opts.load(name) are for tests.
export async function withPlugin(name, fn, fallback, { win, load } = {}) {
  if (!isNative(win)) return fallback
  try {
    const mod = await (load ? load(name) : LOADERS[name]())
    return await fn(mod)
  } catch {
    return fallback
  }
}

export function hideKeyboard(opts) {
  return withPlugin('keyboard', async ({ Keyboard }) => {
    await Keyboard.hide()
    return true
  }, false, opts)
}

// dark = true for light text on a dark background (Capacitor's Style.Dark).
export function setStatusBarStyle(dark, opts) {
  return withPlugin('statusBar', async ({ StatusBar, Style }) => {
    await StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light })
    return true
  }, false, opts)
}
