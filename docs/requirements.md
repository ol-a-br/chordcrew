# ChordCrew — Requirements Specification

*Living document. Every requirement has an ID, description, and implementation status.*
*Status: `done` · `in-progress` · `planned` · `deferred`*

---

## REQ-ARCH — Architecture Constraints

| ID | Requirement | Status |
|----|-------------|--------|
| ARCH-01 | Offline-first: all reads/writes go through Dexie.js (IndexedDB). App must work with zero network. | done |
| ARCH-02 | Sync is manual only — user presses "Sync Now". No automatic or background sync ever. | done |
| ARCH-03 | Chord notation locked to Standard (A B C D E F G). Never silently rewrite enharmonics. | done |
| ARCH-04 | Dark mode always on (`class="dark"` on `<html>`). No light mode toggle. | done |
| ARCH-05 | Stage-safe Performance mode: no sync, notifications or toasts, and no network calls of its own. Only the update check (SYNC-04) keeps running; it shows nothing there. | done |
| ARCH-06 | MIT licence — no incompatible dependencies. | done |

---

## REQ-AUTH — Authentication

| ID | Requirement | Status |
|----|-------------|--------|
| AUTH-01 | Google Sign-In via Firebase Auth. | done |
| AUTH-02 | Local-mode guest user when Firebase is not configured — full offline functionality. | done |
| AUTH-03 | LoginPage shown when not authenticated; guest user bypasses it in local mode. | done |

---

## REQ-LIB — Song Library

| ID | Requirement | Status |
|----|-------------|--------|
| LIB-01 | Songs grouped in Books (collections). | done |
| LIB-02 | Full-text search across title, artist, lyrics, and tags. | done |
| LIB-03 | Filter by book in sidebar. | done |
| LIB-04 | Favorites virtual collection. | done |
| LIB-05 | Create new song navigates to editor with ChordPro template. | done |
| LIB-06 | Song row shows key badge and favorite star. | done |
| LIB-07 | Sort: alphabetical by title (default). | done |
| LIB-08 | Filter by key in sidebar. BPM-range filter deferred. | in-progress |
| LIB-09 | Sort songs: by title, artist, last modified, date created, recently accessed. | done |
| LIB-10 | Tag browser in sidebar: list all unique tags (case-insensitive), click to filter. | done |
| LIB-11 | Tag editing: add/remove tags on a song from the editor metadata panel. | done |

---

## REQ-ED — Editor

| ID | Requirement | Status |
|----|-------------|--------|
| ED-01 | CodeMirror 6 editor with ChordPro syntax highlighting. | done |
| ED-02 | Live split-pane preview updates as you type. | done |
| ED-03 | Auto-save with 1-second debounce; extracts title/artist/key/tempo/capo from `{directive}` values. | done |
| ED-04 | Song version history — last 3 snapshots per song, throttled to one per 5 minutes. | done |
| ED-05 | Version history slide-over panel with one-tap restore. | done |
| ED-06 | Undo/redo within session (CodeMirror native). | done |
| ED-07 | Chord name validation — unknown chord names highlighted in editor. | done |
| ED-08 | Metadata bar row 1 (core): Title, Artist, Key, Tempo (+ tap-tempo), Capo, Time. | done |
| ED-09 | Metadata bar rows 2+3 (attribution + tags) collapsed by default; ChevronDown toggle; amber dot when hidden rows have content. | done |
| ED-10 | Attribution fields: CCLI number, Copyright, URL — stored as ChordPro directives `{ccli:}` `{copyright:}` `{url:}`. | done |

---

## REQ-VIEW — Song Viewer

| ID | Requirement | Status |
|----|-------------|--------|
| VIEW-01 | ChordPro rendered via chordsheetjs → HtmlDivFormatter. | done |
| VIEW-02 | Transpose ± semitones; 12-key picker dropdown with chord previews; source ChordPro never mutated. | done |
| VIEW-03 | Lyrics-only toggle hides all chord markup. | done |
| VIEW-04 | 1–5 column layout, switchable in toolbar. | done |
| VIEW-05 | Font scale A- / A+ buttons. | done |
| VIEW-06 | Favorite toggle. | done |
| VIEW-07 | Navigate to Performance mode from viewer. | done |
| VIEW-08 | Key shown with treble clef symbol 𝄞. | done |
| VIEW-09 | Tempo shown with quarter-note symbol ♩. | done |
| VIEW-10 | Pinch-to-zoom gesture for font scale (tablet). | planned |
| VIEW-11 | Capo helper: "Capo 2 → plays in A" shown in toolbar when capo > 0. | done |
| VIEW-12 | External link icon opens `{url:}` in new tab (only `http`/`https` addresses); CCLI `#` icon opens SongSelect when `{ccli:}` is set. | done |

---

## REQ-RENDER — ChordPro Rendering

| ID | Requirement | Status |
|----|-------------|--------|
| RENDER-01 | Chord names rendered in light yellow (`#fde68a`) for dark stage backgrounds. | done |
| RENDER-02 | Section labels rendered as `h3.label`; CSS counter adds `[A] [B] [C]` prefix. | done |
| RENDER-03 | Chorus sections (anonymous and named) get a left vertical bar accent. | done |
| RENDER-04 | Renderer font: Barlow Condensed — narrow sans-serif for more lyrics per line. | done |
| RENDER-05 | Multi-column layout with CSS `column-count`; sections do not split across columns. | done |
| RENDER-06 | Comment lines styled as muted italic. | done |
| RENDER-07 | Tab blocks displayed in monospace with horizontal scroll. | done |
| RENDER-08 | Lyrics-only mode hides chord row height and collapses `.column` to inline. | done |
| RENDER-09 | `{start_of_part:}` / `{sop:}` directives preprocessed → standard labeled sections before chordsheetjs parse. | done |
| RENDER-10 | Song title and subtitle hidden in renderer (shown in Viewer toolbar only). | done |
| RENDER-11 | Chord quality/modifier rendered smaller and raised (e.g. Dsus4 → D+sup sus4; D(4) → D+sup 4). | done |
| RENDER-12 | Vertical separator lines between columns (column-rule CSS). | done |
| RENDER-13 | Section badge rendered as graphical bordered box; repeated sections show superscript count (B²). | done |
| RENDER-14 | Spaces between adjacent chords in chord-only lines preserved in rendered output. | done |
| RENDER-15 | Non-chord text in chord position (e.g. "(To Bridge)", "(last Time)") rendered as italic, muted prose — not yellow chord style. | done |
| RENDER-16 | A chord placed inside a word (e.g. `Kni[Am]en`, `[A]Herrlich[D]keit`) sits over its own syllable, and the word is never split across lines at the chord: no line-break opportunity (`<wbr>`) is inserted between the two halves. Covered by `tests/chord-rendering.spec.ts` ("chord inside a word") and TUX-9. | done |

---

## REQ-PERF — Performance / Stage Mode

| ID | Requirement | Status |
|----|-------------|--------|
| PERF-01 | Full-screen fixed overlay — no sidebar, no editing chrome. | done |
| PERF-02 | Screen Wake Lock API — screen never dims during a set. | done |
| PERF-03 | ArrowRight / ArrowLeft pedal navigation (PageFlip Cicada V7, Mode 2). | done |
| PERF-04 | Tap left/right half of screen to navigate columns. | done |
| PERF-05 | Controls overlay auto-hides after 3 s; reappears on pointer/touch. | done |
| PERF-06 | Key (𝄞) and tempo (♩) shown in controls overlay. | done |
| PERF-07 | Column-by-column navigation: last column → advance to next song in setlist. | done |
| PERF-08 | Long-press ArrowRight = skip to next song; long-press ArrowLeft = back to start of song. | done |
| PERF-09 | Song counter "Song 3 of 8" shown in controls overlay during setlist performance. | done |
| PERF-10 | Quick-jump slide-out tray for non-sequential song navigation. | done |
| PERF-11 | Pinch-to-zoom in performance mode. | planned |
| PERF-12 | Multi-column mode: horizontal column-by-column page flip, scrollbar hidden. | done |
| PERF-13 | Edit (pencil) button in the performance mode controls overlay — navigates to `/editor/{id}` without leaving the setlist context in history. | done |
| PERF-14 | Keyboard / Bluetooth-pedal navigation (ArrowLeft / ArrowRight) advances columns silently — does not reveal or reset the auto-hide timer for the controls overlay. | done |
| PERF-15 | Adjacent songs in a setlist are pre-rendered into the module-level cache within 100 ms of the current song displaying, using `setTimeout(0)` for immediate scheduling. | done |

---

## REQ-SET — Setlists

| ID | Requirement | Status |
|----|-------------|--------|
| SET-01 | Create named setlist; navigates to detail page. | done |
| SET-02 | List all setlists ordered by last updated. | done |
| SET-03 | Item count shown per setlist row. | done |
| SET-04 | SetlistDetailPage — view ordered song list; click → viewer with setlist nav context. | done |
| SET-05 | Add songs to setlist from library search (inline song picker). | done |
| SET-06 | Drag-and-drop reorder of setlist items. | done |
| SET-07 | Named dividers within a setlist (e.g. "Pre-Service", "Main Set"). | done |
| SET-08 | Per-slot transpose offset (does not alter master song). | done |
| SET-09 | Per-slot column count override. | done |
| SET-10 | Per-slot notes field. | done |
| SET-11 | Optional planned date/time on setlist. | done |
| SET-12 | Duplicate a setlist for recurring services. | done |
| SET-13 | Present mode for setlist (full-screen, song counter, wake lock). | done |
| SET-14 | Export menu on setlist: download CSV, or copy as rich text (HTML + plain-text fallback: numbered songs with artist, slot key, tempo, dividers, notes) for pasting into a chat message, e.g. ChurchTools group chat. | done |

---

## REQ-IMP — Import / Export

| ID | Requirement | Status |
|----|-------------|--------|
| IMP-01 | Drag-and-drop or file-picker upload of chords.wiki library-backup v1 JSON. | done |
| IMP-02 | Import all Books, Songs, and Setlists from real export. | done |
| IMP-03 | Flag songs with filename-style titles for user cleanup. | done |
| IMP-04 | Import summary: book / song / setlist counts + skipped/updated count. | done |
| IMP-05 | Import `.cho` / `.chopro` / `.chordpro` single-file ChordPro import. | done |
| IMP-06 | Duplicate conflict resolution: scan before importing; user chooses "Skip existing" or "Overwrite existing" for the full batch. | done |
| IMP-07 | OpenSong XML import: positional chord→lyric alignment, section detection (V/C/B/P/T), `{ccli:}` + `{copyright:}` tags, inline key/tempo/time fallback from lyrics. | done |
| IMP-08 | Export full library to chords.wiki-compatible JSON (all books, songs, setlists, metadata). | done |
| IMP-09 | OpenSong inline metadata: parse `Key - C \| Tempo - 77 \| Time - 4/4` and German `Tonart - E \| Taktart - 4/4` from lyrics when XML tags are absent. | done |

---

## REQ-SYNC — Sync & Cloud

| ID | Requirement | Status |
|----|-------------|--------|
| SYNC-01 | Firestore manual sync — user-triggered "Sync Now" only. | done |
| SYNC-02 | Last-write-wins conflict strategy. | done |
| SYNC-03 | Sync status badge: 🟢 Synced · 🟡 Pending / stale / updates available · 🔴 Error · ⬜ Offline. | done |
| SYNC-04 | Cloud update polling every 5 minutes: lightweight 3-collection Firestore check; sets "Updates available" status. | done |
| SYNC-05 | Online/offline detection via `navigator.onLine` + window events; badge shows grey "Offline" when disconnected. | done |
| SYNC-06 | Edit presence: "⚠ Lisa is currently editing" non-blocking banner. | deferred |
| SYNC-07 | Stage safety: no sync can be started from Performance mode, and the update check (SYNC-04) downloads nothing into the library. | done |
| SYNC-08 | Downloads are compared and saved in bulk; only changed records are written. A sync without changes writes nothing on the device. | done |
| SYNC-09 | Changes made while a sync is running are kept and uploaded with the next sync. When a setlist was last opened stays as it is on the device. | done |
| SYNC-10 | Settings → Diagnostics shows every sync with its failures and how long each step took; a sync running longer than a minute logs where it is. The log can be copied for bug reports. | done |
| SYNC-11 | App Check tokens are renewed before they expire, also during a long sync. If the server can't verify the app, the error message names the usual causes and local changes are kept. | done |
| SYNC-12 | Failed syncs and app verifications are reported to the server log (account id, device type, app version, error codes; 30 days), never names or content. Settings → Diagnostics tells the user. | done |

---

## REQ-PWA — PWA & Offline

| ID | Requirement | Status |
|----|-------------|--------|
| PWA-01 | Workbox service worker — all assets cached for instant offline load. | done |
| PWA-02 | Web App Manifest with name, theme-color, display:standalone. | done |
| PWA-03 | PWA icons: `icon-192.png` and `icon-512.png`. | done |
| PWA-04 | Installable on iOS Safari and Android Chrome. | done |

---

## REQ-I18N — Internationalisation

| ID | Requirement | Status |
|----|-------------|--------|
| I18N-01 | English UI — base language. | done |
| I18N-02 | German UI (Deutsch) — full translation. | done |
| I18N-03 | Language switcher in Settings. | done |
| I18N-04 | Song content is language-agnostic (ChordPro format). | done |
| I18N-05 | Static localization only: every UI text comes from `src/i18n/<lang>.json` (no hardcoded UI strings, enforced by `src/i18n/i18n.test.ts`); nothing is translated at runtime. Browser machine translation is disabled (`translate="no"` + `notranslate` meta) — it rewrote chords ("Am" → "Bin") and crashed React. Adding a language = new JSON file + one entry in `LANGUAGES` (`src/i18n/index.ts`). | done |

---

## REQ-SETTINGS — Settings

| ID | Requirement | Status |
|----|-------------|--------|
| SETTINGS-01 | Language EN / DE switch. | done |
| SETTINGS-02 | Default column count (1–5). | done |
| SETTINGS-03 | Pedal key reassignment (Next / Prev) via key capture. | done |
| SETTINGS-04 | Clear local database (with confirmation). | done |
| SETTINGS-05 | Font scale preference persisted per device. | done |
| SETTINGS-06 | Default column count extended to 1–5. | done |
| SETTINGS-07 | Continuous scroll mode toggle: when off (default), multi-column uses horizontal page-flip navigation. | done |

---

## REQ-MIDI — MIDI Out (Kemper Profiler)

Opening a song sends its guitar rig and tempo to a Kemper Profiler over Web MIDI (e.g. CME WIDI Master Bluetooth adapter on the Kemper's MIDI In). Code: `src/midi/`. Implementation, byte-level protocol, hardware test checklist and sources: [`midi-kemper.md`](midi-kemper.md).

| ID | Requirement | Status |
|----|-------------|--------|
| MIDI-01 | Rig per song via the custom directive `{x_kemper_rig: …}` in the song content: a program number `1–128` (Program Change) or `Performance.Slot` such as `6.2` (Bank Select LSB + Program Change, 5 slots per performance, banks of 128). | done |
| MIDI-02 | Tempo comes from the existing `{tempo}` directive (`transcription.tempo`); no separate BPM field. | done |
| MIDI-03 | Tempo method per device: **Exact** (default) = NRPN write of Rig Tempo, address page 4 / parameter 0, raw value BPM × 64; **Tap** = 4 × CC 30 (value 0) one beat apart. No MIDI clock (continuous, jitters over Bluetooth). | done |
| MIDI-04 | Rig is sent first; the tempo follows 300 ms later so a tempo stored in the rig can't override it. Messages carry Web MIDI timestamps, and each song's messages queue behind the previous song's so tap sequences never interleave. | done |
| MIDI-05 | Sent on song change in Viewer and Performance mode. Re-opening the same song (e.g. Viewer → Present) does not resend; the current song is sent again when the selected output (re)connects. | done |
| MIDI-06 | Settings → MIDI: on/off, output device (remembered by id and name), channel 1–16, *Send rig change* and *Send tempo* switches (each on by default; rig off = the Kemper keeps its current rig for every song), tempo method, test sender. Stored in the local settings row — per device, never synced. | done |
| MIDI-07 | Stage-safe: no UI, toasts or network from the send path; errors are swallowed; the MIDI permission prompt can only appear from Settings. | done |
| MIDI-08 | Browsers without Web MIDI (Safari on iPad/iPhone) no-op silently; Settings explains the limitation and points iPad/iPhone users to the *Web MIDI Browser* app. | done |
| MIDI-09 | Editor metadata bar shows a Rig field (writes `{x_kemper_rig}`, shows "PC 17" / "Perf 6 · Slot 2" / "invalid") in the first row while MIDI is enabled, otherwise in the expandable row (so rigs can be set on devices without Web MIDI). | done |
| MIDI-10 | iPad/iPhone via the *Web MIDI Browser* app: works with its non-standard polyfill (fake Promise, non-iterable port maps, numeric port ids); its lone "Bluetooth" output (e.g. WIDI Master) is auto-selected. Settings shows the underlying reason when MIDI access fails. See `midi-kemper.md` §4.1. | done |
| MIDI-11 | *Kemper rigs* table (`/midi/rigs`, linked from Settings → MIDI): rig and tempo of every song, editable inline; filter by book, search, status (rig set / no rig / invalid); sort by title or rig. Bulk **Replace rig** for reorganised performances: one rig (`6.2 → 8.3`), a whole performance keeping each slot (`6.* → 8.*`), or remove (empty To); applies to the filtered songs, previews each change, needs a confirm click. ChurchTools songs, read-only books and team-reader songs are shown locked. Each change saves a song version and marks the song for sync. | done |

---

## REQ-TEAMS — Teams & Collaboration

| ID | Requirement | Status |
|----|-------------|--------|
| TEAMS-01 | Support for multiple teams; a user can be a member of more than one team. | done |
| TEAMS-02 | Each team has a shared song library and setlist space visible to all members. | done |
| TEAMS-03 | Team roles: Owner (full admin), Contributor (create/edit), Reader (view only). | done |
| TEAMS-04 | Owners can invite by single-use link or by Google email, remove members, change roles. An email invite is accepted via notification, a link via its join page; nobody becomes a member without accepting. | done |
| TEAMS-05 | Songs and setlists scoped to personal space or a named team space. | done |
| TEAMS-06 | Copy a song to another book or team space (original remains). | done |
| TEAMS-07 | Move a song to another book or team space (removes from source). | done |
| TEAMS-08 | Reader role: view and transpose; no edit or delete. | done |
| TEAMS-09 | Contributor role: add, edit, delete songs and setlists within team space. | done |
| TEAMS-10 | Owner role: all Contributor rights plus membership and role management. | done |
| TEAMS-11 | The owner can delete a team entirely: songs, books, setlists, invites and access are removed in the cloud at once, on the owner's device at once, and on all other members' devices at their next sync. Songs copied to personal books and private notes stay. Requires typing the team name; a click or Enter is not enough. | done |
| TEAMS-12 | Team isolation: what a team's members write can only create or change content of that team on other members' devices, never personal content or another team's. | done |

---

## REQ-PDF — PDF Export

| ID | Requirement | Status |
|----|-------------|--------|
| PDF-01 | Browser `@media print` CSS — black on white, no external dependencies. | done |
| PDF-02 | Portrait: 2 columns default. | done |
| PDF-03 | Landscape: 4 columns default. | done |
| PDF-04 | Always black on white — independent of screen dark theme. | done |
| PDF-05 | Single song export via PrintSongPage. | done |
| PDF-06 | Full setlist export via PrintSetlistPage. | done |
| PDF-07 | System share sheet (AirDrop, email). | deferred |

---

## REQ-TOOLS — Library Tools

| ID | Requirement | Status |
|----|-------------|--------|
| TOOLS-01 | Parse error display: show line number and message in the live preview panel and Viewer; "Fix →" button jumps to the offending line in the editor. | done |
| TOOLS-02 | Create new songbook: inline "+" form in the Library sidebar Books section; confirmed with Enter, dismissed with Escape. | done |
| TOOLS-03 | Curation page — Duplicates tab: Jaccard word-similarity detection (≥ 75% threshold); groups displayed with Edit links. | done |
| TOOLS-04 | Curation page — Parse Errors tab: scan all songs for brace/bracket mismatches; filterable by title; Fix → navigates to editor. | done |
| TOOLS-05 | Curation page — Export CSV: download all song metadata (title, artist, key, tempo, capo, tags, CCLI, copyright, book, updated) as CSV. | done |
| TOOLS-06 | Help page with Getting Started, ChordPro format reference, chords.wiki migration guide, OpenSong migration guide, Performance/pedal guide, Teams guide, Sync & backup guide, Curation guide, Troubleshooting. | done |

---

## REQ-NOTES — Personal Song Notes

Team members can take private notes on any song. Notes are visible only to the author, synced to the cloud, and displayed automatically during setlist performance so the member can recall context as each song begins.

| ID | Requirement | Status |
|----|-------------|--------|
| NOTES-01 | Personal notes stored per user (userId + songId); other users cannot read them. | done |
| NOTES-02 | Notes panel can be shown/hidden in Viewer and Performance mode via a toggle button. | done |
| NOTES-03 | In Performance mode (setlist), notes auto-display on song transition for a configurable duration (default 2 s), positioned on the right so the left part of the song remains visible. | done |
| NOTES-04 | Navigating to next/previous song (pedal, tap, or arrow key) hides notes immediately. | done |
| NOTES-05 | Notes synced to personal Firestore path `/users/{uid}/notes/{id}` and included in manual sync. | done |
| NOTES-06 | In the Editor, a subtle indicator badge shows when any team member has notes for the song (without revealing content) — helps worship leaders avoid accidental data loss. | done |
| NOTES-07 | Note indicator stored at `/teams/{teamId}/noteIndicators/{songId}` in Firestore; updated on save/delete. | done |
| NOTES-08 | Note duration configurable in Settings (Performance section) — slider 1–10 s, default 2 s. | done |
| NOTES-09 | "Always show notes" setting (Performance section, default off): the note opens automatically for every song that has one, in Viewer and Performance mode, and stays open (no auto-hide; the duration slider is hidden). The toggle button still closes it for the current song. | done |
| NOTES-10 | In Performance mode an open note never takes keyboard focus, so pedal/arrow keys keep turning pages. Editing starts only when the user taps into the note; Escape (or tapping the song) leaves it. | done |
| NOTES-11 | With "Always show notes", Performance mode gives the note its own fixed column on the right: the song area narrows and reflows, so the note never hides the last column. Brief auto-shown notes (setting off) still float over the song. | done |
| NOTES-12 | "Notes area size" setting (Small / Medium / Large, default Medium = previous size): panel width in Performance mode (12 / 18 / 24 rem, max 45 % of the screen), text-area height in the Viewer. | done |

---

## REQ-CT — ChurchTools Integration

ChordCrew can push songs and setlists to a ChurchTools instance. The ChurchTools URL is user-configurable. Authentication uses ChurchTools username/password to obtain a session token stored locally. All write operations require explicit user confirmation before executing.

### REQ-CT-SETTINGS — Configuration

| ID | Requirement | Status |
|----|-------------|--------|
| CT-S01 | ChurchTools base URL configurable in Settings (e.g. `https://mychurch.church.tools`). | planned |
| CT-S02 | Connect / disconnect: user enters ChurchTools username + password; app exchanges for a session token via `POST /api/login`; token stored in settings. | planned |
| CT-S03 | Connection status shown in Settings: connected (person name + church) / disconnected / error. | planned |
| CT-S04 | Default song category (ChurchTools `categoryId`) selectable from a dropdown populated via `GET /api/event/masterdata`. | planned |

### REQ-CT-SONGS — Song Upload

| ID | Requirement | Status |
|----|-------------|--------|
| CT-SO01 | Single-song upload from Song Viewer toolbar: button "Upload to ChurchTools". | planned |
| CT-SO02 | Batch upload from Library → Organize: select multiple songs and "Upload to ChurchTools". | planned |
| CT-SO03 | Before any write, show a confirmation dialog listing songs to create vs. songs already existing in ChurchTools (matched by name, case-insensitive). | planned |
| CT-SO04 | New songs created via `POST /api/songs` (fields: `name`, `author`, `categoryId`, `ccli`, `copyright`). | planned |
| CT-SO05 | After song creation, a default arrangement is created via `POST /api/songs/{id}/arrangements` with `key`, `tempo`, `beat` (time signature), `duration` from the ChordCrew song metadata. | planned |
| CT-SO06 | Songs already present in ChurchTools are skipped (not overwritten); shown as "Already exists" in the result summary. | planned |
| CT-SO07 | Upload result summary shown after batch: N created, M skipped (already existed), K failed. | planned |

### REQ-CT-EVENTS — Setlist → Event Upload

| ID | Requirement | Status |
|----|-------------|--------|
| CT-E01 | "Upload to ChurchTools event" action on a setlist; available from `SetlistDetailPage`. | planned |
| CT-E02 | App fetches events on the setlist's planned date (`GET /api/events?from=DATE&to=NEXT_DAY`); user picks the matching event from a list. | planned |
| CT-E03 | Confirmation dialog shows: event name, list of songs to add (new vs already on agenda). | planned |
| CT-E04 | For each setlist song: ensure song exists in ChurchTools (create if missing); then add to the event's agenda via `POST /api/events/{eventId}/agenda/items`. | planned |
| CT-E05 | Songs already on the event's agenda are skipped. | planned |
| CT-E06 | Divider items in the setlist are not uploaded (ChurchTools agenda items are song-only). | planned |

---

## REQ-LINKED — Linked Song Copies

When a personal song is copied into a team book the two instances immediately begin to diverge independently. This feature tracks the relationship, detects drift, and lets the user reconcile them manually.

### Resolved design decisions

| # | Decision | Resolution |
|---|----------|------------|
| D1 | **Sync direction** | **Automatic: newer `updatedAt` wins.** The sync dialog reports which copy is newer and which will be overwritten ("Book A · updated 3 days ago → overwrites → Book B · updated 2 weeks ago"). User confirms or cancels. Before overwriting, `upsertSongVersions` is called on the target so the displaced content lands in its 3-snapshot version history and can be restored from the Editor. |
| D2 | **Sync scope** | **Full sync** — all song fields (content, key, tempo, capo, title, artist, tags) are written on sync. |
| D3 | **Key differences as divergence** | **Skip key for detection only.** `transcription.key` differences do not trigger the divergence badge. The divergence check compares `transcription.content` (normalised whitespace) plus title/artist/tags/tempo/capo. Key is still written on a confirmed sync (full sync, D2). |
| D4 | **N-way copies** | **Many links allowed.** `linkedSongIds: string[]` on each song. Sync is always pairwise; when multiple copies exist the dialog asks the user to pick which pair to reconcile first. |
| D5 | **Indicator placement** | **Library, Editor, and Viewer** (not Performance/presentation mode). |
| D6 | **Unlinking** | **No unlink action.** If the user wants independent copies they can duplicate the song instead. Removes LINKED-CUR04 from scope. |
| D7 | **Retroactive linking** | **Both options**: (a) Jaccard-based suggestions (reuse existing duplicate detection) with user confirmation, and (b) free-text search-and-select for songs that fall below the similarity threshold. |

### REQ-LINKED-DATA — Data model

| ID | Requirement | Status |
|----|-------------|--------|
| LINKED-D01 | `Song` gains an optional `linkedSongIds?: string[]` field — the IDs of all other copies of this song across books. | planned |
| LINKED-D02 | Dexie schema bumped to version 5; `songs` table adds `*linkedSongIds` multi-entry index so copies can be found by querying any linked ID. | planned |
| LINKED-D03 | A link is always bidirectional: when song A lists song B in its `linkedSongIds`, song B must also list song A. Write helpers in `db/index.ts` enforce this atomically (`linkSongs(idA, idB)` / `unlinkSongs(idA, idB)`). | planned |
| LINKED-D04 | `linkedSongIds` is included in the Firestore sync payload so links survive across devices and team members. | planned |

### REQ-LINKED-COPY — Copy-to-team creates a link

| ID | Requirement | Status |
|----|-------------|--------|
| LINKED-C01 | The "Copy to team & add to setlist" action in `SetlistDetailPage` sets `linkedSongIds` on both the original personal song and the new team copy at creation time. | planned |
| LINKED-C02 | Any future copy path (e.g. bulk copy via Library Organize) must also establish the link at creation time. | planned |

### REQ-LINKED-DETECT — Divergence detection

| ID | Requirement | Status |
|----|-------------|--------|
| LINKED-DET01 | Two linked songs are considered **diverged** when any of the following differ (after normalising whitespace): `transcription.content`, `title`, `artist`, `tags`, `transcription.tempo`, `transcription.capo`. `transcription.key` is **excluded** from divergence detection (key differences are intentional). | planned |
| LINKED-DET02 | Divergence is computed client-side on the fly from Dexie data; no background job or server round-trip. | planned |
| LINKED-DET03 | A song with no linked counterpart in local Dexie (the linked ID is missing — deleted or not yet synced) is shown with a "link broken" indicator rather than a divergence badge. | planned |

### REQ-LINKED-IND — Unobtrusive indicator

| ID | Requirement | Status |
|----|-------------|--------|
| LINKED-IND01 | A small icon badge appears on the song row in **Library** when any linked copy has diverged. Badge is amber-coloured (`GitCompare` or similar icon); tooltip names the diverged copy's book. | planned |
| LINKED-IND02 | The same badge appears in the **Editor** toolbar. Clicking it opens the sync dialog directly. | planned |
| LINKED-IND03 | The same badge appears in the **Viewer** toolbar. Clicking it opens the sync dialog. Badge is absent in Performance/presentation mode. | planned |
| LINKED-IND04 | The badge is suppressed if the user has no linked copies or all linked copies are identical. | planned |
| LINKED-IND05 | A "link broken" variant (grey, chain-broken icon) appears when a linked ID no longer resolves to a song in local Dexie. | planned |

### REQ-LINKED-SYNC — Manual sync dialog

| ID | Requirement | Status |
|----|-------------|--------|
| LINKED-S01 | Clicking the divergence badge opens a modal "Sync Copies" dialog. | planned |
| LINKED-S02 | When there are multiple linked copies, the user first picks which pair to reconcile (dropdown or list); then continues to the diff view for that pair. | planned |
| LINKED-S03 | The dialog shows a stacked diff: fields that differ are highlighted (amber); identical fields are collapsed. Each side shows the book name and last-modified date. | planned |
| LINKED-S04 | Direction is determined automatically: the copy with the higher `updatedAt` is labelled "newer" and will overwrite the other. The dialog states this clearly: *"[Book A] · updated 3 days ago → will overwrite → [Book B] · updated 2 weeks ago."* | planned |
| LINKED-S05 | Before writing, `upsertSongVersions` is called on the song being overwritten so its current content is snapshotted into version history (max 3 rolling). This allows the user to restore the overwritten version from the Editor. | planned |
| LINKED-S06 | On confirm, the target song is fully overwritten (all fields per D2), `updatedAt` is refreshed, and `markPending` is called so the change syncs to Firestore on the next manual sync. | planned |
| LINKED-S07 | After sync both copies are identical; the divergence badge disappears immediately (reactive via `useLiveQuery`). | planned |

### REQ-LINKED-CUR — Curation: Linked Copies tab

| ID | Requirement | Status |
|----|-------------|--------|
| LINKED-CUR01 | A new "Linked Copies" tab is added to `CurationPage` alongside Duplicates / Parse Errors / Export. | planned |
| LINKED-CUR02 | The tab lists all linked song pairs/groups, grouped by link cluster. Each entry shows: song titles, book names, last-modified dates, and a divergence status badge (in-sync / diverged / link broken). | planned |
| LINKED-CUR03 | A "Sync" button on each diverged group opens the same sync dialog as LINKED-S01. | planned |
| LINKED-CUR04 | *(removed — no unlink action, D6)* | — |
| LINKED-CUR05 | A "Connect songs" action allows the user to retroactively link two songs. **Option A**: Jaccard-based suggestions (songs in different books with title similarity ≥ 0.75) are listed with a "Link" button per candidate pair. **Option B**: free-text search-and-select for songs below the threshold. Both options create the bidirectional link. | planned |
| LINKED-CUR06 | Songs surfaced by the existing Jaccard duplicate finder that live in **different books** are flagged as "possible linked copy?" with a one-click "Link" button. Same-book duplicates retain the existing "delete" flow. | planned |

---

*Last updated: 2026-05-25 — REQ-LINKED decisions D1–D7 resolved*
