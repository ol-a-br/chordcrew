import { useEffect, useState } from 'react'
import { Trash2, X } from 'lucide-react'
import { Trans, useTranslation } from 'react-i18next'
import { db } from '@/db'
import { firebaseConfigured } from '@/firebase'
import { Button } from '@/components/shared/Button'
import { deleteTeamEverywhere } from '@/sync/teamDeletion'
import { confirmsName } from '@/utils/confirmName'
import type { Team } from '@/types'

/**
 * Deleting a team destroys shared work of every member and can't be undone, so
 * a click is not enough: the owner has to type the team's name. Deliberately no
 * Enter shortcut — typing and pressing the button are two separate decisions.
 */
export function DeleteTeamDialog({ team, userId, onDeleted, onClose }: {
  team: Team
  userId: string
  onDeleted: () => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [typed, setTyped] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const [counts, setCounts] = useState<{ songs: number; setlists: number } | null>(null)

  useEffect(() => {
    (async () => {
      const bookIds = await db.books.where('sharedTeamId').equals(team.id).primaryKeys() as string[]
      setCounts({
        songs: await db.songs.where('bookId').anyOf(bookIds).count(),
        setlists: await db.setlists.where('sharedTeamId').equals(team.id).count(),
      })
    })()
  }, [team.id])

  const confirmed = confirmsName(typed, team.name)
  const close = () => { if (!deleting) onClose() }

  const handleDelete = async () => {
    if (!confirmed || deleting) return
    if (firebaseConfigured && !navigator.onLine) { setError(t('teamDetail.delete.offline')); return }
    setDeleting(true)
    setError('')
    try {
      await deleteTeamEverywhere(team.id, userId)
      onDeleted()
    } catch (err) {
      setError(t('teamDetail.delete.failed', { reason: err instanceof Error ? err.message : String(err) }))
      setDeleting(false)
    }
  }

  return (
    // !m-0: the page's space-y-* would otherwise push the overlay down
    <div className="fixed inset-0 !m-0 z-50 flex items-center justify-center p-4 bg-black/60" onClick={close}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('teamDetail.delete.title', { team: team.name })}
        className="bg-surface-1 border border-surface-3 rounded-2xl w-full max-w-md max-h-full overflow-y-auto shadow-2xl"
        onClick={e => e.stopPropagation()}
        onKeyDown={e => { if (e.key === 'Escape') close() }}
      >
        <div className="flex items-center gap-3 px-5 py-4 border-b border-surface-3">
          <Trash2 size={16} className="text-red-400 shrink-0" />
          <span className="font-semibold text-sm flex-1 truncate">{t('teamDetail.delete.title', { team: team.name })}</span>
          <button onClick={close} disabled={deleting} title={t('common.close')} className="text-ink-muted hover:text-ink p-1 rounded">
            <X size={16} />
          </button>
        </div>
        <div className="px-5 py-4 space-y-4">
          <div className="text-sm text-ink-muted space-y-2">
            <p>{t('teamDetail.delete.intro')}</p>
            <ul className="list-disc pl-5 space-y-1 text-ink">
              {counts && <li>{t('teamDetail.delete.songs', { count: counts.songs })}</li>}
              {counts && <li>{t('teamDetail.delete.setlists', { count: counts.setlists })}</li>}
              {team.members.length > 0 && <li>{t('teamDetail.delete.members', { count: team.members.length })}</li>}
              {team.invites.length > 0 && <li>{t('teamDetail.delete.invites', { count: team.invites.length })}</li>}
            </ul>
            <p>{t('teamDetail.delete.keepHint')}</p>
            <p className="text-red-400 font-medium">{t('teamDetail.delete.noUndo')}</p>
          </div>
          <label className="block space-y-1.5">
            <span className="text-xs text-ink-muted">
              <Trans i18nKey="teamDetail.delete.typeName" values={{ team: team.name }}
                components={{ b: <span className="text-ink font-semibold" /> }} />
            </span>
            <input
              autoFocus
              value={typed}
              onChange={e => setTyped(e.target.value)}
              disabled={deleting}
              autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
              className="w-full bg-surface-2 border border-surface-3 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-red-400/60"
            />
          </label>
          {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={close} disabled={deleting}>{t('common.cancel')}</Button>
            <Button variant="danger" onClick={handleDelete} disabled={!confirmed || deleting}>
              {deleting ? t('teamDetail.delete.deleting') : t('teamDetail.delete.button')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
