# BUILD_PLAN.md — Suggested phased build plan

Put this file at `docs/BUILD_PLAN.md`.

**This is a reference plan, not a fixed contract.** The owner decides the final order, scope and details. Before each task, confirm it with the owner and ask about anything unclear or missing (see CLAUDE.md §0). Propose changes to this plan when you see a better path, but don't apply them without approval.

A task is done when its acceptance criteria pass, its tests are green and the owner approves it. Tick `[x]` when done.

---

## Phase 0 — Foundations

- [x] **0.1 Repo & tooling.** Next.js (TS strict), Tailwind, shadcn/ui, ESLint/Prettier, Vitest, Playwright, decimal library.
  - Accept: `pnpm dev`, `pnpm test`, `pnpm e2e` run clean.
- [ ] **0.2 Environments.** Supabase projects for staging and prod (plus local), Vercel project, `.env.example` listing every variable.
  - Accept: staging deploys from `main`, prod deploys from tagged releases.
- [x] **0.3 i18n & layout shell.** next-intl with `ar` (RTL, default) and `en`. Demo/Real space switcher with persistent color and badge. Bottom nav on mobile, sidebar on desktop.
  - Accept: every route renders in both locales with a correct direction.
- [x] **0.4 Apple-style design system.** Get the owner's Apple guidelines file into `docs/design/apple-guidelines.md`. Propose tokens (type scale, spacing, radii, light/dark colors, motion, Demo/Real accents) and get approval. Implement them as a Tailwind theme plus shadcn/ui overrides. Build a `/design` preview page showing every component in ar/en and light/dark.
  - Accept: the owner approves the preview page. No hard-coded colors or sizes outside the tokens.
- [x] **0.5 Settings & roles.** `settings` table holding every configurable value from CLAUDE.md §4. `roles`/`permissions` with an `owner` role. `audit_log` (append-only).
  - Accept: changing a setting writes an audit row. Direct UPDATE/DELETE on `audit_log` fails.

## Phase 1 — Core money loop (real space)

- [x] **1.1 Auth.** Email OTP and Google OAuth. Referral cookie (30 days) survives the OAuth redirect and binds the referrer at first signup. TOTP enrollment.
  - Accept: e2e signup via each method with `?ref=` stores the correct `referrer_id`. The referrer cannot be changed afterwards.
- [x] **1.2 Ledger core.** Tables `ledger_accounts`, `ledger_transactions`, `ledger_entries`, and a `post_transaction()` function that enforces zero-sum. Balance views.
  - Accept: invariant tests pass. An unbalanced post is rejected.
- [x] **1.3 Deposits (self-custody).** A permanent BEP20 address per user from a pool the owner's local wallet tool derives from the seed on the owner's computer and imports (addresses only; no key or seed reaches the server). A chain watcher (Edge Function on a schedule) credits official-USDT transfers from finalized blocks seen by two RPC providers, through the provider-neutral deposit core. Amounts under 10 USDT, an unknown address or deposits not open yet are held for the admin. A local wallet tool generates address pools and sweeps deposits to the owner's vault.
  - Accept: a repeated event credits once. A fake USDT contract is ignored. A transfer seen by one provider only, or not yet finalized, is not credited. A sub-minimum amount is held. The tool refuses a contract that does not match.
- [x] **1.4 Wallet UI.** Total plus four balances (available, in trades, pending withdrawal, pending rewards), stats, filterable history, CSV/PDF statement.
  - Accept: displayed numbers equal the ledger for seeded scenarios.
- [x] **1.5 Managed trades — admin.** Create a trade (instrument, code, window, cap, per-user min/max, stop-loss and max-loss %, auto-participation allowed). Edit the cap or stop-loss with notifications. Close the code early. Cancel with refund.
  - Accept: every action is audited and participants are notified.
- [x] **1.6 Managed trades — user.** Trade card showing cap, time left and stop-loss. Join by code. Auto-participation settings. Effective cap = min(level, remaining, per-user max, available). Rate-limited code entry.
  - Accept: joining after expiry fails. Simultaneous joins never exceed the cap (concurrency test).
- [x] **1.7 Close & distribute.** Result in USD or %, distribution preview, TOTP confirm. Pro-rata P/L, fee snapshot (level vs welcome), referral split (Phase 2 shares default to 0 until enabled), platform revenue. Corrections as new transactions. (Owner, 2026-12-04: the result is entered as a percent only, with up to 4 decimals; the proof is optional and can be attached later.)
  - Accept: the numeric examples from the spec reproduce exactly. A loss trade charges no fee. Invariants hold.
- [x] **1.8 Withdrawals (manual send).** Request (TOTP + email confirm, min 5, 4% fee shown with net), cancel while pending, admin queue, approve/reject, CSV export for the local wallet tool, which sends the batch and returns TxIDs to import, mark sent. Address change flow with freeze and admin approval. Daily amount/count limits, blocked addresses, global/per-user pause.
  - Accept: full e2e flow. Limits enforced server-side. Fee booked to revenue.
  - Split by the owner (2026-12-04) into two parts, each approved separately:
    - [x] **1.8a Subscriber side.** Address request (TOTP + email code, first address and every change approved by the admin, 48-hour freeze after a change), withdrawal request with fee and net fixed at request, email confirmation, cancel until approval, daily amount and count limits (UTC day), request rate limit, blocked addresses, global and per-user pause, KYC gate (closed for everyone until 1.9). Approved 2026-12-05.
    - [x] **1.8b Admin side.** Withdrawal queue, approve/reject, address review screen, CSV export for the local wallet tool, batch send, TxID import verified on chain, mark sent with the fee booked to revenue, admin controls for pauses and the blocked list. Approved 2026-12-05.
- [x] **1.9 KYC (manual).** Upload ID and selfie to a private bucket. Admin review screen. States: unverified → in review → approved/rejected with a reason. Approved 2026-12-05.
  - Accept: withdrawal is blocked unless approved. Only the admin role can read documents.
- [x] **1.9c Username and profile picture.** Added by the owner on 2026-12-05. A unique username chosen before anything else after the first sign-in (existing accounts are asked at their next sign-in): lowercase Latin letters, digits, `_` and `.`, 3–20 characters, starting with a letter, no `..` and no `.` at the end, a reserved list (admin, support, help, owner, root, system, staff, team, official, security, abuse, api, www, demo, real, and any name containing admin, support or official). One change per period (setting `profile.username_change_period`, 30 days; the first choice is not counted). A name once held stays its holder's for good. Profile picture: JPG, PNG or WebP up to 5 MB, cut to a centred 512 px square and drawn again in the browser (hidden data such as EXIF removed), kept under a random name in the user's folder of a public bucket. Approved 2026-12-05.
  - Accept: the database enforces the form, the reserved list, uniqueness and the change period; every choice and change is recorded; a user can write only their own folder; admin removal of a picture comes with 1.9b.
- [ ] **1.9b Subscribers (admin).** Added by the owner on 2026-12-04. Search by username, name, email, referral code or deposit address. Full profile: account details, the four balances and history from the ledger, trades, deposits, withdrawals, referrer and referees, 2FA and KYC status, abuse flags. KYC documents open only through short-lived signed links, and every opening is audited. Temporary suspension with a reason and a fresh 2FA code: it stops new trades and does not hold funds unless decided separately. Future staff roles see only what their permissions allow.
  - Accept: every document view and suspension is in the audit log. A user without the permission cannot open the list or a profile.
- [ ] **1.9d Shared devices (abuse flags).** Added by the owner on 2026-12-05. In-house signals only: an httpOnly random device-id cookie kept 2 years, a light browser fingerprint computed in the app, and the IP address and country. Recorded at sign-in and at most once a day per device. The full IP is kept 12 months (the final period comes from the owner's lawyer). Flags, with thresholds in settings: a device used by 2 or more accounts; an account on more than 5 devices in 30 days; a referrer and their referee on the same device; many accounts on one network (a weak signal, shown as such). The subscriber profile (1.9b) shows the devices, the accounts sharing each one and the flags. The admin marks a flag reviewed with a reason. Flags never block anything on their own. Device collection is described in the privacy policy before launch. Later, a small task: a "my devices" list for the user and "sign out other devices".
  - Accept: the signals are written only by the server; a user cannot read another account's devices; every review is in the audit log; the thresholds come from settings.
- [ ] **1.9e Password and sign-in methods.** Added by the owner on 2026-12-05. Signing up by email needs a password (at least 12 characters, not a common one) and a 6-digit code sent to the email; later sign-ins use the password, with the email code as an alternative, and the code no longer creates accounts. Google sign-up creates the account; a password is optional later, with a reminder. Email accounts made before this set a password once at their next sign-in. A Sign-in and security page: set, change (current password and an email code) and reset (email code) the password; link Google with the same email only, unlink it while another method remains; the authenticator app; sign out other devices. After 5 wrong passwords in 15 minutes the email code is required. Every change sends a security notice that cannot be muted. Changing the email and a device list are later tasks; CAPTCHA and the leaked-password check come before launch.
  - Accept: no email account exists without a password and a confirmed email; withdrawals still need the authenticator app however the person signed in; Google links only to the same email.
  - 2026-12-21, aligned with the consolidated plan. The owner confirmed Google sign-in on staging. Password, registration, email codes and Passkeys now distinguish hydration and Turnstile readiness from an active submission, with bounded waits, actionable errors and single-use token renewal. Verify device timings during the closed round. Google branding and the pre-launch leaked-password check remain separate.
- [x] **1.9f Passkeys.** Added by the owner on 2026-12-05. Sign in with a passkey (Supabase passkeys, experimental: kept in one module, versions pinned, never the only way in). Register, rename and delete from the Sign-in and security page; a security notice for each. Turned on outside local only once the final domain is fixed, as passkeys are bound to it.
  - Accept: a confirmed account can register, list, rename and revoke passkeys in both languages; a revoked key cannot sign in; existing sign-in methods and required TOTP still work; every real credential change emits one locked security notice. Local CI uses a virtual WebAuthn authenticator. Hosted activation requires the approved RP ID `king4trade.com` and exact origin `https://king4trade.com`, a deployed notification migration and successful CI. Setup: [PASSKEYS_SETUP.md](PASSKEYS_SETUP.md).
  - Completed and enabled on staging 2026-12-19 with owner approval, merged at `126220c`. [Main CI](https://github.com/moneersam94-afk/mtp-app/actions/runs/50480186313) passed 2542 database and 552 browser tests, including the Arabic/English WebAuthn and TOTP lifecycle. Hosted registration, rename, persistence, revocation, both notification locales, and all three Resend deliveries were verified. Hosted password and passkey sign-in on `https://king4trade.com` also passed in Chrome with a virtual WebAuthn authenticator and live Turnstile; Supabase confirmed a new AAL1 session, updated last-use timestamp and signature counter. The revoked key was rejected on the hosted site. Both test accounts were closed and verified to have no real funds, ledger entries, roles, active sessions or remaining passkeys.
- [ ] **1.9g Web3 Wallet Integration (owner-approved 2026-12-20).** SIWE sign-in and registration with one verified BSC wallet, email confirmation on initial registration, existing MFA and account setup, safe linking/replacement/removal, official USDT and BNB balances, user-authorized direct deposits through the existing deposit address and finalized chain watcher, and zero platform withdrawal fee only to the currently approved matching verified wallet.
  - Merged in #9 and #10 at `1cd4655`. The gateway and Reown were configured on staging. Hosted wallet registration, email verification, linking, replay rejection, sign-in and read-only balances were verified in the previous session. Withdrawal fees are snapshotted at request. Direct deposits remain disabled and no mainnet transaction is authorized.
  - 2026-12-21, `codex/auth-resume`. The owner reported slow readiness and an incomplete return from Trust Wallet on iPhone. Pairing now runs independently of CAPTCHA. A fresh signing-only WalletConnect session leads to an explicit SIWE request with a return-to-wallet action. The challenge still requires a fresh action-bound CAPTCHA. Browser simulations cover app return, cancellation, renewal and signing. Remaining acceptance includes Trust Wallet and MetaMask on devices, reconnect after a stale session, and a separate decision on direct deposits. Keep 1.9g open.

- [ ] **1.10 Notifications v1.** Outbox table written in the same transaction as each event, a worker sending in-app (Realtime), email (Resend) and web push. Bilingual templates. Preferences with security and money locked on.
  - Accept: a deposit, trade close and withdrawal each produce one notification per enabled channel, with no duplicates.
  - [ ] **1.10a Engine, in-app center and preferences.** Split by the owner on 2026-12-05. In-app delivery is written in the database from the outbox, in the same transaction. A bell with a live unread count (Realtime) and a center page with a category filter and mark as read. Texts live in the messages files, in the language saved on the account. New events: deposit credited, held and released, and a new trade with its code to everyone. Preferences by category and channel, with security and money locked on; email and push shown as coming. Admin alerts go to the admin's own center. At most 30 notifications per user per hour (setting; security and money are never limited). Read notifications are deleted after 12 months (setting).
    - Accept: each event reaches the center once; a muted category stops arriving; locked categories cannot be muted; a user reads and marks only their own.
  - [x] **1.10b Email (Resend).** Needs the sending domain with SPF, DKIM and DMARC. Sends the email channel from the outbox, including the confirmation codes.
  - [ ] **1.10c Web push (VAPID).** Push subscriptions, the install guide for iPhone, quiet hours and a daily digest.
    - Owner decisions (2026-12-19): security, money and participants’ locked trade updates bypass quiet hours. The daily email digest is optional at a locally chosen time; urgent email follows its own preferences. Lock-screen push uses generic bilingual copy without account details.
- [ ] **1.11 Public results page.** Every closed trade with its result (profits and losses) and attached proof.
- [ ] **1.12 Admin dashboard & reconciliation.** KPIs. A daily UTC job comparing ledger totals to admin-entered external balances. Alerts on mismatch, new withdrawal, pending deposit, or admin login from a new device.
  - Accept: an injected mismatch raises an alert.

- [ ] **1.13 Landing page (bilingual, Apple style).** Sections: hero (value proposition and two CTAs: "Try free with demo" and "Create account"); how it works in 3 steps; live track record pulled from the public results page (wins and losses, with a risk disclaimer); the two spaces (Demo & Learn, Real); features (managed trades, demo, academy, challenges, team & referral, levels); security and transparency; FAQ; footer with legal links (placeholders until the legal documents exist) and a language switch.
  - Personalized referral variant: `/r/{code}` shows "{name} invites you", stores the referral cookie, then continues to signup.
  - Waitlist mode (a setting): before public launch, CTAs collect email signups (with a referral link given immediately) instead of opening full registration.
  - SEO: metadata, Open Graph images and hreflang for ar/en. Fast load (static where possible), Core Web Vitals in the green.
  - Compliance copy: no guaranteed-profit or fixed-return claims anywhere. All marketing copy is approved by the owner.
  - Accept: the owner approves the copy and design in both languages, on mobile and desktop. The referral cookie survives landing → signup (email and Google).

- [ ] **1.14 Risk controls.** Exposure limits, kill switch, maintenance mode, safe mode.
  - Accept: the kill switch blocks new joins and auto-participation within one request. Withdrawals keep working in maintenance and safe mode.
- [ ] **1.15 AML deposit review.** Threshold-based review state, source-of-funds request, frozen deposits for flagged wallets (screening provider plugged in later).
- [ ] **1.16 Support tickets.** User tickets with categories and attachments, admin inbox, canned replies (ar/en), trade-result dispute flow, notifications.
- [ ] **1.17 Account closure.** Request flow, preconditions, anonymization job, retained financial records.
- [ ] **1.18 iOS install guide.** Detect iOS Safari, illustrated Add-to-Home-Screen guide, email fallback for notifications.
- [ ] **1.19 Trust pages & abuse contact.** About, How it works, Fees, Risks, legal placeholders, `abuse@` routing.
- [ ] **1.20 Backups & restore drill.** Encrypted daily off-site `pg_dump`, monthly automated restore test, alert on failure.
- [ ] **1.21 Admin access continuity.** WebAuthn keys (two), recovery codes, documented lockout procedure.

**Phase 1 exit:** closed test round 1 on staging (sandbox) passes end to end in both languages, on mobile and desktop.

## Personal trading with the house as counterparty

- [x] **5b-1 to 5b-6** — House ledger, dual-source market and execution engine, limits and administration, merged through migration 20270115100000. The [Arabic rules](rules/counterparty-trading.md) govern.
- [ ] **5b-7** — Subscriber implementation on `/real/trading`, public published disclosure on `/trading-rules`, KYC and configured quiz and country/age checks, acknowledgement, market and pending tickets, isolated margin and wallet history, partial closes and protective levels. Acceptance requires the closed bilingual test round and owner approval. Execution uses the house engine only. The browser chart is indicative.
- [ ] **5b-8** — Personal disputes link the subscriber's own position to support and existing restricted evidence and audited corrections. Owner decision on 2026-12-21 applies the solvency test to every opening, including exposure-reducing fills. Remaining operational acceptance, disclosure and quiz content, configuration, price-source reachability, external reserve backing and approval are tracked in [the setup checklist](HOUSE_TRADING_SETUP.md). No real-money activation is part of this delivery.

## Phase 2 — Growth

- [ ] **2.1 Investment levels.** 7-day UTC average job, immediate upgrade, 14-day grace downgrade with notice, level-based fee, cap and **weekly trade quota** (5/8/12/20/unlimited, Monday 00:00 UTC reset, cancelled trade refunds the slot, auto-participation pauses at zero, admin quota-exempt flag). Quota UI on trade cards, plus the upgrade nudge.
  - Accept: concurrency test — a user can't exceed the quota with parallel joins. Upgrading mid-week raises the quota immediately.
- [ ] **2.2 Referral rewards.** Gen-1 and gen-2 shares from the actual fee, by referrer rank. Welcome fee (10% for 30 days). Joining reward 5 USDT (KYC + first real trade ≥ 50 USDT), held 7 days. Flags for linked accounts. Admin reversal.
  - Accept: the spec examples (130 → 19.5 / 6.5 / 104) reproduce. Payouts never exceed 35% of the fee.
- [ ] **2.3 Team ranks.** Active-member computation, immediate upgrade, 1-month grace downgrade.
- [ ] **2.4 Team dashboard & share tools.** Funnel, two-generation tree (no balances shown), progress, nudge list, link/code/QR, one-tap share, personal landing page.
- [ ] **2.5 Demo space.** Virtual balance with weekly reset. Mirrored managed trades (same code and window, real %, 15% fee). "If it were real" summary. Demo-code fallback from the real space when the user has no balance.
- [ ] **2.6 Levels & ranks page.** Both badges side by side, with progress bars.
- [ ] **2.7 In-house analytics.** Event table and the admin funnel (visit → signup → demo trade → deposit → real trade).

## Phase 3 — Engagement

- [ ] **3.1 Personal demo trading (crypto first).** Binance WS feed, chart (Lightweight Charts), market/limit/stop orders, SL/TP, partial close, leverage and margin, auto-close, simulated spread, server-side matching worker, performance stats.
- [ ] **3.2 Flexible challenges.** Admin builder (fields from CLAUDE.md §4), task templates with event-driven progress, auto-payout from the marketing budget, pending for unverified users, budget guard, auto-close, reports.
- [ ] **3.3 Academy.** Paths/courses/units/lessons (bilingual), quizzes with a question bank, certificates with a public verify page, progress, notes, moderated Q&A, unlock rules. Video host decided at this step (pluggable player).
- [ ] **3.4 Competitions & leaderboards.** Monthly demo competition, referral champions (new active members), academy champions. Fixed prizes with admin review before payout.

## Phase 4 — Automation & scale (on owner approval)

- [ ] 4.1 Telegram bot channel in the notification engine.
- [ ] 4.2 Monthly statements by email.
- [ ] 4.3 Faster withdrawals: review whether any part of sending can be automated without a key on a server.
- [ ] 4.4 Automated KYC provider (Didit recommended) behind the existing KYC interface.
- [ ] 4.5 Metals/FX/indices price provider; enable the remaining 12 demo instruments.
- [ ] 4.6 Transfers between users by username (off-chain, inside the ledger). Requested by the owner on 2026-12-05 and deferred; its rules (limits, fees, KYC, abuse checks) are decided before it is built.

---

## Pre-launch checklist

- [ ] Closed round 1 (staging, sandbox): the owner and the specialist team run every scenario in both languages, on mobile and desktop.
- [ ] Closed round 2 (prod, small real amounts): deposit, profit trade, loss trade, two-generation referral, challenge, withdrawal.
- [ ] 7 consecutive days of daily reconciliation with zero difference.
- [ ] Independent security review done (RLS, webhook signature, RPC permissions, rate limits).
- [ ] Legal documents ready: terms, privacy policy, risk disclosure.
- [ ] Launch content: first academy path, results history, FAQ, first challenge.
- [ ] `docs/RUNBOOK.md` written and rehearsed: provider freeze, domain issue, RPC provider outage, lost or leaked seed, wrong trade result, account takeover, reconciliation mismatch, admin lockout, restore from backup.
- [ ] Recovery drill done on staging: restore from the off-site backup and redeploy within the 4-hour target.
- [ ] Company registered, and provider accounts held in its name. Written confirmation from each provider (Vercel, Supabase, Resend, Cloudflare, the RPC providers) that the business model is accepted.
- [ ] Domain locked against transfer, privacy on, multi-year renewal. Backup domain at a different registrar. Common look-alike domains registered.
- [ ] Security keys on every provider account. Admin-accounts email on a separate domain. Recovery codes stored offline.
- [ ] SPF, DKIM and DMARC passing. Status page live on a separate provider. Telegram channel and exportable mailing list ready.
- [ ] Backup payment provider account approved.
