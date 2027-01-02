/**
 * Compare a name typed as confirmation with the real one. Ignores what a
 * keyboard changes on its own — iPads turn ' " - into typographic characters
 * and capitalise words — but the whole name has to be typed.
 */
export function confirmsName(typed: string, name: string): boolean {
  const normalize = (s: string) => s.normalize('NFC')
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u00AB\u00BB]/g, '"')
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/\s+/g, ' ').trim().toLowerCase()
  return normalize(typed) !== '' && normalize(typed) === normalize(name)
}
