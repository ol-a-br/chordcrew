import { useMemo, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { resolveSongMetaConflicts } from '@/db'
import { analyzeSongMeta, type MetaField } from '@/utils/songMeta'
import { Button } from '@/components/shared/Button'
import { useAuth } from '@/auth/AuthContext'
import type { Song } from '@/types'

export const META_FIELD_LABEL: Record<MetaField, string> = {
  title: 'editor.fieldTitle',
  artist: 'editor.fieldArtist',
  key: 'song.key',
  tempo: 'editor.fieldTempo',
  capo: 'song.capo',
  time: 'song.timeSignature',
}

interface Props {
  song: Song
  /** Viewer: offer "Decide later". Editor: a choice is required (saving writes the text). */
  allowLater: boolean
  onClose: () => void
}

/**
 * Shown when a song is opened whose data fields disagree with its ChordPro
 * text: the user picks which value to keep; it is written into the text.
 */
export function MetaConflictDialog({ song, allowLater, onClose }: Props) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const conflicts = useMemo(() => analyzeSongMeta(song).conflicts, [song])
  const [choices, setChoices] = useState<Partial<Record<MetaField, 'text' | 'stored'>>>(
    () => Object.fromEntries(conflicts.map(c => [c.field, 'text'])),
  )
  const [saving, setSaving] = useState(false)

  const apply = async () => {
    if (!user) return
    setSaving(true)
    await resolveSongMetaConflicts(song, choices, user)
    setSaving(false)
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60" data-testid="meta-conflict-dialog">
      <div className="bg-surface-1 border border-surface-3 rounded-2xl w-full max-w-lg shadow-2xl flex flex-col max-h-[90vh]">
        <div className="flex items-center gap-3 px-5 py-4 border-b border-surface-3 shrink-0">
          <AlertTriangle size={18} className="text-amber-500 shrink-0" />
          <span className="font-semibold text-sm flex-1">{t('metaConflict.title')}</span>
        </div>

        <div className="overflow-y-auto flex-1 px-5 py-4 space-y-3">
          <p className="text-sm text-ink-muted">{t('metaConflict.intro')}</p>
          {conflicts.map(c => (
            <fieldset key={c.field} className="rounded-lg bg-surface-2 px-3 py-2 text-xs space-y-1.5">
              <legend className="sr-only">{t(META_FIELD_LABEL[c.field])}</legend>
              <p className="text-ink-faint">{t(META_FIELD_LABEL[c.field])}</p>
              {(['text', 'stored'] as const).map(source => (
                <label key={source} className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name={`meta-${c.field}`}
                    checked={choices[c.field] === source}
                    onChange={() => setChoices(prev => ({ ...prev, [c.field]: source }))}
                    className="mt-0.5 accent-amber-500"
                  />
                  <span className="min-w-0">
                    <span className="text-ink-muted">{t(source === 'text' ? 'metaConflict.fromText' : 'metaConflict.fromFields')}: </span>
                    <span className="text-ink break-words">{source === 'text' ? c.text : c.stored}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          ))}
          <p className="text-[11px] text-ink-faint">{t('metaConflict.explain')}</p>
        </div>

        <div className="flex justify-end gap-2 px-5 py-3 border-t border-surface-3 shrink-0">
          {allowLater && (
            <Button variant="ghost" size="sm" onClick={onClose}>{t('metaConflict.later')}</Button>
          )}
          <Button size="sm" onClick={apply} disabled={saving}>{t('metaConflict.apply')}</Button>
        </div>
      </div>
    </div>
  )
}
