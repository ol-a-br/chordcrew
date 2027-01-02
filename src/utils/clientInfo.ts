/**
 * What the server log may know about a device: a coarse type and the app build,
 * enough to tell "the iPad" from "the laptop". Never the full user agent.
 */

export function describeDevice(ua: string, touchPoints: number, installed: boolean): string {
  const os =
    // iPadOS Safari calls itself a Mac; only the touch screen gives it away
    /iPad/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1) ? 'iPad'
    : /iPhone|iPod/.test(ua) ? 'iPhone'
    : /Android/.test(ua) ? 'Android'
    : /CrOS/.test(ua) ? 'ChromeOS'
    : /Windows/.test(ua) ? 'Windows'
    : /Macintosh/.test(ua) ? 'Mac'
    : /Linux/.test(ua) ? 'Linux'
    : 'other'
  const browser =
    installed ? 'installed app'
    : /Edg/.test(ua) ? 'Edge'
    : /Firefox|FxiOS/.test(ua) ? 'Firefox'
    : /Chrome|CriOS/.test(ua) ? 'Chrome'
    : /Safari/.test(ua) ? 'Safari'
    : 'in-app browser'  // e.g. the Web MIDI Browser on iPad
  return `${os}, ${browser}`
}

export function clientInfo(): { device: string; build: string } {
  const installed = typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches
  return {
    device: typeof navigator === 'undefined' ? 'unknown'
      : describeDevice(navigator.userAgent ?? '', navigator.maxTouchPoints ?? 0, installed),
    build: typeof __BUILD_TIME__ === 'undefined' ? 'dev' : __BUILD_TIME__.slice(0, 16),
  }
}
