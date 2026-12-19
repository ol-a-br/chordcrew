import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ClipboardCopy, Trash2, Check } from 'lucide-react'
import { Button } from '@/components/shared/Button'
import { readDiag, clearDiag, subscribeDiag, formatDiag, type DiagEntry } from '@/utils/diagLog'

/** Settings → Diagnostics: recent ChurchTools and sync events, for bug reports. */
export function DiagnosticsSection() {
  const { t } = useTranslation()
  const [entries, setEntries] = useState<DiagEntry[]>(() => readDiag())
  const [copied, setCopied] = useState(false)

  useEffect(() => subscribeDiag(() => setEntries(readDiag())), [])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(formatDiag(entries))
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch { /* clipboard unavailable */ }
  }

  const newestFirst = [...entries].reverse()

  return (
    <section>
      <h2 className="text-xs text-ink-faint uppercase tracking-wider mb-2">{t('settings.diag.title')}</h2>
      <div className="bg-surface-1 rounded-xl px-4 py-3 space-y-3">
        <p className="text-xs text-ink-muted">{t('settings.diag.hint')}</p>
        {newestFirst.length === 0 ? (
          <p className="text-xs text-ink-faint">{t('settings.diag.empty')}</p>
        ) : (
          <ul className="max-h-60 overflow-y-auto space-y-1 font-mono text-[11px] leading-snug" data-testid="diag-log">
            {newestFirst.map((e, i) => (
              <li key={`${e.at}-${i}`} className={
                e.level === 'error' ? 'text-red-400' : e.level === 'warn' ? 'text-amber-400' : 'text-ink-muted'
              }>
                <span className="text-ink-faint">{new Date(e.at).toLocaleString()} [{e.area}]</span>{' '}
                {e.message}
                {e.detail && <span className="text-ink-faint"> — {e.detail}</span>}
              </li>
            ))}
          </ul>
        )}
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" onClick={copy} disabled={entries.length === 0}>
            {copied ? <Check size={13} /> : <ClipboardCopy size={13} />}
            {copied ? t('settings.diag.copied') : t('settings.diag.copy')}
          </Button>
          <Button variant="ghost" size="sm" onClick={clearDiag} disabled={entries.length === 0}>
            <Trash2 size={13} />
            {t('settings.diag.clear')}
          </Button>
        </div>
      </div>
    </section>
  )
}
