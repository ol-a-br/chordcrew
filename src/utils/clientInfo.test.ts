import { describe, it, expect } from 'vitest'
import { describeDevice } from './clientInfo'

const MAC_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15'
const MAC_CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
const IPAD_WEBVIEW = 'Mozilla/5.0 (iPad; CPU OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'

describe('describeDevice', () => {
  it.each([
    ['iPad, Safari', MAC_SAFARI, 5, false],          // iPadOS pretends to be a Mac
    ['iPad, installed app', MAC_SAFARI, 5, true],
    ['iPad, in-app browser', IPAD_WEBVIEW, 5, false], // e.g. Web MIDI Browser
    ['Mac, Safari', MAC_SAFARI, 0, false],
    ['Mac, Chrome', MAC_CHROME, 0, false],
    ['Windows, Edge', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0', 0, false],
    ['Android, Chrome', 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36', 5, false],
    ['other, in-app browser', '', 0, false],
  ])('%s', (expected, ua, touch, installed) => {
    expect(describeDevice(ua, touch, installed)).toBe(expected)
  })
})
