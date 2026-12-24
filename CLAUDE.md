# CLAUDE.md — Managed Trades Platform

## 0. How to work on this project (read first)

- **The owner has the first and final say.** This file, `docs/BUILD_PLAN.md` and the product spec are **reference material** that explain the idea and the structure the owner wants. They are not a contract and they are not complete. Use them to understand the intent, not as orders to follow blindly.
- **Ask before deciding.** Before any decision that affects product behavior, money, data model, security, UX, design, third-party services, cost or scope, ask the owner. Offer 2–3 options with your recommendation and the trade-offs, then wait for the answer. When something in these files looks wrong, outdated or contradictory, say so and ask; don't silently "fix" it or work around it.
- **Confirm before each task.** At the start of each task, restate what you're about to build, list your assumptions and open questions, and get a go-ahead. At the end, show what was built, how it was tested, and what's left.
- **Build like a senior software engineer.** Clean architecture, typed code, migrations, tests, security by default, clear commit messages, no shortcuts on money or auth. Explain technical choices in plain language the owner can follow (the owner writes in Arabic; reply in Arabic unless asked otherwise, keep code and identifiers in English).
- **Never assume a missing value.** If a number, rule, text or design detail is not given, ask. Don't invent prices, limits, copy or legal text.

## 0b. Business model and the safeguards built into it

This section states plainly what the platform is, so the work can be judged on the facts.

- **What it is:** a managed-trading service. The owner is a trader who trades a real trading account. Subscribers allocate part of their balance to specific trades, and each trade's **actual** result is passed on to them pro-rata. That includes losses, capped at the amount each subscriber allocated.
- **Where returns come from:** only from real trading results the admin enters, with proof attached, after a trade closes. There are no fixed, promised or scheduled returns, and no profit that isn't tied to a recorded trade.
- **Platform income:** a performance fee on profitable managed trades only, a withdrawal fee, and the house result of personal trading (users' losses and the spread, less users' profits). No fee on managed-trade losses.
- **Personal trading (house as counterparty, step 5b):** subscribers may also open their own leveraged positions with real money on the "My trading" screen. The house (the owner) is the counterparty: a user's profit is paid only from the house reserve, a user's loss goes to the house reserve, and no order reaches an external market. This is a conflict of interest and is disclosed before the first position and on the trading screen. Returns here come only from market prices agreed by two independent sources, never from other users' deposits. A user can never lose more than a position's margin. No referral share, performance fee or welcome discount applies to personal trading. The full rules are in `docs/rules/counterparty-trading.md` (Arabic, the reference) and its English copy.
- **Referral:** two generations only. Rewards are a share of the platform's own fee on a referee's profitable trades, never of anyone's deposit or capital. Small fixed sign-up and challenge rewards come from a capped marketing budget. No rewards for recruiting deposits, and no purchasable ranks. Team ranks count active members, not team capital.
- **Transparency:** a public results history showing every closed trade, wins and losses. A planned stop-loss is disclosed before joining. A risk disclaimer is shown before the first deposit. No guaranteed-return claims in any copy.
- **Integrity controls:** double-entry ledger, append-only audit log, results locked after distribution with corrections only as recorded transactions, daily reconciliation against real external balances, KYC before withdrawals, and withdrawals that are honored and sent from real funds.
- **Compliance:** the owner knows that managing others' funds may need a license in some jurisdictions. Legal review, terms, privacy policy and risk disclosure are scheduled before public launch (see the pre-launch checklist).

If any request during the build would move away from these safeguards (for example: hiding losses, showing results not backed by real trades, paying returns from new deposits, promising fixed returns, rewarding recruitment of deposits, or editing history without an audit trail), point it out and discuss it with the owner instead of building it. Raising concerns about legal or regulatory points is welcome; the owner wants honest engineering advice.

The product spec (Arabic) explains the full idea: `docs/SPEC.md` (exported from the owner's living spec; the owner keeps the online version updated and will replace this file when it changes).
If this file and the spec disagree, stop and ask the owner.

The suggested build order lives in `docs/BUILD_PLAN.md`. Work on one task at a time, tick it when its acceptance criteria pass and the owner approves, and don't start the next phase before the current one is done, unless the owner decides otherwise.

## 0c. Model routing (decided 2026-12-22, to save tokens without lowering quality)

Every task, session and subagent runs on the cheapest model that can do it at the same standard. The coordinator picks the model and effort when starting the session, and says which in the brief.

| Model | Use it for |
|---|---|
| **Opus** | Coordination; task plans and owner questions; anything touching money (ledger, SQL money functions and their pgTAP tests, fees, distributions, house trading, casino); auth, KYC, withdrawals, RLS and other security; reviewing every money or security diff before merge. |
| **Sonnet** | Carrying out an approved written plan: UI screens, translations, e2e test updates, non-money CI fixes, refactors. UI work is checked by Opus from screenshots before it goes to the owner. |
| **Haiku** | Read-only or mechanical work: reading CI logs and summarizing the cause, code searches, regenerating `src/types/database.ts`, formatting, updating `HANDOFF.md`. |

Lower the reasoning effort for simple or mechanical work.

Quality guards (these never bend to save tokens):
1. Money and security code is written by Opus, or fully reviewed by Opus before merge.
2. Work from a cheaper model reaches the owner only after its tests and full CI pass.
3. Escalation: if a cheaper model fails twice on the same problem, or meets anything ambiguous or a decision outside the plan, it stops and hands the task to Opus. It never makes a product, money, security or design decision itself.
4. Plans come from Opus. Cheaper models carry out a written, approved plan.

Token habits: start each session with a short, focused brief instead of a long history; read CI failure summaries, not whole logs; run targeted tests while building and full CI once when the task is ready.

## 1. What we are building

A bilingual (Arabic/English) web app where subscribers deposit USDT, join trades managed by one trader (the admin) via time-limited codes or auto-participation, and receive each trade's real profit or loss pro-rata. It also has a demo space (virtual balance, mirrored managed trades, personal demo trading, competitions), an academy, flexible challenges, a two-generation referral system, investment levels and team ranks.

A public **landing page** introduces the platform and drives signups, and it works as a waitlist before launch (see BUILD_PLAN 1.13).

Two spaces in one app, switched from the top bar:
- **Demo & Learn**: demo home, demo trading, try the trader's trades, academy, challenges/competitions.
- **Real**: home, trades & codes, wallet, results history.
- **Shared** (account menu): team & referral, levels & ranks, notifications, account/security/language, support.

## 2. Stack

- Next.js (App Router, TypeScript strict), Tailwind CSS, shadcn/ui. PWA, mobile-first.
- next-intl for i18n. Locales `ar` (RTL, default) and `en` (LTR). Western digits (0-9) in both.
- Supabase: Postgres, Auth (email OTP + Google OAuth, TOTP MFA), RLS, Edge Functions, Realtime, Storage, pg_cron.
  - Google sign-in (decided): the Google Identity Services button and One Tap on our own domain, then `supabase.auth.signInWithIdToken({ provider: 'google', token, nonce })`. Never use the redirect flow through `xxxx.supabase.co`. Use a hashed nonce. Add our domains to the Authorized JavaScript origins. Publish Google OAuth branding (app name and logo) once the privacy policy and terms URLs exist.
- Deferred services (do not integrate unless the owner asks): Sentry (use Vercel/Supabase logs and admin alerts for now), Bunny Stream (the academy video host is decided in Phase 3; keep the player pluggable), Didit (automated KYC), Twelve Data (metals/FX feed), Supabase Custom Domain.
- Vercel hosting. Cloudflare in front (DNS, WAF).
- Resend for transactional email. Web Push (VAPID) for push.
- Self-custody wallet (decided 2026-12-04, replaces NOWPayments): USDT on BNB Smart Chain (BEP20), the official
  contract only (`0x55d398326f99059fF775485246999027B3197955`, 18 decimals). One permanent address per user,
  derived from the owner's seed at the user's index. **No private key or seed on any server**: the database holds
  a pool of addresses that the owner's local wallet tool derives from the seed on the owner's computer and
  imports (addresses only), a chain watcher credits deposits, and the same local
  wallet tool (`tools/wallet`) sweeps deposits and sends withdrawals with the seed on the owner's own computer.
- Chain watcher: a Supabase Edge Function on a schedule. Credits only Transfer events of the official contract,
  from finalized blocks, seen identically by two independent read-only RPC providers.
- Binance public WebSocket for demo crypto prices. Metals/FX provider is TBD: keep the price source behind an interface.
- Three environments: `dev`, `staging` (no real money until launch), `prod`. Separate Supabase projects.

## 2b. Design: direction A "Royal Glass" (approved 2026-12-22, replaces the Apple style)

- The whole app (landing page, user app, admin) follows direction A, approved by the owner on 2026-12-22 after a visual review. The mockups live on the owner's design canvas, and the brief lives in the visual-refresh notes.
- What A is: dark by default on a night-indigo canvas (`#07061A`) with one soft glow, and a matching light mode. Surfaces have a fine light edge. Frosted glass is for floating bars only. Primary buttons are royal-indigo pills with a soft glow. Crown gold is for hairlines, rewards and the brand only. The brand symbol is the crown, carrying the logo's three candles.
- Tokens live in `src/app/tokens.css`, the only file allowed to contain a color. Tailwind names live in `src/app/globals.css`. `src/design/tokens.test.ts` checks contrast in every mode. Change tokens only with the owner's approval.
- Fonts: IBM Plex Sans Arabic for text, Readex Pro for headings and amounts. Both are self-hosted from `src/fonts` under the SIL Open Font License. Never embed San Francisco.
- The owner's Apple design rules (`docs/design/APPLE.md` and the `pnpm audit:apple` tool) still apply to accessibility and ergonomics: touch targets, contrast, focus, reduced motion, text size and RTL. Their visual style rules (system grays, system font, no shadows or blur) are replaced by direction A.
- Expectations: generous whitespace, clear type hierarchy, restrained color, subtle motion that stops under reduced motion, large touch targets, full RTL support, and accessibility (contrast, focus states, screen readers). No animated money values, and no text over busy blur.
- No third-party logos, product images or trademarks.

## 3. Money rules (current decisions)

These protect real money. Never weaken or "simplify" them on your own. Any change needs the owner's explicit approval.

1. **Double-entry ledger.** Every money movement is a set of `ledger_entries` that sum to zero inside one `ledger_transactions` row. Balances are derived from entries (or from a balance table updated in the same transaction and verified against entries). Never `UPDATE balance = ...` directly.
2. **Accounts.** Per user: `available`, `in_trades`, `pending_withdrawal`, `pending_rewards`. Platform: `platform_revenue`, `marketing_budget`. External mirrors: `custody:self` (the deposit addresses and the owner's vault), `trading_account`, `payout_wallet`. Suspense: `pending_deposits` for held deposits. Per user also `in_positions` (margin of open personal positions and pending orders). Platform also `house_reserve`, funded only from `owner_capital` by a recorded transaction; users' profits in personal trading are paid only from it. Demo money lives in separate demo tables and can never touch real accounts.
3. **Server-side only.** All financial operations are Postgres functions (`SECURITY DEFINER`, explicit `search_path`) called through RPC or Edge Functions. The browser never writes to financial tables. RLS denies all direct writes.
4. **Types.** Amounts are `numeric(20,6)` in USDT. Never JS floats for money: use a decimal library in TypeScript. Round only at the final display or at a defined rounding step, and write a test for it.
5. **Idempotency.** Every external event (an on-chain deposit, a payout) and every admin action carries an idempotency key with a unique constraint. Re-delivery must be a no-op.
6. **Append-only audit.** `audit_log` records every admin action with actor, time, before/after. No update or delete grants on it, for anyone.
7. **Corrections, not edits.** A distributed trade is locked. Fixing it creates a correcting ledger transaction with a reason. Original entries are never modified or deleted.
8. **Time.** Store everything in UTC (`timestamptz`). Platform time is UTC for challenge windows, daily reconciliation, 7-day averages and grace periods. Display in the user's local time.
9. **Daily reconciliation job**: sum(user balances) + platform_revenue must equal the USDT on chain in the deposit addresses and the vault + trading account + payout wallet, entered by the admin. Any difference raises an admin alert.

## 4. Domain rules — current decisions (configurable values live in a `settings` table, editable by the admin, every change audited)

**Deposits**
- Unique permanent BEP20 USDT address per user from the self-custody pool. Credit when the chain watcher sees the
  transfer in a finalized block on both RPC providers. Fake tokens (any other contract) are ignored.
- No minimum deposit (owner decision 2026-12-24; the value is a setting, and 0 means no minimum). No gateway fee. Network gas for sweeping and withdrawals is paid in BNB from the owner's wallet.
- Wrong network/coin, or an amount under the minimum, goes to "pending deposits" for the admin.

**Withdrawals**
- Requires approved KYC (manual review at launch), TOTP, and email confirmation. Minimum 5 USDT.
- Fee 4% (setting), booked to `platform_revenue`. Show fee and net before confirming.
- Flow: the request moves funds to `pending_withdrawal`; the admin approves in the panel; the admin sends from the owner's wallet (one by one, or in a batch with the local wallet tool from an exported CSV); the admin records the TxID; then mark sent. Users can cancel while pending.
- Protections: daily amount limit and daily count limit (global, per level, per user); freeze period after an address change; admin approval of address changes; address lock; blocked-address list; global or per-user withdrawal pause.

**Managed trades**
- Created by the admin with: instrument, code, code validity window, participation cap, per-user min/max, planned stop-loss level and its max-loss %, whether auto-participation is allowed.
- Join by code or auto-participation (the user sets a % of available balance). Effective allowed amount = min(level cap, remaining trade cap, admin per-user max, available).
- Joining moves funds `available` → `in_trades`. No joining after the code expires.
- The admin can edit the cap or stop-loss (participants are notified), close the code early, or cancel the trade before execution (full refund).
- Closing: the admin enters the result in USD or %, previews the distribution, confirms with TOTP. Pro-rata P/L per participant.
- Performance fee on profit only, using the fee **snapshotted at join time**: the lower of the level fee and the welcome fee if the welcome period applies. No fee on losses. Loss never exceeds the participated amount.
- The same transaction books referral shares from the fee (see below) and the remainder to `platform_revenue`.

**Investment levels** (capital = available + in_trades, 7-day UTC average; upgrade immediately, downgrade after 14 consecutive days below the threshold with an advance notice)

| Level | Capital (USDT) | Real trades / week | Perf. fee | Per-trade cap |
|---|---|---|---|---|
| Bronze | < 500 | 5 | 15% | 500 |
| Silver | 500–2,499 | 8 | 14% | 2,500 |
| Gold | 2,500–9,999 | 12 | 13% | 10,000 |
| Platinum | 10,000–49,999 | 20 | 12% | 50,000 |
| Diamond | ≥ 50,000 | unlimited | 10% | per trade |

Weekly trade quota:
- The week starts Monday 00:00 UTC. Each real trade joined (by code or auto) uses one slot. A cancelled trade gives the slot back.
- Enforced server-side inside the join function, atomically with the cap checks.
- Users see all public trades. Each card shows "X of N trades left this week". At zero: a motivating message showing what the next level unlocks.
- Auto-participation respects the quota, pauses at zero with a notification, and resumes next week. Users can filter auto-participation by instrument.
- An upgrade mid-week raises the quota immediately (used slots still count).
- The admin can mark a trade "quota-exempt", and edit each level's quota in settings.
- Demo mirrored trades are unlimited. Show "At Silver you would have joined 8 trades this week".
- Extras by level: Platinum+ gets private trades and private live sessions. Diamond gets priority on capped trades, a direct line to the owner and a higher daily withdrawal limit. Gold+ gets withdrawal priority.

**Team ranks** (active member = joined a real trade in the last 30 days; never based on team capital; upgrade immediately, downgrade after a 1-month grace period)

| Rank | Condition | Gen-1 share | Gen-2 share |
|---|---|---|---|
| Member | registered | 10% | 5% |
| Ambassador | 5 active direct | 15% | 5% |
| Gold Ambassador | 20 active direct + 20 active gen-2 | 20% | 7% |
| Partner | 50 active direct + 100 active gen-2 | 25% | 10% |

**Referral**
- The referrer is bound permanently at signup. The referral cookie lasts 30 days and must survive the Google OAuth redirect.
- Shares are a % of the **platform's actual fee** from the referee's profit, never of deposits, capital or the referee's net profit. Two generations only.
- Joining reward: 5 USDT (marketing budget) when the referee is KYC-approved and closes a first real trade of at least 50 USDT. Held in `pending_rewards` for 7 days.
- Welcome gift for referees: performance fee 10% for the first 30 days (use the lower of this and the level fee).
- Anti-abuse: flag accounts sharing device, KYC identity or withdrawal address; the admin can reverse rewards with a recorded transaction.
- Withdrawal fees produce no referral shares.

**Challenges** (admin-defined, flexible)
- Fields: bilingual title and description, start/end in UTC, tasks from a template library with numeric targets, USDT reward, target segment, max winners and/or budget, optional auto-repeat.
- Auto-payout the moment the last task completes, credited to `available`, with a notification. Unverified users go to `pending_rewards` and are released if they verify and deposit within 14 days, otherwise cancelled.
- Only activity inside the window counts. One reward per user per challenge. Auto-close when the budget or max winners is reached. Every payout draws from `marketing_budget`, and the system refuses a challenge that exceeds the remaining monthly budget.

**Demo**
- Separate virtual balance (default 10,000, weekly reset). It never converts to real money.
- Managed trades are mirrored automatically: same code and window. The result applies the real % with a 15% fee.
- Personal demo trading: market and pending orders, SL/TP, partial close, leverage, margin and auto-close, simulated spread. A server-side matching worker runs even when the user is offline. Start with crypto (BTC/USDT, ETH/USDT) and add the other 12 instruments when the price provider is chosen.

**Personal trading (house as counterparty)**
- Rules: `docs/rules/counterparty-trading.md`. Every value there is an admin setting, empty until set; the feature stays closed until all of them exist and the owner switches it on.
- Eligibility: approved KYC, an appropriateness test and a recorded risk acknowledgement.
- Prices: two independent sources that must be fresh and agree; no execution on one source; never a browser price. Same one-minute candle engine as demo, levels filled at the level, both sources must reach a level.
- Isolated margin per position, stop-out per position, no negative balance ever.
- No commission and no overnight fee at launch; spread only.
- House limits: net exposure cap per instrument, total cap, per-user caps, a solvency check against the house reserve before every opening, automatic reduce-only at a limit, its own kill switch (the global kill switch also stops it). Closing always works.
- Corrections are symmetric, time-limited, recorded transactions with evidence; never edits.
- Real and demo stay fully separate: own tables, own ledger accounts.

## 4b. Risk, continuity, support (current decisions)

- **Platform risk limits** (settings): a max total open exposure as % of total user balances, and a max single-trade size. A **kill switch** stops new trades and auto-participation immediately. A **maintenance mode** shows a banner while keeping login and withdrawals working.
- **Admin access continuity**: WebAuthn security keys (primary + backup) plus printed recovery codes. A documented recovery procedure.
- **Emergency role** (future staff role, permissions-based): can trigger the kill switch and process withdrawals by a written procedure. Cannot create trades or change balances. "Safe mode" = no new trades, full withdrawals available.
- **AML**: deposits above a configurable threshold go to "under review", with an optional source-of-funds request. Sender-wallet screening against sanctions lists (provider TBD with the KYC provider). Flagged deposits are frozen pending review. The blocked-country list comes from the owner's lawyer.
- **Support**: in-app tickets (categories: deposit, withdrawal, trade-result dispute, account, other), attachments, statuses, notifications, an admin inbox with bilingual canned replies, and a response-time target. A dispute is answered with the trade's attached proof. A confirmed error is fixed with a correcting transaction.
- **Account closure**: on user request, after balance withdrawal and with no open trades. Personal data is deleted or anonymized. Financial records are kept for the legal retention period (value from the owner's lawyer). The referral-tree node stays, anonymized.
- **iOS**: web push works only after "Add to Home Screen". Show an illustrated install guide to iPhone users and fall back to email until they install.
- **Analytics**: in-house, privacy-friendly event table (no third-party tracker). Admin funnel: visit → signup → first demo trade → first deposit → first real trade.

## 4c. Resilience against malicious reports and account freezes

Build so that a false abuse report fails on review, and the platform can be back within ~4 hours if a provider freezes something.
- Public trust pages: About (real company details and contact), How it works, Fees, Risks, Results history, legal documents. An `abuse@` contact routed to the admin.
- Transactional email only, with SPF, DKIM and DMARC configured. No marketing blasts from the app domain.
- Referral marketing rules are enforced in the product (report button on referral pages; the admin can suspend a referrer's rewards).
- Portability: config in the repo, plain Postgres plus migrations, no provider-only feature without the owner's approval, all environment variables documented.
- **Off-site backups**: a scheduled encrypted daily `pg_dump` to storage at a different provider owned by the owner, plus a monthly automated restore test into a scratch database.
- A status page hosted on a separate provider and domain. Subscriber contact list exportable at any time for out-of-band notices.
- Deposits are recorded through a provider-neutral core (`record_deposit`), so another provider can be added later.
- Write `docs/RUNBOOK.md`: provider freeze, domain issue, RPC provider outage, lost or leaked seed, wrong trade result, account takeover, reconciliation mismatch, admin lockout, restore from backup. Each with exact steps.

## 5. Security

- RLS on every table, deny by default. Test policies.
- Credit deposits only from the chain itself: the official USDT contract, finalized blocks, two providers that
  agree. Never from a user's screenshot or TxID. The wallet tool checks the contract (address, symbol, decimals,
  code hash) before signing, never calls approve, never touches other tokens, and sends only to destinations
  fixed in its configuration or in the admin-approved withdrawal list.
- Mandatory TOTP for the admin, re-prompted for sensitive actions. TOTP for users before any withdrawal or withdrawal-address change.
- Rate limits on login, OTP, code entry and withdrawal requests.
- KYC documents in a private Storage bucket, accessed only through signed URLs by the admin role.
- Secrets only in environment variables. Never commit `.env*`. Never log secrets or full addresses with balances.
- Roles: a `roles` table with permissions. Only `owner` is active now, but check permissions through it so staff roles can be added later.

## 6. i18n

- No hard-coded UI strings: everything goes in `messages/ar.json` and `messages/en.json`.
- Admin-authored content has `_ar` and `_en` fields (or `jsonb {ar, en}`). Fall back to the other language and flag missing translations to the admin.
- Use logical CSS properties (`ms-`, `me-`, `start`, `end`) so RTL/LTR both work. Test every screen in both.

## 7. Testing (required before ticking a task)

- Every financial SQL function has tests: happy path, edge cases (caps, min amounts, zero/negative results, fee snapshot, welcome vs level fee, referral with missing generations, idempotent re-delivery).
- Invariant test after every financial test: all ledger transactions sum to zero, and derived balances equal stored balances.
- Playwright end-to-end tests for: signup (email and Google) with a referral link, deposit seen on chain (simulated), join trade, close in profit and in loss, referral payout, challenge auto-payout, withdrawal request → approve → TxID. Run each in `ar` and `en`, mobile and desktop.

## 8. Conventions

- Migrations through the Supabase CLI only (`supabase/migrations`). Never edit an applied migration; add a new one.
- Generate DB types into `src/types/database.ts` after every migration.
- Folders: `src/app/[locale]/(marketing)` for the landing page and public pages, `src/app/[locale]/(demo)`, `src/app/[locale]/(real)`, `src/app/[locale]/(account)`, `src/app/[locale]/admin`, `src/lib`, `src/components`, `supabase/functions`.
- Small, reviewed commits per task. Explain any money-related change in the commit message.

## 9. Do not

- Do not create bonuses or rewards based on deposits or capital, add a third referral generation, or let ranks be bought.
- Do not let any client code compute balances, fees or distributions as the source of truth.
- Never put a private key or seed on a server. Withdrawals stay manual: the owner signs them on their own computer.
- Do not mix demo and real data in any query, table or UI without a persistent "Demo" badge.
- Do not pay a personal-trading profit from anything but the house reserve, cancel only winning trades as "errors", give referral shares from personal trading, or raise leverage by level.
