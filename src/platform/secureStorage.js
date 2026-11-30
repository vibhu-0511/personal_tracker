import { withPlugin } from './native.js'

// iOS Keychain via @aparajita/capacitor-secure-storage. Strings only.
// On the web there is no secure store: get resolves null, set/remove resolve false.

export function secureGet(key, opts) {
  return withPlugin('secureStorage', ({ SecureStorage }) => SecureStorage.getItem(key), null, opts)
}

export function secureSet(key, value, opts) {
  return withPlugin('secureStorage', async ({ SecureStorage }) => {
    await SecureStorage.setItem(key, value)
    return true
  }, false, opts)
}

export function secureRemove(key, opts) {
  return withPlugin('secureStorage', async ({ SecureStorage }) => {
    await SecureStorage.removeItem(key)
    return true
  }, false, opts)
}
