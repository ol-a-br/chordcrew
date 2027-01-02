# ChordCrew — Claude Code Guide

## What this project is

ChordCrew is an open-source worship-team chord & lyrics PWA. Worship bands use it to manage ChordPro songs and setlists — online and offline.

Repo: https://github.com/ol-a-br/chordcrew

## Commands

```bash
npm run dev       # dev server → localhost:5173
npm run build     # TypeScript check + Vite build
npm run preview   # preview production build
npm run deploy    # build + firebase deploy (needs firebase-tools + login)
npm run test:unit # Vitest unit tests (src/**/*.test.ts — pure-function logic like fuzzySearch, chordpro, linkedSongs)
npm test          # Playwright E2E tests
npm run test:ui   # Playwright interactive UI
npm run test:auth # Redirect sign-in E2E against the Firebase Auth emulator (tests/auth/, no Java needed)
npm run test:firebase # Firestore rules, Cloud Functions + multi-device setlist sync on the emulators (tests/firebase/, needs Java 21+; not at the same time as test:auth — shared port)
npm run android:emulator  # boot the Android tablet AVD (scripts/android-emulator.sh create|start|stop|status)
npm run android:prep      # once per AVD: Chrome first-run + flag so Playwright can drive it (scripts/android-chrome-prep.mjs)
npm run test:android      # main E2E suite in real Chrome on that emulator via adb (tests/fixtures.ts)
                          # ANDROID=1 npm run test:auth runs the redirect sign-in test on it too
```

See the README's [Testing](README.md#testing) section for prerequisites and one-time Android emulator setup.

## Key documents

- `docs/requirements.md` — requirements spec with implementation status (REQ-IDs)
- `docs/roadmap.md` — phased implementation plan with decision log
- `docs/deployment.md` — CI/CD setup, branch strategy, security checklist, Dependabot notes
- `docs/midi-kemper.md` — Kemper MIDI out: protocol bytes, implementation, hardware test checklist, sources
- `data/chords_wiki_library_export_20260329.json` — real export (4 books, 298 songs, 88 setlists)

## Branch strategy

- **`develop`** — active development; all commits go here (default branch)
- **`main`** — production-stable; updated via PR at major milestones only, always with "Create a merge commit" (a squash caused false conflicts); triggers Firebase deploy when CI is re-enabled

Auto-deploy is currently **disabled** (workflow_dispatch only). Deploy manually with `npm run deploy`. See `docs/deployment.md` for the full checklist to re-enable CI/CD safely when adding collaborators.

## Architecture

**Offline-first**: Dexie.js (IndexedDB) is the source of truth. Firestore is sync-only. All reads and writes go through `src/db/index.ts`.

**Song metadata has one source**: title, artist, key, tempo, capo and time live in the ChordPro text as directives. `song.title`/`artist` and `transcription.key/tempo/capo/timeSignature` are a derived cache for list, search and sort — every song write must derive them from the text (`normalizeSong` / `songFieldsFromText` in `src/utils/songMeta.ts`), never set them independently. Read the key from the `{key}` directive. Fields that disagree with the text are resolved only by the user (`MetaConflictDialog`, Curation → Song data). Linked copies keep their own `{key}` (D3).

**Sync is manual**: User presses "Sync Now" in Settings. `SyncContext` + `src/sync/firestoreSync.ts` handle upload/download with last-write-wins. Never add automatic or background sync.

**Stage-safe**: nothing syncs or pops up in Performance mode. Do not add network calls or toasts in `PerformancePage`. The 5-minute update check in `SyncContext` keeps running there on purpose (three small reads, no UI).

**Teams**: Scoped via `Book.sharedTeamId`. Team songs/setlists live in the same Dexie tables as personal content; role enforcement is at the read/write layer. Firestore paths: `/users/{uid}/songs|books|setlists` (personal) and `/teams/{teamId}/songs|setlists` (shared).

## Commit discipline

Commit after each logical unit of work — not at the end of the session. Specifically:

- **After each feature or fix** that builds cleanly (`npm run build`) and has passed any relevant tests
- **Before starting something new** — never carry uncommitted changes across task boundaries
- **Before context gets large** — long sessions compress context; uncommitted code in a rewrite can silently drop earlier features (see: transpose dropdown incident)
- **One concern per commit** — do not bundle unrelated changes; a commit message should describe one thing

Use targeted `Edit` calls on specific code sections rather than full-file `Write` rewrites. Full rewrites are the main way existing features get silently lost across context boundaries.

## Key constraints — never violate these

- Chord notation is always **Standard** (A B C D E F G). Never rewrite enharmonics, never use German H/B notation.
- Sync model is **manual only** — no automatic, no background, no optimistic sync.
- Dark mode is **always on** (`class="dark"` on `<html>`). Do not add a light mode toggle.
- Design tokens are fixed — do not change the surface/ink/chord colour palette or the Outfit + JetBrains Mono fonts.
- MIT licence — do not add dependencies with incompatible licences.
- Firestore rules are code — change `firestore.rules` (never the Firebase console), cover the change in `tests/firebase/`, and run `npm run test:firebase`. Any new collection needs an explicit rule; everything unlisted is denied.
- UI text is **static localization only**: every user-visible string (buttons, labels, tooltips, placeholders, toasts, dialogs, help text) lives in `src/i18n/<lang>.json` and is read with `t()` / `<Trans>` — never hardcode it in a component. Add new keys to **every** language file (en + de). `src/i18n/i18n.test.ts` fails on hardcoded JSX text, missing keys and mismatched placeholders. Song content is never translated, and browser machine translation stays disabled (`translate="no"` in `index.html`). A new language = a new JSON file plus one entry in `LANGUAGES` (`src/i18n/index.ts`).
- A Content-Security-Policy is set in `firebase.json` (production only — the Vite dev server has none). Loading anything from a new external origin (script, style, font, image, API, iframe) requires adding that origin to the CSP, or it will silently fail in production. Never add `'unsafe-eval'` or inline-script allowances.

## Design tokens (Tailwind)

```js
colors: {
  surface: { 0: '#0d1117', 1: '#161b22', 2: '#21262d', 3: '#30363d' },
  ink:     { DEFAULT: '#e6edf3', muted: '#8b949e', faint: '#484f58' },
  chord:   { DEFAULT: '#f59e0b', light: '#fbbf24', dark: '#d97706' },
  section: '#38bdf8',
}
fonts: ui = 'Outfit', mono = 'JetBrains Mono'
```

## Source layout

```
src/
  main.tsx                        # Entry point
  App.tsx                         # Router — all routes
  index.css                       # Tailwind base + ChordPro renderer CSS
  types.ts                        # All TypeScript types
  auth/AuthContext.tsx             # Google login + local-mode fallback
  db/index.ts                     # Dexie schema + query helpers (getMyTeams, getTeamRole)
  firebase/index.ts               # Firebase init (graceful no-op if unconfigured)
  i18n/{index,en,de}.ts/json      # react-i18next EN+DE; LANGUAGES registry in index.ts; i18n.test.ts guards it
  hooks/useKeyboard.ts            # Pedal/keyboard nav hook
  firebase/appCheckToken.ts       # ensureAppCheck(): renews App Check tokens before they expire
  firebase/callable.ts            # callFunction() for all Cloud Functions, reportProblem() for the server log
  midi/
    kemper.ts                     # Pure Kemper MIDI builders: rig (PC / Perf.Slot), NRPN tempo, tap tempo
    midiService.ts                # Web MIDI wrapper: access/permission, output lookup, send on song change
    useSongMidi.ts                # Hook for Viewer + Performance: sends {x_kemper_rig} + {tempo} on song change
  utils/chordpro.ts               # parse, renderToHtml, extractMeta, buildSearchText
  utils/safeUrl.ts                # {url} directive → http(s) link or nothing; use for any link built from song text
  sync/
    firestoreSync.ts              # uploadPending, downloadPersonal, downloadTeams, syncNow
    syncSteps.ts                  # SyncSteps: times each step of a sync, renews the App Check token
    teamDeletion.ts               # deleteTeamEverywhere (owner) + applyTeamDeletions (every device, each sync)
    SyncContext.tsx                # SyncProvider — status, pendingCount, lastSync, syncNow
  components/
    auth/LoginPage.tsx
    layout/AppShell.tsx           # Sidebar nav + mobile top bar + SyncBadge + TeamInviteNotification
    shared/Button.tsx
    shared/ErrorBoundary.tsx      # Wraps the whole app: recovery screen + Reload instead of a blank page on any crash
    editor/ChordProEditor.tsx     # CodeMirror 6 with ChordPro syntax highlight
    viewer/SongRenderer.tsx       # dangerouslySetInnerHTML chordsheetjs output
    import/ChordsWikiImporter.tsx # chords.wiki JSON importer
    teams/TeamInviteNotification.tsx  # Checks Firestore for pending invites on mount
  pages/
    LibraryPage.tsx               # Song list; team nav in sidebar; team-aware create
    EditorPage.tsx
    ViewerPage.tsx                # Arrow key column navigation + setlist boundary toasts
    PerformancePage.tsx
    SetlistsPage.tsx
    SetlistDetailPage.tsx         # Reorder, add/remove songs, per-slot overrides
    TeamsPage.tsx                 # List teams; create team form
    TeamDetailPage.tsx            # Members, invites, role management; onSnapshot live sync
    ImportPage.tsx
    CurationPage.tsx              # Duplicates (Jaccard), parse errors scan, CSV export
    KemperRigsPage.tsx            # /midi/rigs: table of every song's rig + tempo, inline edit, bulk rig replace
    HelpPage.tsx                  # User documentation, migration guides, troubleshooting
    PrintSongPage.tsx             # @media print PDF export for a single song
    PrintSetlistPage.tsx          # @media print PDF export for a full setlist
    SettingsPage.tsx              # Includes Cloud Sync section
```

## ChordPro rendering

`SongRenderer` uses `chordsheetjs` → `HtmlDivFormatter` → `dangerouslySetInnerHTML`. CSS lives in `src/index.css` under `/* ── ChordPro renderer ── */`. Class names must match what chordsheetjs outputs (`.chord`, `.lyrics`, `.row`, `.column`, `.paragraph`).

```typescript
import ChordSheetJS from 'chordsheetjs'
const song = new ChordSheetJS.ChordProParser().parse(content)
const transposed = song.transpose(semitones)  // returns new Song, does not mutate
const html = new ChordSheetJS.HtmlDivFormatter().format(transposed)
```

After `dangerouslySetInnerHTML` renders the `.column` divs from chordsheetjs, a `useEffect` in `SongRenderer` runs a post-processing pass that converts each `.column` into a native `<ruby>` element so lyric text from different chord positions flows inline and wraps at real word boundaries. The chord name moves into `<rt class="chord">`. A `<wbr>` element is inserted after each chord position (except the last in a row) to provide explicit line-break opportunities between chord positions — except where the chord sits inside a word (`[A]Herrlich[D]keit`): there the `<wbr>` is omitted so the word never breaks at the chord. Never move a word's prefix into the next chord's column to keep it together — that puts the chord over the wrong syllable. A ruby never wraps internally in WebKit/Safari, so its base holds only the first word(s) of the lyric run — about as wide as the chord (`splitRubyBase`) — and the rest of the run follows the ruby as plain text; never put a whole lyric run back into the ruby, or long lines overshoot the column on iPad.

When a chord is wider than its lyric (`[Cmaj7/G]Na - [Am/G]me`), WebKit keeps the ruby as wide as the lyric and draws the chord over the next one (it ignores `ruby-overhang: none`); Chromium widens the ruby but leaves the chords touching. `spaceChords()` in `SongRenderer` measures the rendered chords and adds `margin-right` before any chord closer than 0.5em to the previous one, so the lyric spreads out instead. It re-runs on zoom, column change, resize and font load. Measure a chord's width from a hidden copy, never from the `<rt>` box or a Range over it: WebKit stretches the rt box and Chromium stretches its last text run across the whole lyric. Covered by the "adjacent chords keep apart" test in `tests/chord-rendering.spec.ts` (run it with `--project=ipad` too).

Key CSS rules that must not be removed:
- `.row { break-inside: avoid; overflow-wrap: break-word; }` — keeps chord+lyric pairs in one CSS column; `overflow-wrap` handles single words wider than the column width
- `.row.lyric-row { overflow-wrap: normal; }` + `.lyric-rest { overflow-wrap: break-word; }` — rows with chords must not use break-word: Chromium (Android) applies it inside `<ruby>` bases and splits words at the line end ("Werk|e"). The plain lyric text between chords (`span.lyric-rest`, injected by SongRenderer) keeps break-word for over-long words
- `.row <wbr> between rubies` — injected by SongRenderer JS; without these, Safari/WebKit treats adjacent ruby elements as an unbreakable run and lyric lines overflow into the next CSS column instead of wrapping
- `ruby { white-space: pre-wrap; }` — **do not remove**; removing it causes Safari/WebKit to stop rendering `<rt>` chord annotations entirely (chords disappear). The `<wbr>` elements sit outside ruby so `pre-wrap` does not suppress the break opportunities they provide.
- `.paragraph { break-inside: avoid; }` — prevents whole sections from splitting mid-paragraph in normal layout
- `.page-flip .paragraph { break-inside: auto; }` — overrides the above in performance/page-flip mode so sections taller than one column (at large font scales) flow across columns rather than overflowing

## Pedal navigation (PageFlip Cicada V7)

The pedal pairs as a Bluetooth keyboard — no Web Bluetooth API needed. Set pedal to **Mode 2** (emits Left/Right Arrow). Arrow key handling exists in both `PerformancePage` and `ViewerPage`. Keys are user-configurable in Settings.

- `ArrowRight` → next column (or next song in setlist; shows toast at boundary)
- `ArrowLeft` → previous column (or previous song; shows toast at boundary)

Column stride = `containerWidth / columns`. At the last column, navigating right advances to the next setlist song.

## iOS/iPadOS safe area handling

The viewport meta uses `viewport-fit=cover` so web content extends under the system status bar (clock, battery). Every top-level UI surface must account for `env(safe-area-inset-top)`.

**AppShell (sidebar + page content)**
- **Sidebar logo row**: `paddingTop: max(1rem, env(safe-area-inset-top))`. The sidebar is `fixed inset-y-0` on mobile (overlay starts at viewport top=0) **and** `static` on iPad landscape — both cases need the guard.
- **Mobile top bar** (`lg:hidden`): already uses `paddingTop: max(0.75rem, env(safe-area-inset-top))`.
- **Main content on iPad** (lg, mobile header hidden): a `hidden lg:block` spacer div with `height: env(safe-area-inset-top)` sits between the (hidden) mobile header and the page content, pushing content below the status bar without affecting the mobile layout.

**PerformancePage (full-screen, outside AppShell)**
- The controls overlay at the top uses `paddingTop: max(0.75rem, env(safe-area-inset-top))`.
- The bottom already uses `paddingBottom: env(safe-area-inset-bottom)`.
- The root container also has `paddingTop: env(safe-area-inset-top)` so song content never sits under the status bar — since iPadOS 26 the system blurs whatever is behind it. The absolute controls overlay still starts at top 0.

Do not add `env(safe-area-inset-top)` to the AppShell root `<div>` — it would double-count with the mobile header's own safe-area padding.

## MIDI out (Kemper Profiler)

Opening a song in Viewer or Performance mode sends its rig (`{x_kemper_rig: 17 | 6.2}`) and tempo (`{tempo}`) to the Web MIDI output chosen in Settings → MIDI (per-device settings, never synced; rig and tempo each have their own on/off switch). All songs' rigs can be checked and bulk-edited in the `/midi/rigs` table. Tempo defaults to an exact NRPN write of Kemper Rig Tempo (page 4, param 0, BPM × 64). The send path must stay stage-safe: no UI or toasts, never throws, and `getMidiAccess(true)` (which may show the permission prompt) is only called from Settings. Safari/iOS has no Web MIDI — everything no-ops there. On iPad/iPhone it works in the **Web MIDI Browser** app, whose injected polyfill is non-standard: `requestMIDIAccess()` returns a non-chainable thenable (wrap it in a real Promise), port maps aren't iterable (use `forEach`, never spread), and port ids are numbers (always `String(id)`); BLE endpoints like the WIDI are named "Bluetooth". Keep E2E test MIDI-9 passing — see `docs/midi-kemper.md` §4.1. See REQ-MIDI in `docs/requirements.md` and `docs/midi-kemper.md`.

## ChurchTools errors & diagnostics

Every ChurchTools call goes through `ctRequest()` in `src/churchtools/api.ts` (timeout, App Check without blocking). Failures throw `CtApiError` (`src/churchtools/ctErrors.ts`), whose `message` says what to do and whose `detail` says which hop failed: network, the `ctProxy` function (`{ error }` body), or ChurchTools (`{ message, messageKey }` body). Settings must keep a CT error visible until the user acts. Never close the token field before the verification result is known. ChurchTools and sync failures go to the on-device log (`logDiag`, `src/utils/diagLog.ts`, shown in Settings → Diagnostics) because iPads have no usable console. Server side, `ctProxy` logs one `jsonPayload.message="ctProxy"` line per request with status and ChurchTools' `ctMessageKey`. Never log tokens or payloads.

**Server logs**: all Cloud Functions are called through `callFunction()` (`src/firebase/callable.ts`), which adds device type and app build for the log; `reportProblem()` logs failed syncs and app verifications. Error codes only, never names or content. Queries, and how to read a device's sync log: [docs/deployment.md](docs/deployment.md#server-logs).

## Sync architecture

See `src/sync/CLAUDE.md` for implementation details (SyncContext shape, stripUndefined, team dual-write).

## Teams architecture

- `TeamMemberRole`: `'owner' | 'contributor' | 'reader'`
- **Access control is enforced by Firestore rules**, not only in the UI. They rely on fields derived by `withAccessFields()` (`src/utils/teamAccess.ts`, mirrored in `functions/src/teams.ts`): `memberIds` (who may read), `roles` (uid → role, who may write team content), `inviteEmails`. Every team-document write must go through `syncTeam()`, which applies it. Only the owner may write the team document, and even the owner can only remove members, never add them — joining always goes through the invite functions; owners/contributors write team songs/setlists; readers only read (plus `noteIndicators`).
- Team invite flow: owner adds an email or creates a link token → stored in `team.invites[]` (link tokens only as SHA-256 `tokenHash`, because every member can read the team document; the link is shown once) → `TeamInviteNotification` calls the `listMyInvites` Cloud Function; `/join/:teamId?token=` calls `previewInvite`. Accept/decline go through the `acceptInvite` / `declineInvite` functions (`src/sync/teamInvites.ts`), which verify the token or the caller's verified email server-side and update `members[]`/`invites[]`. Clients never add themselves to a team directly.
- Deleting a team: `DeleteTeamDialog` (the owner must type the team name — never reduce this to a click or `confirm()`) → `deleteTeamEverywhere()` (`src/sync/teamDeletion.ts`) → `deleteTeam` Cloud Function: locks members out, writes a `team` entry into every member's personal deletion log, deletes all subcollections, then the team document. The rules forbid deleting the team document directly. Every device purges the team's content at the start of its next sync (`applyTeamDeletions()`); personal copies and private notes stay
- `TeamDetailPage` uses `onSnapshot` to keep local Dexie in sync with Firestore in real-time (so owner sees accepted invites without manual sync)
- `LibraryPage` shows team spaces in the sidebar; `createSong` auto-creates a team book on first use

## chords.wiki import format

The user's real export file is `chords_wiki_library_export_20260329.json` (4 books, 298 songs, 88 setlists). `ChordsWikiImporter.tsx` handles this format — top-level keys are `filetype`, `version`, `library.books`, `library.setlists`.

## Firebase setup

Copy `.env.example` to `.env.local` and fill in the Firebase config values. The app runs in local-mode (guest user, no sync) when Firebase is not configured — this is intentional.

## Implementation status

Phases 1–5 are complete. See `docs/roadmap.md` for the full list of completed items. The only remaining gap is pinch-to-zoom on Viewer and Performance pages (medium priority).
