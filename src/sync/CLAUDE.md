## Sync architecture

`SyncContext` exposes `{ status, pendingCount, lastSync, error, syncNow }`.

- `status`: `'unconfigured' | 'clean' | 'pending' | 'syncing' | 'error'`
- Every Dexie write calls `markPending(entityType, id)` which inserts/updates a `SyncState` row
- `syncNow()`: `applyTeamDeletions()` (teams deleted by their owner) → `repairOrphaned()` (once per device) → `queueUnsyncedSetlists()` → `uploadPending()` → `downloadPersonal()` → `downloadTeams()`
- **A failure never hides the rest**: a failed entity upload or team download is collected (entity stays pending), the remaining steps still run, and `syncNow` throws one combined message at the end. Every failure also goes to the diagnostics log (`logDiag('sync', …)`, Settings → Diagnostics). Never swallow a sync error with a bare `console.warn`. Teams the user has left are the one expected failure (logged as info).
- **Every local write must call `markPending`**. `queueUnsyncedSetlists()` is the safety net for setlists that never entered the queue (the old Duplicate button). Downloaded setlists (personal and team) get a clean SyncState so the net can tell them apart
- Mark states clean with `markClean()`, never with a plain `put`: an edit made while the upload ran bumps `localVersion` and must stay pending
- When the cloud copy of a pending setlist is newer, the upload takes the cloud copy **with its slots** (`pullSetlistItems`). The download pass would skip them because both copies then have the same `updatedAt`
- Moving a setlist (personal ↔ team, team ↔ team): after uploading to the new place, `removeStaleSetlistCopies()` deletes the old copy. In a team space it also writes a deletion-log entry dated just before the move, so the old team's members drop it while the moved copy survives
- **Team isolation**: all content shares the same local tables, but team records are written by other people and ids are not secret. A record (or deletion-log entry) from team T may only create content or change what already belongs to T on this device; anything else is ignored and logged. A record that changed space is accepted only when it is gone from its old place (`hasLeft()`), never because the incoming record says so. "Permission denied" alone doesn't prove that either: the server also answers that when it refuses the device (App Check), so `hasLeft()` first checks that a read of the user's own space works. Read team collections through `teamRecords()`, pin `sharedTeamId`/`id` on write, and keep `tests/firebase/teamIsolation.test.ts` passing
- App Check: call `ensureAppCheck()` (`src/firebase/appCheckToken.ts`) before a batch of Firebase requests; it renews tokens before they expire. Failed syncs are reported to the server log with error codes only (`reportProblem`, `src/firebase/callable.ts`) — never names or messages
- Deleted teams: `teamDeletion.ts` removes the team's books, songs, setlists and the user's personal cloud copies of them, scoped by `sharedTeamId` on this device — the log entry names only the team. Covered by `tests/firebase/teamDeletion.test.ts`
- Covered by `tests/firebase/setlistSync.test.ts` (`npm run test:firebase`): two devices or team members, each with its own fake IndexedDB, syncing through the emulator
- `stripUndefined()` in `firestoreSync.ts` strips `undefined` fields before Firestore writes (Firestore rejects them)
- Team songs are uploaded to both `/users/{uid}/songs/{id}` and `/teams/{teamId}/songs/{id}` when the song's book has `sharedTeamId`
- Team books live in `/teams/{teamId}/books`; `downloadTeam` downloads them so every member can place team songs (otherwise they show as "(unassigned)"). Editors backfill team books missing there; a team song whose book is still missing gets a local-only placeholder book (`updatedAt: 0`, never pending)
- Deletions (songs, books and setlists) write tombstones (`markDeleted`) plus a `deletions` log entry so other devices/members remove them too

Reminder: sync is manual-only (see root `CLAUDE.md` Key Constraints) — never add automatic or background sync here.
