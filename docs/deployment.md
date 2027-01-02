# ChordCrew — Deployment & CI/CD Guide

## Current setup (solo developer)

### Deploy locally

```bash
npm run deploy   # build + firebase deploy → chordcrew.app
```

Requires `firebase-tools` installed and an active `firebase login` session. Uses your personal Firebase account — no secrets or CI involved.

`npm run deploy` ships **hosting, Cloud Functions and Firestore** (`firestore.rules` + `firestore.indexes.json`, incl. the TTL policy on `shares.expiresAt`). The files in the repo are the single source of truth for what protects production data — never edit rules in the Firebase console; change `firestore.rules`, run `npm run test:firebase`, then deploy.

### GitHub Actions

**CI (`.github/workflows/ci.yml`)** runs on every pull request and on pushes to `develop`/`main` — no secrets, read-only token, GitHub-owned actions only. Three parallel jobs:

| Job | What it checks |
|---|---|
| Build, unit tests, audit | `npm run build`, functions build, `npm run test:unit`, `npm audit --omit=dev --audit-level=high` (root + functions) |
| Firestore rules & Cloud Functions | `npm run test:firebase` on the emulators (Java + firebase-tools installed in the job) |
| E2E | Playwright, `chromium` project (the WebKit/iPad and Android suites stay local) |

**Deploy (`.github/workflows/deploy.yml`)** exists but is **disabled** (trigger: `workflow_dispatch` only). It will not run on any push or merge until re-enabled. This is intentional while working solo.

### GitHub repository settings (one-time, in the web UI)

These can't be set from the repo files — do them once under **Settings**:

1. **Branch protection** — `main` has a ruleset (*Rules → Rulesets → main*): pull request with one review, no force pushes, no deletion, no open CodeQL errors. Not set up: required status checks, and any rule for `develop`. Recommended for both branches once collaborators join:
   - ✅ Require a pull request before merging
   - ✅ Require status checks to pass → select **Build, unit tests, audit**, **Firestore rules & Cloud Functions (emulators)** and **E2E (Playwright, chromium)** (they appear in the list after CI has run once)
   - ✅ Block force pushes; ✅ Do not allow deletions
   - Approvals: 1. Working solo you can't approve your own PR, so merge with the ruleset bypass
2. ✅ **Code scanning** — *Settings → Code security → Code scanning → CodeQL analysis → Set up → Default* (JavaScript/TypeScript + GitHub Actions).
3. ✅ **Secret scanning** — *Settings → Code security*: **Secret scanning** and **Push protection** (blocks pushes that contain API keys or service-account JSON).
4. ✅ **Private vulnerability reporting** — *Settings → Code security*, so the link in `SECURITY.md` works.
5. ✅ **Dependabot** — *Settings → Code security*: **Dependabot alerts** and **Dependabot security updates** on. Version updates for `/`, `/functions` and GitHub Actions are configured in `.github/dependabot.yml`.

### Branch strategy

| Branch | Purpose |
|--------|---------|
| `develop` | Active development — all day-to-day commits go here |
| `main` | Production-stable — only updated via PR at major milestones |

`main` is the branch Firebase Hosting deploys from (when CI is re-enabled). `develop` is the default GitHub branch.

**Merging `develop` into `main`: always "Create a merge commit", never squash or rebase.** A squash (PR #38) cut the link between the two histories, and the next PR showed conflicts in files nobody had changed on `main`.

---

## Re-enabling CI/CD (when adding collaborators)

Complete all of the following steps **before** re-enabling automatic deploys.

### Step 1 — Set the `FIREBASE_SERVICE_ACCOUNT` secret

1. Firebase Console → Project settings (gear icon) → **Service accounts**
2. Click **Generate new private key** → download the JSON file
3. GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**
   - Name: `FIREBASE_SERVICE_ACCOUNT`
   - Value: paste the full JSON content

### Step 2 — Scope the service account to minimum permissions

The generated service account defaults to Editor. Downgrade it:

1. GCP Console → **IAM & Admin → IAM**
2. Find the service account (email ends in `@…gserviceaccount.com`)
3. Edit → change role to **Firebase Hosting Admin** only (`roles/firebasehosting.admin`)

This limits blast radius if the key is ever leaked — an attacker could only overwrite hosted files, not touch Firestore, Auth, or other Firebase services.

### Step 3 — Restore the push trigger in deploy.yml

```yaml
on:
  push:
    branches: [main]   # restore this line; remove workflow_dispatch line
```

### Step 4 — Protect the `main` branch

GitHub repo → **Settings → Branches → Add branch protection rule** for `main`:

- ✅ Require a pull request before merging
- ✅ Require at least 1 approval
- ✅ Do not allow bypassing the above settings (applies to admins too)
- ✅ Require status checks to pass (the three CI checks — see [GitHub repository settings](#github-repository-settings-one-time-in-the-web-ui))

This ensures every deploy is preceded by a deliberate code review — no direct pushes to `main`.

### Step 5 (optional) — Add a GitHub Environment gate

For an explicit human approval step between merge and deploy:

1. GitHub repo → **Settings → Environments → New environment** → name: `production`
2. Add yourself (and any future collaborators) as **Required reviewers**
3. In `deploy.yml`, add to the deploy job:

```yaml
jobs:
  deploy:
    environment: production   # triggers approval gate before deploy runs
```

Useful once there are multiple contributors who can merge PRs.

---

## Security headers & Content-Security-Policy

`firebase.json` → `hosting.headers` sets, for every response:

| Header | Purpose |
|---|---|
| `X-Content-Type-Options: nosniff` | Browsers must not guess content types |
| `Referrer-Policy: strict-origin-when-cross-origin` | No full URLs (song/setlist IDs) leak to other sites |
| `Strict-Transport-Security` | HTTPS only for a year |
| `Permissions-Policy` | Camera, microphone, location, payment, USB off (screen wake lock stays allowed) |

and for all app pages (everything except Firebase's reserved `/__/*` paths, which serve the sign-in helper pages):

| Header | Purpose |
|---|---|
| `Content-Security-Policy` | Only the app's own code runs; external sources are limited to what the app uses (see below). Blocks injected scripts even if some other bug lets markup through |
| `X-Frame-Options: DENY` (+ `frame-ancestors 'none'`) | ChordCrew can't be embedded in another site (clickjacking) |

**Allowed external origins** — each one exists for a reason:

| Directive | Origin | Why |
|---|---|---|
| `script-src` | `apis.google.com` | Firebase Auth helper for Google sign-in |
| `script-src`, `frame-src`, `connect-src` | `www.google.com/recaptcha/`, `www.gstatic.com/recaptcha/`, `recaptcha.google.com/recaptcha/` | App Check (reCAPTCHA Enterprise) |
| `style-src`, `font-src` | `fonts.googleapis.com`, `fonts.gstatic.com` | Outfit / JetBrains Mono web fonts |
| `img-src` | `*.googleusercontent.com` | Google profile pictures |
| `connect-src` | `*.googleapis.com` | Firestore, Auth, App Check, Installations |
| `connect-src` | `*.cloudfunctions.net` | Callable functions (team invites, deleting a team, problem reports) |
| `frame-src` | `*.firebaseapp.com` | Sign-in helper iframe when the auth domain differs from the page |

`style-src` allows `'unsafe-inline'` because the editor (CodeMirror) injects its styles at runtime; scripts never get an inline or `eval` exception.

**Adding a new external service** (e.g. an analytics or lyrics API): add its origin to the matching directive, then verify as below. The Vite dev server sends no CSP, so a missing origin only shows up in production.

**Verify before deploying** a CSP change: `npm run build`, then `firebase emulators:start --only hosting` serves `dist/` with these headers on http://127.0.0.1:5000 — click through the app and watch the browser console for `Refused to …` messages. After deploying, sign in once and run a sync (Google sign-in and Firestore can't be exercised against the emulator).

**Rollback:** delete the `Content-Security-Policy` entry from `firebase.json` and `npm run deploy`.

## App Check

[Firebase App Check](https://firebase.google.com/docs/app-check) makes Firestore and the Cloud Functions accept requests only from the real ChordCrew web app — not from scripts that reuse the (public) Firebase config. The browser proves itself with an invisible reCAPTCHA Enterprise check; no user interaction.

The code is in `src/firebase/index.ts`, `src/firebase/appCheckToken.ts` and `functions/src/appCheck.ts`; without a site key it is inactive. It is rolled out in two phases so nothing breaks. **Status 2027-01-02: phase 1** — everything is on *Monitoring*. The version that renews tokens in time and logs problems was deployed that day; the one to two clean weeks count from when every band device runs it.

### Phase 1 — Monitor

1. **Create a reCAPTCHA Enterprise key** — Google Cloud Console, project `chordcrew-50c55` → *Security → reCAPTCHA* → enable the API if asked → *Create key*:
   - Platform: **Website**; domains: `chordcrew.app`, `www.chordcrew.app`, `chordcrew-50c55.web.app`, `chordcrew-50c55.firebaseapp.com`
   - Leave "Use checkbox challenge" **off** (score-based)
2. **Register the app** — Firebase Console → *App Check* → *Apps* → the web app → *reCAPTCHA Enterprise* → paste the **site key** → Save.
3. **Configure the build** — add `VITE_APPCHECK_SITE_KEY=<site key>` to `.env.local` (and the `VITE_APPCHECK_SITE_KEY` repo secret once CI deploys). The site key is public; it is not a secret.
4. `npm run deploy`, then open the app and run a sync once.
5. **Watch the metrics** for a few days of normal use:
   - **Firestore** — Firebase Console → *App Check* → *APIs* → *Cloud Firestore*: verified vs. unverified requests, split into *outdated client*, *unknown origin* and *invalid*.
   - **Cloud Functions** — the console shows no metrics for them ("Learn how to enforce…"). Each function logs one line per request instead, see [Server logs](#server-logs).

   Sync is manual, so traffic is low; a handful of verified requests is normal. What matters is the **unverified** side. *Outdated client* / `missing` usually means a device still runs a cached app version from before App Check: open the app on that device, let the PWA update, and sync once.

Nothing is blocked in this phase, except ChurchTools requests carrying an **invalid** App Check token.

Reading the Firestore numbers (first evaluated 2027-01-02):

- ***Unknown origin*** — requests without any Firebase SDK. Usually someone probing the public project; the rules deny them, and enforcing may block them.
- ***Invalid*** — ChordCrew devices. Either an expired token (fixed 2027-01-02: `ensureAppCheck()` renews tokens 10 minutes early; before that, the 5-minute update check hit the exact end of the 60-minute lifetime), or a device on which reCAPTCHA doesn't work (content blocker, VPN, filtered network). Find the device in the server logs.

### Phase 2 — Enforce

When *invalid* Firestore requests, `missing` function logs and `clientProblem` lines of kind `appCheck` have stopped for one to two weeks of normal use — every band device has synced at least once on the current version:

1. **Firestore** — Firebase Console → *App Check* → *APIs* → *Cloud Firestore* → **Enforce**.
2. **Cloud Functions** — set `ENFORCE_APP_CHECK=true` in `functions/.env`, commit, `npm run deploy`.

Leave **Authentication** on *Monitoring*: a device that can't pass reCAPTCHA could not even sign in, and the gain is small.

Rollback: un-enforce Firestore in the console / set `ENFORCE_APP_CHECK=false` and redeploy.

### Server logs

Google Cloud → *Logs Explorer*, project `chordcrew-50c55`. Entries are kept for 30 days.

| Query | Written | Fields |
|-------|---------|--------|
| `jsonPayload.message="appcheck"` | For every function request, so at every app start (`listMyInvites`) | `fn`, `status` (`verified` / `missing` / `invalid`), `uid`, `device`, `build`, `reason` |
| `jsonPayload.message="clientProblem"` | After a failed sync, or a sync without app verification (`reportProblem`) | `kind` (`sync` / `appCheck`), `codes`, and the fields above |
| `jsonPayload.message="ctProxy"` | For every ChurchTools request | `uid`, `status`, `ctMessageKey`, … |

`uid` is the verified Firebase account; look it up under *Authentication → Users*. `device`, `build`, `reason` and `codes` come from the app and could be made up. Error codes only — never log names, e-mail addresses, song content or tokens. Settings → Diagnostics tells users what is logged; update that text when adding a field.

### Finding out why a sync fails or is slow

Ask for the log of the device: Settings → Diagnostics → *Copy log* (last 100 events, kept on the device only). Times in the copied log are UTC. The line `Sync finished in … ms` lists how long each step took:

| Step | Waiting for |
|------|-------------|
| `app check` | reCAPTCHA / the App Check token |
| `deleted teams`, `queue check`, `upload` | The cloud, for changes made on this device |
| `repair` | One-time upload of old data; 0 ms afterwards |
| `personal load`, `team load` | The cloud (network) |
| `personal save`, `team save` | The device's own database |
| `personal deletions`, `team deletions` | Reading and applying the deletion logs |
| `team check`, `moved setlists` | The cloud, when content moved between personal space and teams |

- High *load* times point to the network, high *save* times to the device.
- After a minute a running sync logs `Still syncing after … ms, next: …`. If no `Sync finished` or `Sync aborted` follows, the app was closed or put to sleep during that step.
- iPad syncs in December 2026 took 4.5–9 minutes. Saving in bulk (2027-01-02) cut the time on a Mac in WebKit from 3.5 s to 0.1 s, but the 9 minutes were never reproduced there; the step times from the iPad are still to be checked.

### Local development

reCAPTCHA can't attest `localhost`. With a site key in `.env.local`, `npm run dev` prints an **App Check debug token** in the browser console on first load. Register it under *App Check → Apps → ⋮ → Manage debug tokens* and put it in `.env.local` as `VITE_APPCHECK_DEBUG_TOKEN` so it stays stable. Never register debug tokens you didn't create yourself — each one bypasses App Check. Without a site key, local dev and all tests run without App Check, as before.

## Security checklist

| Task | Status | Notes |
|------|--------|-------|
| Auto-deploy disabled on push | ✅ done | `workflow_dispatch` only in deploy.yml |
| `develop` branch as default | ✅ done | |
| CI on every PR | ✅ done | `.github/workflows/ci.yml` — build, unit, audit, emulator security tests, E2E |
| `main` ruleset (PR + review, no force push, CodeQL) | ✅ done | Required CI checks and a rule for `develop` are still open, see [GitHub repository settings](#github-repository-settings-one-time-in-the-web-ui) |
| CodeQL default setup, secret scanning + push protection, private vulnerability reporting | ✅ done | Checked 2027-01-02 |
| `FIREBASE_SERVICE_ACCOUNT` secret set | ⬜ pending | Needed before re-enabling CI |
| Service account scoped to Hosting Admin only | ⬜ pending | Downgrade from Editor in GCP IAM |
| Dependabot alerts reviewed | ✅ done | 0 open alerts (2027-01-02) |
| Dependabot version updates configured | ✅ done | `.github/dependabot.yml` — grouped weekly PRs for `/`, `/functions` and GitHub Actions |
| SECURITY.md added | ✅ done | GitHub-standard security policy |
| GitHub Actions pinned to commit SHAs | ✅ done | `uses: owner/action@<sha> # vX.Y.Z` — a moved tag can't swap in other code; Dependabot updates the SHA and the comment |
| Security headers + CSP | ✅ done | `firebase.json` → `hosting.headers`, see [Security headers](#security-headers--content-security-policy) |
| App Check (reCAPTCHA Enterprise) | ⬜ in progress | Monitoring; enforce after one to two clean weeks, see [App Check](#app-check) |
| Firestore rules deployed from the repo | ✅ done | `npm run deploy` includes `firestore`; rules tested with `npm run test:firebase` |
| GitHub Environment approval gate | ⬜ optional | Add when collaborators join |

---

## Dependabot alerts

As of 2027-01-02: `npm audit` reports **0 vulnerabilities** in `/` and `/functions`, and
there are no open or dismissed Dependabot alerts.

**Handling the weekly PRs:** they target `develop`. When several conflict with each other,
install their versions together in one commit on `develop`, starting from the lock file of
the PR with the most updates (one by one, npm may stop with `ERESOLVE`). Dependabot then
closes most of its PRs by itself. Run `npm run test:firebase` and the browser tests before
pushing. `.github/dependabot.yml` skips majors that need a migration;
`@firebase/rules-unit-testing` must match the major version of `firebase`.

Transitive fixes are pinned with `overrides` in the root `package.json`. Remove an
override once the parent package ships the fixed version itself:

| Override | Why | Parent |
|----------|-----|--------|
| `serialize-javascript` `^7.0.5` | High-severity advisory in the PWA build chain | workbox-build ← vite-plugin-pwa |
| `@grpc/grpc-js` `^1.14.5` | GHSA-m9gg-hp2v-232j, GHSA-f596-whhp-79r4; firebase pins `~1.9.0`, which has no patched release. Only the Node build of Firestore uses gRPC (tests, rules-unit-testing); the browser bundle uses WebChannel | @firebase/firestore ← firebase |
| `postcss-selector-parser` `^7.1.6` | Dependabot #109; build-time only | tailwindcss |
| `glob` `^15.0.21` (both `/` and `/functions`) | GHSA-3g3m-2fjr-6pw4 (glob) and GHSA-g3hv-75wg-m249 (minimatch); glob 14 has no patched release. `/`: build-time only; `/functions`: unused rimraf under google-gax | `/`: workbox-build ← vite-plugin-pwa (pins glob 11); `/functions`: rimraf 5 ← google-gax 5 ← @google-cloud/firestore-api ← firebase-admin |

In `functions/`, `npm audit fix` picks up the patched `@grpc/grpc-js` (via
firebase-admin → google-gax). Its `uuid` override is no longer needed (nothing there
depends on `uuid` any more) and can go with the next update.

```bash
npm audit          # see full report
npm audit fix      # auto-fix where possible (test after)
```

Do not run `npm audit fix --force` — it may introduce breaking changes.

---

*Last updated: 2027-01-02*
