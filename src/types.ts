// ─── Core entity types — mirrors the ChordCrew spec data model ───────────────

import type { LanguageCode } from '@/i18n'

export interface User {
  id: string
  email: string
  displayName: string
  photoURL?: string
}

export interface Book {
  id: string
  title: string
  description?: string
  author: string
  ownerId: string
  sharedTeamId?: string
  sourceType?: 'churchtools'  // CT-backed songbook; songs are pulled from ChurchTools
  readOnly: boolean
  shareable: boolean
  createdAt: number   // Unix ms
  updatedAt: number
}

export interface Transcription {
  content: string           // Raw ChordPro text — source of truth
  key: string               // e.g. "G", "Eb", "F#m"
  capo: number              // 0 = no capo
  tempo: number             // BPM
  timeSignature: string     // "4/4", "3/4", etc.
  duration: number          // seconds (0 = unknown)
  chordNotation: 'standard' // always standard
  instrument: string        // "guitar" | "piano" | etc. (metadata only)
  tuning: string            // "standard" | etc.
  format: 'chordpro'
}

export interface Song {
  id: string
  bookId: string
  title: string
  artist: string
  tags: string[]
  searchText: string        // denormalised: "Artist Title tag1 tag2"
  isFavorite: boolean
  savedAt: number
  updatedAt: number
  accessedAt?: number       // last time the song was opened in viewer (for "recently accessed" sort)
  ctSongId?: number         // ChurchTools song ID (set only for CT-backed songs)
  ctArrangementId?: number  // ChurchTools arrangement ID (default arrangement of ctSongId)
  linkedSongIds?: string[]  // IDs of linked copies in other books (bidirectional)
  transcription: Transcription
}

export interface SongVersion {
  id: string
  songId: string
  content: string           // ChordPro snapshot
  savedAt: number
  savedByUserId: string
  savedByDisplayName: string
  versionNumber: 1 | 2 | 3
}

export type AnnotationType = 'text' | 'highlight' | 'symbol'

export interface AnnotationPosition {
  section?: string
  lineIndex: number
  charIndex: number
}

export interface Annotation {
  id: string
  songId: string
  userId: string
  type: AnnotationType
  position: AnnotationPosition
  content: string
  isPrivate: boolean
  createdAt: number
  updatedAt: number
}

export interface Setlist {
  id: string
  name: string
  description?: string
  date?: string             // ISO8601 planned service date
  ownerId: string
  sharedTeamId?: string
  createdAt: number
  updatedAt: number
  accessedAt?: number       // last time the setlist was opened (for recently accessed sort)
}

export type SetlistItemType = 'song' | 'divider'

export interface SetlistItem {
  id: string
  setlistId: string
  order: number
  type: SetlistItemType
  songId?: string
  dividerName?: string
  transposeOffset: number   // semitones; 0 = no change
  columnCount?: number      // override; undefined = use global setting
  notes?: string
}

export type TeamMemberRole = 'owner' | 'contributor' | 'reader'

export interface TeamMember {
  userId: string
  email: string
  displayName: string
  role: TeamMemberRole
}

export interface TeamInvite {
  email: string
  role: 'contributor' | 'reader'
  invitedAt: number
  // Link-based invites (no email match required). Every member can read the team
  // document, so it holds only the SHA-256 of the link's random token — otherwise
  // a reader could use an open contributor link for a second account.
  tokenHash?: string
  token?: string   // legacy: raw token from older app versions, hashed on the next write
}

export interface Team {
  id: string
  name: string
  description?: string
  ownerId: string
  ownerEmail: string
  ownerDisplayName: string
  members: TeamMember[]
  invites: TeamInvite[]
  createdAt: number
  updatedAt: number
  // Access-control fields derived from ownerId/members/invites by
  // withAccessFields() (src/utils/teamAccess.ts). Firestore security rules and
  // the invite Cloud Functions rely on them — never set them by hand.
  memberIds?: string[]                        // owner + every member uid
  roles?: Record<string, TeamMemberRole>      // uid → role
  inviteEmails?: string[]                     // lower-cased emails of pending email invites
}

export interface SongNote {
  id: string          // "{userId}:{songId}"
  songId: string
  userId: string
  content: string
  updatedAt: number
}

export type SyncStatus = 'clean' | 'pending' | 'conflict' | 'deleted'

export interface SyncState {
  id: string                // "{entityType}:{entityId}"
  entityType: 'book' | 'song' | 'setlist' | 'setlistItem' | 'annotation'
  entityId: string
  localVersion: number
  syncedVersion: number
  status: SyncStatus
  updatedAt: number
  deleteFromPaths?: string[]  // Firestore paths to delete when status === 'deleted'
}

// ─── UI / app state types ─────────────────────────────────────────────────────

export type NotesPanelSize = 'small' | 'medium' | 'large'

export interface AppSettings {
  language: LanguageCode
  darkMode: boolean
  defaultColumnCount: number  // 1–5
  pedalKeyNext: string        // keydown event.key, default "ArrowRight"
  pedalKeyPrev: string        // keydown event.key, default "ArrowLeft"
  fontScale: number           // multiplier, default 1.0
  continuousScroll: boolean   // false = page-flip (default), true = continuous scroll
  onboardingDone: boolean     // true after user completes or skips onboarding
  metronomeMode: 'light' | 'sound' | 'both'  // visual flash only, audio only, or both
  metronomeLarge: boolean                     // large metronome button + beat dot in performance mode
  noteAutoShowMs: number  // ms to auto-show notes on song transition in performance mode
  notesAlwaysShow: boolean  // keep the user's note open whenever a song with a note is shown (Viewer + Performance)
  notesPanelSize: NotesPanelSize  // notes area: width in Performance mode, height in Viewer
  churchToolsUrl: string
  churchToolsToken: string
  churchToolsCategoryId: number  // CT song category id; 0 = first/default category
  // MIDI out (Kemper Profiler) — per device, never synced. See src/midi/.
  midiEnabled: boolean           // send the song's rig + tempo when a song is opened
  midiOutputId: string           // selected Web MIDI output port id ('' = none)
  midiOutputName: string         // its name — fallback match when the browser assigns a new port id
  midiChannel: number            // 1–16 (the Kemper listens on its "MIDI Global Channel", default Omni)
  midiSendRig: boolean           // send the song's {x_kemper_rig}; off = keep whatever rig is loaded on the Kemper
  midiSendTempo: boolean         // send the song's {tempo}
  midiTempoMode: 'nrpn' | 'tap'  // exact Rig Tempo via NRPN, or 4× Tap Tempo
}

export const DEFAULT_SETTINGS: AppSettings = {
  language: 'en',
  darkMode: true,
  defaultColumnCount: 2,
  pedalKeyNext: 'ArrowRight',
  pedalKeyPrev: 'ArrowLeft',
  fontScale: 1.0,
  continuousScroll: false,
  onboardingDone: false,
  metronomeMode: 'light',
  metronomeLarge: false,
  noteAutoShowMs: 2000,
  notesAlwaysShow: false,
  notesPanelSize: 'medium',
  churchToolsUrl: '',
  churchToolsToken: '',
  churchToolsCategoryId: 0,
  midiEnabled: false,
  midiOutputId: '',
  midiOutputName: '',
  midiChannel: 1,
  midiSendRig: true,
  midiSendTempo: true,
  midiTempoMode: 'nrpn',
}

// ─── chords.wiki import types ─────────────────────────────────────────────────

export interface ChordsWikiTranscription {
  format: string
  type: string
  chord_notation: string
  instrument: string
  tuning: string
  parts: unknown[]
  recording: unknown[]
  capo: number
  duration: number
  tempo: number
  time_signature: string
  key: string
  content: string
}

export interface ChordsWikiSong {
  id: string
  title: string
  artist: string
  tags?: string[]
  search_text?: string
  saved: string
  transcription: ChordsWikiTranscription
}

export interface ChordsWikiSetlistItem {
  order: number
  type: 'song' | 'set'
  name?: string
  song?: {
    id: string
    title: string
    artist: string
    book_ref?: { id: string; song_id: string }
  }
}

export interface ChordsWikiSetlist {
  id: string
  name: string
  created: string
  description?: string
  items: Record<string, ChordsWikiSetlistItem>
}

export interface ChordsWikiBook {
  id: string
  title: string
  author: string
  description?: string
  readOnly: boolean
  shareable: boolean
  created: string
  songs: Record<string, ChordsWikiSong>
}

export interface ChordsWikiExport {
  filetype: 'library-backup'
  version: number
  created: number
  uid: string
  library: {
    books: Record<string, ChordsWikiBook>
    setlists: Record<string, ChordsWikiSetlist>
    favorites: Record<string, unknown>
    audio: Record<string, unknown>
    midi: { sequences: Record<string, unknown> }
  }
}
