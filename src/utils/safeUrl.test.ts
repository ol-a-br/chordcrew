import { describe, it, expect } from 'vitest'
import { safeExternalUrl } from './safeUrl'

describe('safeExternalUrl', () => {
  it('keeps web links', () => {
    expect(safeExternalUrl('https://example.com/song?id=1#a')).toBe('https://example.com/song?id=1#a')
    expect(safeExternalUrl(' http://example.com/ ')).toBe('http://example.com/')
  })

  it('assumes https when the scheme is missing', () => {
    expect(safeExternalUrl('www.example.com/song')).toBe('https://www.example.com/song')
  })

  it.each([
    'javascript:alert(1)', 'JavaScript:alert(1)', ' javascript:alert(1)', 'java\nscript:alert(1)', '\u0001javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>', 'vbscript:x', 'file:///etc/passwd', 'intent://x#Intent;end', 'https://', '', undefined,
  ])('rejects %j', value => {
    const result = safeExternalUrl(value)
    expect(result === undefined || result.startsWith('https://')).toBe(true)
    expect(result ?? '').not.toMatch(/^\s*(javascript|data|vbscript|file|intent):/i)
  })
})
