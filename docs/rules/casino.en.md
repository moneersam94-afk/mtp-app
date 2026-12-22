# Casino rules (step 5c)

> **Status:** version 1, **approved by the owner on 2026-12-22**. The owner approved:
> - the values C1–C8 in section 4.1, each of them adjustable from the admin panel;
> - decisions D1–D14 as recommended;
> - D15: we build the games ourselves;
> - D16: the rates are tested before any real money.
>
> V1–V12 are filled in from the admin panel. Legal review has not started. Any change after it goes into a new version of this document.
>
> **Who this is for:** the owner, to make decisions, and the lawyer, to review them. It is the specification the casino is built from. It is not terms of use or marketing copy. Nothing in it goes to users before the lawyer's review.
>
> **This is the English copy of `docs/rules/casino.md`.** If the two differ, the Arabic version is the reference.

**How values are marked.** This document invents no value and no legal text.
- A value the owner gave: **[owner decision: Cn]**.
- A value the owner has not given yet: **[owner to set: Vn]**.
- A legal point: **[lawyer to decide: Ln]**.
- A product or engineering decision the owner approved on 2026-12-22: **[owner decision: Dn]**.

All of them are collected in section 14.

---

## Conflicts the reader should know first

1. **With `CLAUDE.md` §0b.** That section lists the platform's income: the performance fee, the withdrawal fee and the house result of personal trading. The casino adds a new source of income, and in it the house is the player's counterparty. §0b, §3 and §9 need amending, with the owner's approval (section 12).
2. **With the spec.** `docs/SPEC.md` does not mention the casino. The reference is the owner's decision of 2026-12-07, confirmed before launch. Updating the spec is the owner's job.
3. **With the platform's message.** The platform presents itself as a managed-trading service with real results. A casino changes how regulators, users and providers see the whole platform (section 13).

---

## 1. Scope and definitions

### 1.1 What step 5c is
Original games of chance of our own design, played by a subscriber against the house (the owner):
- The server produces every outcome from random numbers the player can **verify** (section 3).
- A losing bet goes to the casino reserve. A winner is paid from that reserve only, never from another subscriber's money.
- The house earns through the **house edge**: a winner is paid slightly less than the fair payout.

### 1.2 Definitions
| Term | Meaning |
| --- | --- |
| Bet | The amount a player risks in one round. |
| Win chance (p) | The probability that a round wins. |
| Multiplier | The payout divided by the bet. The payout includes the bet itself. |
| Fair payout | The multiplier at which the house neither wins nor loses in the long run: 1 ÷ p. |
| House edge (E) | The share of all bets the house keeps in the long run. |
| Return to player (RTP) | 1 − E: what players get back on average from everything they bet. |
| Round | One bet and its outcome, settled at the same moment. |

**One formula for every game:** multiplier = (1 − E) ÷ p. So the return to player stays (1 − E) whatever chance the player picks.

### 1.3 How the casino differs from the rest of the platform
| | Managed trades | Personal trading (5b) | Casino (5c) |
| --- | --- | --- | --- |
| Source of the result | A real trade in the market | The market price from two sources | A verifiable random number |
| Counterparty | The market | The house | The house |
| Reserve | None | `house_reserve` | `casino_reserve`, separate |
| Platform income | Fee on profit | Users' losses and the spread | The house edge |
| Referral | From the platform fee | No | No (D7) |

### 1.4 Real and demo kept apart
- The demo casino uses **virtual chips**, with a balance separate from the demo trading balance [owner decision: D6, separate balance].
- Demo tables and demo money functions are fully separate, and the demo casino carries a permanent "Demo" badge. A chip never turns into real money.
- The outcome and fairness engine is shared by both spaces. A player has separate seeds in each space.

---

## 2. Games (first version)

Original games with our own names, art and rules. They copy no commercial game. The owner approved the proposed names [owner decision: D13].

**Crown Roll** is built first, then the other two [owner decision: D2].

### 2.1 Crown Roll: a dice-style game
- A number from 0.00 to 99.99 comes out: 10,000 equally likely outcomes.
- The player picks a threshold and "under" or "over". The win chance, multiplier and payout are shown before the bet.
- **Default:** a 40% chance at 2.375× [owner decision: C2].
- **Chance limits:**
  - the smallest chance follows from the maximum multiplier: 0.95 ÷ 50 = 1.9% [owner decision: C3];
  - the largest chance [owner to set: V1]. Above some point the multiplier gets close to 1× and the bet has no point.

### 2.2 Crown Rise: a rise-style game
- Before the round the player sets a **target**: the multiplier to cash out at.
- The point where the rise stops is computed from the seeds at the moment of the bet. The motion on screen only shows the outcome; nothing in it changes.
- The player wins if the rise reaches the target, and is paid target × bet.
- **Default target:** 2.375×, reached with a 40% chance [owner decision: C2].
- **Highest target:** 50× [owner decision: C3].
- **No manual cash-out during the rise in the first version** [owner decision: D12]. It needs real-time play and more complexity, and can be added later if the owner wants it.

### 2.3 Royal Wheel: a wheel-style game
- A wheel of equal segments, each with a multiplier, which may be zero.
- **Default table:** 5 segments, two of them winning at 2.375× each. That is a 40% win chance and a 95% return [owner decision: C2].
- The owner can add other tables from the admin panel, for example 10 segments with 4 winners at different prizes.
- The system **computes the return of each table and refuses it** if it breaks the approved house edge or has a multiplier above 50×.

### 2.4 Deferred games
Multi-step games, such as a "reveal the tiles" game, are deferred. They need an open round state and an "in play" money account.

---

## 3. Provable fairness

### 3.1 Elements
| Element | Set by | When it is known |
| --- | --- | --- |
| Server seed | The server: 32 random bytes | Its hash (SHA-256) is shown before any bet. The seed itself is revealed only when it is rotated. |
| Client seed | Generated at random in the browser; the player can change it at any time | Always known to the player. |
| Nonce | Starts at zero and goes up by one with every bet | Always known to the player. |

### 3.2 Computing the outcome
1. HMAC-SHA256, keyed with the server seed, over the text `client seed:nonce`.
2. The first 52 bits of the result are divided by 2^52, giving a number r between 0 and 1.
3. r becomes the game outcome by a published formula:
   - **Crown Roll:** outcome = the integer part of (r × 10,000), shown divided by 100.
   - **Crown Rise:** stop point = (1 − E) ÷ (1 − r). The player wins if it is ≥ the target. It is shown rounded down to two decimals.
   - **Royal Wheel:** segment number = the integer part of (r × the number of segments).

**All of this is computed inside the database, in the same transaction that books the money.** No outcome can exist without its booking, and no booking without its outcome.

### 3.3 How a player verifies
1. The player sees the server seed's hash before betting.
2. When the player rotates the seeds, the old server seed is revealed and a new hash appears.
3. The player checks the revealed seed against the hash seen earlier, and recomputes every round on a verification page that runs only in the browser, or with any outside tool, since the formula is published.

### 3.4 Protecting the seeds
- Active seeds sit in a private table. No user can read it, no response carries a seed, and no log records one.
- **The seeds are encrypted inside the database** [owner decision: D10, Supabase Vault].
- **To be plain:** the hash stops anyone from changing an outcome after the bet. But someone with database access could in theory read an active seed, and whoever knows it knows the coming outcomes for those seeds. Encryption and narrow permissions reduce that risk, and rotating seeds limits its effect.
- Neither the admin nor the owner has any tool to choose a round's outcome or decide who wins.

---

## 4. Settings and the house edge

### 4.1 Approved values
Approved by the owner on 2026-12-22. They are written as the settings' starting values, and the owner changes them from the admin panel (section 9).

| Code | Setting | Value |
| --- | --- | --- |
| C1 | House edge, per game | **5%**: a 95% return to player |
| C2 | Default win chance | **40%** at **2.375×** |
| C3 | Maximum multiplier in every game | **50×** |
| C4 | Maximum payout of one bet | **1% of the casino reserve** at the time of the bet |
| C5 | Minimum bet | **0.1 USDT** |
| C6 | Maximum bet | Computed: maximum payout ÷ the bet's multiplier |
| C7 | Alert to the owner | When the reserve drops **10%** within one UTC day |
| C8 | Automatic pause of new bets | When the reserve drops **20%** within one UTC day. It stays until the owner reviews and restarts. Transfers out of the casino and withdrawals keep working |

**How C7 and C8 measure the drop:** the reserve now against the reserve at the start of the day. Funding and withdrawals of the reserve do not count as a drop.

### 4.2 Why these values (for the owner)
- **5% rather than a higher rate.** The house earns 5% of everything bet, and players bet the same money many times over.
  - At a low rate a player plays longer, comes back and deposits again.
  - At a high rate a player loses everything in one session and leaves.
  - Licensing bodies usually require a minimum return to player.
- **A 40% win chance** means a player loses most rounds (6 in 10). Still, about a third of players are ahead after 100 rounds. That is what keeps them playing.
- **Liquidity is protected by C4, not by the house edge.**
  - No single round can take more than 1% of the reserve.
  - With these values, the chance that luck alone drains the reserve is below one in ten thousand, even if everyone bets the maximum. This is a rough mathematical estimate, checked by simulation in 5c-1.
  - The real risk is a bug or a breach. Tests, reconciliation and the automatic pause are there for that.

**Expected profit, as an illustration** (small bets):

| Total bets in a month | Expected profit | Normal swing, roughly |
| --- | --- | --- |
| 10,000 USDT | ~500 | ~270 to ~730 |
| 100,000 USDT | ~5,000 | ~4,260 to ~5,740 |
| 1,000,000 USDT | ~50,000 | ~47,700 to ~52,300 |

The more is bet, the closer the profit gets to exactly 5%. Early on the house may lose for days or weeks.

### 4.3 Limits the system puts on the settings themselves
- A house edge ≤ 0, that is a return to player of 100% or more, is refused.
- A house edge above the **highest allowed edge** is refused [lawyer to decide: L4], based on the minimum return to player the licensing body requires.
- **A change applies to new rounds only.** Every round stores the values it was played with: the house edge, the multiplier and the table.
- The current return of each game is always shown to players. The history of return changes is published [owner decision: D14, published].

---

## 5. Money and the ledger

Description only, no SQL. Every movement is a set of entries that sum to zero in one ledger transaction, per `CLAUDE.md` §3.1. Amounts are in USDT with six decimals.

### 5.1 New accounts
| Account | Kind | For | Purpose |
| --- | --- | --- | --- |
| `casino` | Liability, never negative | Each user | The casino balance. The player moves money into it from `available` and bets from it [owner decision: D3]. |
| `casino_reserve` | Earmarked equity, **never negative** | The platform | The casino reserve: winners are paid from it and losing bets go to it. Separate from `house_reserve` [owner decision: D4 and D5]. |

**Why a separate casino wallet (D3):**
- The accounting is clearer.
- Casino money does not mix with auto-participation in managed trades.
- It is not counted in level capital, which is `available` + `in_trades`.
- The "transfer to casino" limit becomes the responsible-play tool in place of a deposit limit, because an on-chain deposit cannot be refused (section 7).

No "in play" account is needed, because every round settles at once.

### 5.2 New transaction categories
Proposed: `casino_transfer` for moves between `available` and `casino`, `casino_round` for rounds, and `casino_reserve` for funding the reserve and withdrawing its surplus.

### 5.3 How each event is booked
| Event | Entries |
| --- | --- |
| Transfer into the casino | From `available` to `casino`, within the player's limits (section 7). |
| Transfer out of the casino | From `casino` to `available`. Withdrawal then follows the normal rules: KYC, TOTP and the fee. |
| Losing round | The bet from the player's `casino` to `casino_reserve`. |
| Winning round | The bet from `casino` to `casino_reserve`, then the full payout from `casino_reserve` to `casino`, in the same transaction. |
| Funding the reserve | From `owner_capital` to `casino_reserve`, with a reason, an idempotency key and an audit entry, as for the 5b reserve. |
| Withdrawing reserve surplus | From `casino_reserve` to `owner_capital`. Refused if the reserve would fall below what the current maximum bet needs. |
| Correcting a system error | A correcting transaction linked to the round, with the reason (section 10). |

**Rounding:** the payout is computed exactly, then rounded to six decimals [owner decision: D8], to the nearest value, which is neutral between the house and the player. It gets a test, per `CLAUDE.md` §3.4.

### 5.4 Solvency check before every bet
Inside the bet's transaction, before the outcome is computed, all of these must hold:
- the bet's largest possible payout ≤ C4 × the current reserve;
- the bet's largest possible payout ≤ the current reserve;
- the bet is between C5 and C6 and within the player's and the platform's limits;
- the casino switches are on (section 9).

If any fails, the bet is refused with a clear message. **So the reserve never goes below zero.** Concurrent bets are checked one after another against the reserve, so together they never exceed it.

### 5.5 Platform limits
| Limit | Value |
| --- | --- |
| Total a user may bet in a UTC day | [owner to set: V2] |
| Net loss a user may take in a UTC day | [owner to set: V3] |
| Most bets per second per user (against bots) | [owner to set: V4] |
| Initial funding of the reserve | [owner to set: V5], funded from the panel by a recorded transaction |

Every bet carries an idempotency key: resending the same request does not repeat the round.

### 5.6 Invariants tested after every financial test
- Every transaction sums to zero.
- No user's `casino` and no `casino_reserve` is ever negative.
- Total bets − total paid = the house's net result in the round log, and it matches the reserve's movement once funding and withdrawals are left out.
- Every round has exactly one ledger transaction, and every round transaction has exactly one round.

### 5.7 Effect on daily reconciliation
- **Segregation check:** total asset accounts ≥ total user balances, which now include `casino`.
- **New lines per game:**
  - total bets, total paid and the net;
  - the actual return against the theoretical one, with an alert when it drifts beyond a statistical limit [owner to set: V6];
  - the reserve at the start and end of the day.

---

## 6. Eligibility

| | Demo | Real |
| --- | --- | --- |
| Age | The player confirms reaching the minimum age [owner decision: D9] | Approved KYC, with the age from the KYC date of birth ≥ [lawyer to decide: L3] |
| Country | Blocked by connection country from Cloudflare | Country of residence in KYC on the allowed list [lawyer to decide: L2], and the connection country not blocked |
| Other | — | Acceptance of the risk statement and the casino rules, and no self-exclusion or break in force |

**Plain warning:** VPNs get around the connection-country check. That is why KYC is the basis for real money.

---

## 7. Responsible play

### 7.1 Limits a player sets
- **Transfer-to-casino limit:** daily, weekly and monthly. This is our "deposit limit".
- **Loss limit:** daily, weekly and monthly.
- **Session time limit.**
- **A lower limit applies at once. A higher limit, or removing one, applies only after a waiting period** [owner to set: V7].
- The platform limits in 5.5 always sit above the player's own limits.

### 7.2 Reality check
- A window every [owner to set: V8 minutes by default; the player may shorten it] shows the session's play time and net result, with a stop button.

### 7.3 Break
- Periods from a list [owner to set: V9].
- It locks the casino in both spaces and cannot be ended early.

### 7.4 Self-exclusion
- Long periods or permanent [owner to set: V10].
- It locks the casino in both spaces and stops every casino message and notification.
- **No admin can lift it.** After the period ends the player asks to reopen, and the request takes effect after the V7 waiting period.
- The `casino` balance stays the player's, and the player can move it to `available` and withdraw it at any time.

### 7.5 Always visible
- Each game's return and formula.
- A full round history for each player, and the verification page.
- A "My limits" link and a link to help organizations [lawyer to decide: L5, for the texts and the organizations].

---

## 8. Design

- The existing night surface `[data-surface='casino']` in `src/app/tokens.css`, with gold as the accent within the color budget, following `docs/design/APPLE.md`.
- Short, restrained motion. With reduced motion the outcome shows at once.
- No sound by default, no flashing lights and no near-miss effects.
- The balance and session time are always visible. Arabic and English, with RTL, and a "Demo" badge in the demo space.

---

## 9. Administration

### 9.1 Settings
- Every value in sections 4 and 5.5, and the wheel tables, per game.
- Every change needs a fresh TOTP code and a reason, and is recorded in `audit_log`.
- The settings in 4.1 hold the owner's values. The V values start empty, and the real path stays closed until all of them are filled (`feature_requirements`, as in 5b).

### 9.2 Switches
| Switch | Who turns it | Effect |
| --- | --- | --- |
| Real-money master switch | The owner alone, with TOTP and a reason | Off until the owner decides (section 13). |
| Each game | An admin with `casino.manage` | Stops one game. |
| Casino kill switch | An admin | Stops all new bets at once. Transfers out of the casino keep working. |
| Global kill switch `risk.kill_switch` | An admin | Also stops the casino. |
| Automatic pause C8 | The system | As in 4.1. The owner restarts after review. |

### 9.3 Monitoring
- Per game: bets, payouts, net and actual return, for today, this month and all time.
- The reserve and how much of it is in use, the largest wins and the active players.

### 9.4 Suspicion flags
- A win rate higher than statistics allow.
- Machine-like bet timing.
- Accounts sharing a device (the 1.9d device system).
- Transfers into the casino, then out and a withdrawal, with little play. This is a money-laundering signal.

**Flags alert and block nothing on their own** [owner decision: D11]. An admin reviews each one and records a decision with a reason.

### 9.5 Records
- The round log can never be changed or deleted.
- Every admin action is in `audit_log`.
- A log of casino actions (switches, funding, settings), like `house_actions`.

---

## 10. Errors and corrections

- A round is final as soon as it settles.
- A proven system error is corrected with a correcting transaction linked to the round, with the reason and the evidence, and is audited.
- **Corrections are symmetric:** they apply to every affected round, winning or losing. A bet is never voided because it won.
- Correction window [owner to set: V11].
- Disputes go through the existing support tickets (category "dispute over a result") and are answered with the round's record and its seeds.

---

## 11. Relation to the rest of the platform

| Area | Rule |
| --- | --- |
| Referral | No referral shares from the casino [owner decision: D7]. |
| Levels | The `casino` balance is not counted in level capital, and bets count toward no level condition. |
| Challenges and competitions | No tasks or prizes based on betting. |
| Welcome reward and marketing budget | Not used in the casino. |
| Withdrawal | Nothing is withdrawn from `casino` directly. The player moves it to `available`, then withdraws under the normal rules. |

---

## 12. Amending `CLAUDE.md` (only with the owner's approval)

Not amended before the owner approves. Proposed wording:
- **§0b:** add "Casino (step 5c)": original games against the house with verifiable random outcomes. The platform's income is the published house edge, winners are paid from `casino_reserve` only, and real money sits behind the owner's switch.
- **§3:** add the accounts `casino` (per user) and `casino_reserve` (platform, funded from `owner_capital`, never negative).
- **§9:** "Do not let anyone choose or alter a casino outcome, pay a casino win from anything but `casino_reserve`, give referral shares or rewards from casino play, or let an admin lift a self-exclusion."

---

## 13. Plain risks, and launch options

### 13.1 Risks
- **Licensing:** real-money online gambling needs a licence in most places (L1).
- **Audience:** gambling is banned or criminalized in many countries, including most of the Arab countries this platform targets, and a large part of the audience considers it religiously forbidden.
- **Providers:** the terms of Cloudflare, Vercel, Supabase, Resend, Google and the app stores may restrict it. I have not checked them; the lawyer reviews them (L7).
- **The platform's image:** a casino weakens the story of "a trading service with real results" and raises money-laundering and abuse-report risks.
- **Even demo:** play without real money is usually not legal gambling, but it carries age ratings and restrictions in app stores and some countries (L6).

### 13.2 Launch options [owner decision: D1]
1. Demo only at launch; the real path (5c-5) is not built until the lawyer has answered or a licence exists. ← owner's first decision.
2. **Demo at launch, with the real path built and switched off. ← owner's updated decision, 2026-12-22: the owner reports the lawyer approved, so 5c-5 is built now, behind a switch only the owner can turn on.**
3. Real money behind the switch, turned on at launch. Not recommended.

A suggestion for the lawyer: a separate brand or domain for the casino, to keep its effect away from the trading service (L8).

---

## 14. Summary tables

### 14.1 Values the owner approved on 2026-12-22
C1 to C8, in section 4.1.

### 14.2 Owner to set from the admin panel
| Code | Value | Section |
| --- | --- | --- |
| V1 | Largest win chance in Crown Roll | 2.1 |
| V2 | Total a user may bet per day | 5.5 |
| V3 | Net loss a user may take per day | 5.5 |
| V4 | Most bets per second | 5.5 |
| V5 | Initial funding of the casino reserve | 5.5 |
| V6 | Drift of the actual return that raises an alert | 5.7 |
| V7 | Waiting period for raising limits and reopening | 7.1, 7.4 |
| V8 | Default reality-check interval | 7.2 |
| V9 | Break periods | 7.3 |
| V10 | Self-exclusion periods | 7.4 |
| V11 | Window for correcting a system error | 10 |
| V12 | Demo chip balance and its reset period | 1.4 |

### 14.3 Owner decisions (2026-12-22)
| Code | Topic | Decision |
| --- | --- | --- |
| D1 | Launch option | Updated 2026-12-22: the lawyer approved (per the owner), so the real path is built now, switched off; only the owner opens it, after setting L2, L3 and the other values |
| D2 | Game order | Crown Roll first |
| D3 | Where a player bets from | A separate `casino` wallet, funded by transfer |
| D4 | The reserve | `casino_reserve`, separate from `house_reserve` |
| D5 | Can the reserve go negative | No; the bet is refused up front |
| D6 | Demo chips | A balance separate from demo trading |
| D7 | Referral, levels, challenges | Nothing from the casino |
| D8 | Rounding | To the nearest value |
| D9 | Demo eligibility | Age confirmation and connection-country blocking |
| D10 | Seed protection | Encryption with Supabase Vault |
| D11 | Suspicion flags | Alert only |
| D12 | Manual cash-out in Crown Rise | Not in the first version |
| D13 | Game names | The proposed names: Crown Roll, Crown Rise, Royal Wheel |
| D14 | Publishing return changes | Yes |
| D15 | Where the games come from | Built in-house, with no outside game provider. To revisit after a licence if the owner wants complex games |
| D16 | Testing the rates | A simulation in 5c-1 with a report for the owner, then demo play data, before any real money |
| D17 | The staging acceptance checklist (2026-12-22) | Cancelled by the owner. Acceptance is the automated tests and CI only. No e2e test covers real money switched on; turning the switch on stays the owner's decision |

### 14.4 Questions for the lawyer
| Code | Question |
| --- | --- |
| L1 | Does a real-money casino need a licence? Where, and on what terms? |
| L2 | Allowed and blocked countries. |
| L3 | The minimum age. |
| L4 | The highest allowed house edge, that is the minimum return to player. |
| L5 | The texts for the terms, disclosures and responsible play, and the help organizations. |
| L6 | Does the demo need an age gate or other restrictions? |
| L7 | Do the providers' terms allow the casino, real and demo? |
| L8 | Is a separate brand, domain or legal entity for the casino required or advisable? |
| L9 | How long round records and seeds must be kept. |
| L10 | AML thresholds and monitoring specific to the casino, and reporting duties. |
| L11 | May the casino reserve sit in the same vault, kept apart in the ledger only? |

---

## 15. Build parts

Each part is approved on its own, on its own branch and pull request. Nothing is merged without the owner's approval, and real money is never switched on.

| Part | What it builds | Tests | Model (`CLAUDE.md` §0c) |
| --- | --- | --- | --- |
| 5c-0 | This document and its English copy | — | Opus |
| 5c-1 | Settings, permissions and switches; seeds; outcome functions; a TypeScript verifier; a rate-simulation report for the owner. No money moves; the real ledger accounts come with 5c-5 | pgTAP for permissions and seed secrecy; fixed vectors matching SQL and TS; randomness uniformity; theoretical return = 1 − E; a large simulation | Opus |
| 5c-2 | Crown Roll in demo: chips, betting, history, verification page and UI | pgTAP for the invariants; Playwright in Arabic and English, mobile and desktop | Opus for SQL, Sonnet for the UI with Opus review |
| 5c-3 | Crown Rise and Royal Wheel in demo | As above, plus a simulation for each wheel table | As above |
| 5c-4 | Responsible play and eligibility | pgTAP: no raise before the waiting period, no lifting a self-exclusion; e2e | Opus, Sonnet for the UI |
| 5c-5 | The real path, switched off, in three parts: 5c-5a database and money, 5c-5b admin oversight, 5c-5c player screens (updated D1) | Full pgTAP: zero sums, nothing negative, refusal above the reserve, concurrency, idempotency | Opus |
| 5c-6 | The admin panel | pgTAP for permissions and audit; e2e | Opus for SQL, Sonnet for the UI |
| 5c-7 | Acceptance: full CI and a return-simulation report. The owner cancelled the written staging walkthrough (D17) | — | Opus |
