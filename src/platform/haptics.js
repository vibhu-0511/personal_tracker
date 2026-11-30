import { withPlugin } from './native.js'

const STYLES = { light: 'Light', medium: 'Medium', heavy: 'Heavy' }

// A short tap of haptic feedback on native; resolves false (no-op) on the web.
export function impact(style = 'light', opts) {
  return withPlugin('haptics', async ({ Haptics, ImpactStyle }) => {
    await Haptics.impact({ style: ImpactStyle[STYLES[style] || 'Light'] })
    return true
  }, false, opts)
}
