import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from 'react'
import { getSettings, saveSettings } from '@/db'
import { ctWhoAmI, ctGetSongCategories } from './api'
import { saveToken, loadToken, clearToken } from './credentials'
import { syncCtSongs, type CtSyncResult } from './ctBookSync'
import { useAuth } from '@/auth/AuthContext'
import type { CTCategory } from './types'
import { CtApiError } from './ctErrors'
import { logDiag } from '@/utils/diagLog'
import i18n from '@/i18n'

/** A failed ChurchTools call as shown in Settings: what to do + technical detail. */
export interface CtProblem {
  message: string
  detail?: string
}

function toProblem(e: unknown, fallbackKey: string): CtProblem {
  if (e instanceof CtApiError) return { message: e.message, detail: e.detail }
  return { message: e instanceof Error ? e.message : i18n.t(fallbackKey) }
}

/**
 * Normalise a pasted church URL to its origin ("cgellwangen.church.tools/?q=x"
 * → "https://cgellwangen.church.tools"). Returns null unless it is a
 * https://<name>.church.tools address — the only targets ctProxy forwards to.
 */
export function normaliseChurchUrl(input: string): string | null {
  const raw = input.trim()
  if (!raw) return null
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`)
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.church.tools')) return null
    return url.origin
  } catch {
    return null
  }
}

interface ChurchToolsContextValue {
  isConfigured: boolean
  baseUrl: string
  token: string
  categoryId: number
  personName: string | null
  categories: CTCategory[]
  /** Checking the saved token on app start / after a URL change */
  checking: boolean
  /** The saved token could not be verified (expired, revoked, offline, …) */
  connectionError: CtProblem | null
  verifying: boolean
  verifyError: CtProblem | null
  ctSyncing: boolean
  ctLastSync: number | null
  ctSyncResult: CtSyncResult | null
  ctSyncError: CtProblem | null
  /** Resolves true when the token was verified and saved */
  saveTokenAndVerify: (token: string) => Promise<boolean>
  recheckConnection: () => void
  disconnect: () => void
  /** Resolves false (and saves nothing) when the URL is not https://<name>.church.tools */
  setBaseUrl: (url: string) => Promise<boolean>
  setCategoryId: (id: number) => Promise<void>
  syncCtBook: () => Promise<void>
}

const ChurchToolsContext = createContext<ChurchToolsContextValue | null>(null)

export function ChurchToolsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const [baseUrl, setBaseUrlState] = useState('')
  const [token, setTokenState] = useState('')
  const [categoryId, setCategoryIdState] = useState(0)
  const [personName, setPersonName] = useState<string | null>(null)
  const [categories, setCategories] = useState<CTCategory[]>([])
  const [checking, setChecking] = useState(false)
  const [connectionError, setConnectionError] = useState<CtProblem | null>(null)
  const [recheckCounter, setRecheckCounter] = useState(0)
  const [verifying, setVerifying] = useState(false)
  const [verifyError, setVerifyError] = useState<CtProblem | null>(null)
  const [ctSyncing, setCtSyncing] = useState(false)
  const [ctLastSync, setCtLastSync] = useState<number | null>(null)
  const [ctSyncResult, setCtSyncResult] = useState<CtSyncResult | null>(null)
  const [ctSyncError, setCtSyncError] = useState<CtProblem | null>(null)
  const [readyToSync, setReadyToSync] = useState(false)

  // Load persisted URL + category; then load token from credential store
  useEffect(() => {
    let cancelled = false
    getSettings().then(async s => {
      if (cancelled) return
      const url = s.churchToolsUrl ?? ''
      const catId = s.churchToolsCategoryId ?? 0
      setBaseUrlState(url)
      setCategoryIdState(catId)
      if (url) {
        const tok = await loadToken(url)
        if (!cancelled && tok) {
          setTokenState(tok)
          setReadyToSync(true)
        }
      }
    })
    return () => { cancelled = true }
  }, [])

  // Verify token and refresh person + categories whenever baseUrl or token changes.
  // A failure is kept in connectionError so Settings can say *why* the saved
  // token no longer works instead of silently showing "Enter login token".
  useEffect(() => {
    if (!baseUrl || !token) { setPersonName(null); setCategories([]); setConnectionError(null); return }
    let cancelled = false
    setChecking(true)
    setConnectionError(null)
    ctWhoAmI(baseUrl, token)
      .then(p => {
        if (cancelled) return
        setPersonName(`${p.firstName} ${p.lastName}`.trim())
        logDiag('churchtools', 'info', `Saved token OK (person #${p.id})`)
      })
      .catch(e => {
        if (cancelled) return
        setPersonName(null)
        setConnectionError(toProblem(e, 'ct.verifyFailed'))
      })
      .finally(() => { if (!cancelled) setChecking(false) })
    ctGetSongCategories(baseUrl, token)
      .then(cats => { if (!cancelled) setCategories(cats) })
      .catch(() => { if (!cancelled) setCategories([]) })
    return () => { cancelled = true }
  }, [baseUrl, token, recheckCounter])

  const recheckConnection = useCallback(() => setRecheckCounter(c => c + 1), [])

  const isConfigured = !!baseUrl && !!token

  const syncCtBook = useCallback(async () => {
    if (!baseUrl || !token || !user) return
    setCtSyncing(true)
    setCtSyncError(null)
    try {
      const result = await syncCtSongs(user.id, user.displayName, baseUrl, token, categoryId)
      setCtSyncResult(result)
      setCtLastSync(Date.now())
    } catch (e) {
      setCtSyncError(toProblem(e, 'sync.failed'))
      logDiag('churchtools', 'error', 'ChurchTools song sync failed', e instanceof CtApiError ? e.detail : e)
    } finally {
      setCtSyncing(false)
    }
  }, [baseUrl, token, categoryId, user])

  // Auto-sync on app start when credentials are already loaded
  useEffect(() => {
    if (readyToSync && baseUrl && token && user) {
      syncCtBook()
      setReadyToSync(false)
    }
  }, [readyToSync, baseUrl, token, user, syncCtBook])

  const saveTokenAndVerify = async (rawToken: string): Promise<boolean> => {
    // Pasted tokens often carry line breaks or spaces from the ChurchTools page
    const tok = rawToken.replace(/\s+/g, '')
    setVerifying(true)
    setVerifyError(null)
    logDiag('churchtools', 'info', `Verifying login token (${tok.length} chars) for ${baseUrl}`)
    try {
      const person = await ctWhoAmI(baseUrl, tok)
      setPersonName(`${person.firstName} ${person.lastName}`.trim())
      setConnectionError(null)
      await saveToken(baseUrl, tok)
      setTokenState(tok)
      logDiag('churchtools', 'info', `Login token verified and saved (person #${person.id})`)
      ctGetSongCategories(baseUrl, tok).then(setCategories).catch(() => setCategories([]))
      // Trigger initial sync after first successful token verification
      if (user) {
        setCtSyncing(true)
        setCtSyncError(null)
        syncCtSongs(user.id, user.displayName, baseUrl, tok, categoryId)
          .then(result => { setCtSyncResult(result); setCtLastSync(Date.now()) })
          .catch(e => {
            setCtSyncError(toProblem(e, 'sync.failed'))
            logDiag('churchtools', 'error', 'ChurchTools song sync failed', e instanceof CtApiError ? e.detail : e)
          })
          .finally(() => setCtSyncing(false))
      }
      return true
    } catch (e) {
      setVerifyError(toProblem(e, 'ct.verifyFailed'))
      if (!(e instanceof CtApiError)) logDiag('churchtools', 'error', 'Token verification failed', e)
      return false
    } finally {
      setVerifying(false)
    }
  }

  const disconnect = async () => {
    setTokenState('')
    setPersonName(null)
    setCategories([])
    setCtLastSync(null)
    setCtSyncResult(null)
    setConnectionError(null)
    logDiag('churchtools', 'info', 'Disconnected')
    await clearToken()
  }

  const setBaseUrl = async (url: string): Promise<boolean> => {
    const normalised = normaliseChurchUrl(url)
    if (!normalised) {
      logDiag('churchtools', 'warn', `Rejected church URL "${url.trim()}"`)
      return false
    }
    setBaseUrlState(normalised)
    setPersonName(null)
    setCategories([])
    setTokenState('')
    setConnectionError(null)
    setVerifyError(null)
    logDiag('churchtools', 'info', `Church URL set to ${normalised}`)
    await saveSettings({ churchToolsUrl: normalised })
    await clearToken()
    return true
  }

  const setCategoryId = async (id: number) => {
    setCategoryIdState(id)
    await saveSettings({ churchToolsCategoryId: id })
  }

  return (
    <ChurchToolsContext.Provider value={{
      isConfigured, baseUrl, token, categoryId, personName,
      categories, checking, connectionError, verifying, verifyError,
      ctSyncing, ctLastSync, ctSyncResult, ctSyncError,
      saveTokenAndVerify, recheckConnection, disconnect, setBaseUrl, setCategoryId, syncCtBook,
    }}>
      {children}
    </ChurchToolsContext.Provider>
  )
}

export function useChurchTools(): ChurchToolsContextValue {
  const ctx = useContext(ChurchToolsContext)
  if (!ctx) throw new Error('useChurchTools must be used inside ChurchToolsProvider')
  return ctx
}
