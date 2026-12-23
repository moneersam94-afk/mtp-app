# Personal trading with real money, the house as counterparty (step 5b): rules

> **Status:** version 1, **approved by the owner on 2026-12-11**. On that day the owner approved
> the outline and the twenty decisions, settled the engineering details D1–D4, and chose to add no
> other fee or limit that raises the house income for now. The numeric values are filled in from
> the admin panel (15.1). Legal review has not started; any change after it is recorded in a new
> version of this document.
>
> **Audience:** the owner, to make decisions, and the lawyer, to review. This is the spec the engine
> will later be built from. It is not the terms of use and not marketing copy. Nothing here goes to
> users before the lawyer's review.
>
> **Language:** this is an English copy for the lawyer. The Arabic file
> `docs/rules/counterparty-trading.md` is the reference. Where the two differ, the Arabic file
> prevails.

**The three conditions before any 5b code** (owner's decision, 2026-12-10), as of 2026-12-11:
1. ✅ The owner approved the `CLAUDE.md` update, and the wording is applied (section 12).
2. ✅ Values: the owner decided they are all filled in from the admin panel. Each is built as an
   empty setting; the feature stays closed until all are set and the owner switches it on.
3. ✅ The owner approved this document.

**Switching on real money** (owner's decision, 2026-12-11): by the owner's switch alone, not
conditional on the lawyer's answers. I had recommended keeping it locked until the lawyer answers
L1, L2 and L9. Switching on before that means operating without knowing the licence needed, the
banned countries or the client-money segregation rule (13.1).

**No value, limit, fee or legal text is invented here.** Markers:
- **[Owner: Vn]**: a value the owner has not given yet.
- **[Lawyer: Ln]**: a legal point.
- **[Owner decision: Dn]**: an engineering detail the owner settled on 2026-12-11.

All of them are listed in the final table.

---

## Conflicts the reader must know first

1. **With the product spec.** `docs/SPEC.md` (approved decisions) says "a professional demo
   account *instead of* personal trading with the real balance". The owner's decision of
   2026-12-06 to open personal trading with real money reverses that, so the spec needs an update
   too. The owner updates the spec.
2. **With `CLAUDE.md` §0b.** It says returns come only from real trading results the admin enters,
   and that platform income is the performance fee and the withdrawal fee only. In 5b the house
   wins when a user loses, and pays a user's profit from its reserve. That is a new income source
   and a **conflict of interest**. It needs explicit disclosure (section 10) and a §0b update
   (section 12).

---

## 1. Scope and definitions

### 1.1 What step 5b is
5b opens the "My trading" screen in the Real space (`/real/trading`). The screen was built in step
5a and is locked today with a "coming soon" badge.

Subscribers open leveraged positions on set instruments. In every position the counterparty is the
**house**:
- a user's profit is paid from the **house reserve**;
- a user's loss goes to the house.

No order is sent to any external market. In the industry this model is called a "B-book" or market
maker.

### 1.2 Definitions
| Term | Meaning |
| --- | --- |
| House | The owner acting as counterparty to users' positions. In the ledger it is the house reserve account. |
| House reserve | The owner's money set aside to pay users' profits in 5b. Funded from the owner's capital by a recorded transaction (7.3). |
| Position | A buy or sell on one instrument, with its own margin. |
| Margin | The amount a user locks from the available balance to open a position. It is the most the user can lose on that position. |
| Leverage | The multiple between position size and margin. Size = margin × leverage ÷ price. |
| Agreed price | The mean of the two sources' prices, when both are fresh and agree within the tolerance (3.3). |
| Spread | The gap between the buy and sell prices around the agreed price. Each side pays half. |
| Exposure | What the house loses if the price moves against it. Measured net per instrument (7.1). |
| Stop-out | The automatic close of a position when its loss reaches a set share of its margin. |
| Reduce-only | A mode that allows only what lowers the house's exposure. Closing always works. |

### 1.3 How it differs from managed trades
| | Managed trades (existing) | Personal trading (5b) |
| --- | --- | --- |
| Who decides the trade | The trader (admin) | The user |
| Source of the result | The real result the admin enters from a real trading account, with proof | Market prices from two independent sources, computed by the server |
| Counterparty | The real market, through the trader's account | The house |
| Platform income | A performance fee on profit only | Users' losses and the spread (no commission, no overnight fee at launch) |
| Conflict of interest | The platform earns when the subscriber earns | **The house earns when the user loses** |
| Referral | Shares of the performance fee | **None at all** (6.3) |

### 1.4 Real and demo stay fully separate
- Demo personal trading (step 9b) stays in its demo tables. It never reads or writes a real
  account. That does not change.
- 5b starts from 9b's rules (isolated margin, candle-based fills, pending orders), but in
  **separate real tables** and with real ledger accounts (section 8).
- Calculation code may be shared between the two engines. Tables, accounts and settings are never
  shared.
- 5b shows the Real space badge. 9b keeps its permanent "Demo" badge.
- No balance, position or statistic moves from demo to real, or back.

---

## 2. Eligibility

Required before the first real position (decision 1, option a):
1. **Approved KYC**, through the existing review flow.
2. **A short appropriateness test** that checks the user understands leverage, margin, stop-out and
   the conflict of interest. It can be built as an academy quiz (step 8b).
   - Content, pass mark and number of attempts: **[Lawyer with owner: L4]**.
3. **A risk acknowledgement**, accepted in the app.
   - The acknowledgement is recorded with the text version and the time.
   - After a material change to these rules, a new acknowledgement is required before any new
     position.
   - Text: **[Lawyer: L5]**.
4. **Country** on the allowed list: **[Lawyer: L2]**.
5. **Minimum age:** **[Lawyer: L3]**.

There is no minimum number of demo trades. Demo stays available and is suggested.

---

## 3. Instruments, trading hours, price source

### 3.1 Instruments
- At launch: **BTC/USDT and ETH/USDT only** (decision 2, option a). These are the only instruments
  with a price source.
- More instruments are added only when they have two independent sources, and only after this
  document is updated.
- Each instrument has its own settings (section 4) and stays closed until all of them are set.

### 3.2 Trading hours
- Crypto trades around the clock. Trading stops in three cases:
  - announced maintenance windows: **[Owner: V19]**;
  - when the two sources disagree (3.4);
  - in reduce-only mode or under the kill switch (section 7).
- All times are UTC and are shown in the user's local time.

### 3.3 Two price sources (decision 4, option a)
- **Source one:** Binance public prices (also the source of the 5a chart and the 9b engine).
- **Source two:** an independent exchange with a free public price, for example Coinbase or OKX.
  The owner picks it after we check that Supabase's servers can reach it: **[Owner: V17]**.
- **Execution price:** the mean of the two prices, on two conditions:
  1. each price is younger than the maximum age, **[Owner: V16]** seconds;
  2. the two prices differ by no more than the tolerance, **[Owner: V15]**%.
- No price ever comes from the browser. The browser chart is for display only, and the server
  reads its own price, as in 9b.
- Every execution stores each source's price and time, as evidence for disputes (section 9).
  Retention period: **[Lawyer: L8]**.

### 3.4 Stale prices, gaps, outages (decision 5, option a)
When a price is stale, or the two prices differ by more than the tolerance, or one source is down:
- **New positions** and pending-order fills stop.
- **A manual close** is allowed only at an agreed price. Without an agreed price, the close is
  refused with a clear message, and the user can retry.
- **Stop-loss, take-profit and stop-out** wait for an agreed price to return, then fill at the
  first agreed price under the gap rule (4.6).
- **A single source is never used alone.** That would open the door to manipulation.
- The owner is alerted about any outage longer than a set time, and every outage is logged.

> **A user risk to state plainly:** during an outage a user may be unable to close a position
> while the price moves against them. That is the price of never trusting one source. It must be
> disclosed (section 10) and covered in `docs/RUNBOOK.md`.

### 3.5 Protection against price manipulation
- No execution without two independent sources that agree, so moving one exchange's price is not
  enough.
- The maximum price age blocks latency arbitrage: trading against a stale server price while
  watching a faster feed elsewhere.
- The minute engine counts only candles that opened after the position opened or after its levels
  last changed, as in 9b. A level can never be met by a past price.
- Rule: a level counts as reached in a minute **only when both sources reached it in that
  minute**. The rule is symmetric: it applies to stop-loss, take-profit, stop-out and pending
  orders alike. **[Owner decision: D1]**
- Linked accounts are watched (13.2) with the device and identity signals of step 1.9d.

---

## 4. Orders and execution

### 4.1 Order types
- **Market order:** buy or sell at the agreed price when the server receives the request.
- **Pending orders:** limit and stop, as in 9b-2.
- **Stop-loss and take-profit:** optional. They can be changed or removed while the position is
  open. After any change, candles count again from that moment.
- **Full or partial close:** by percentage. The closed part takes its share of the margin and of
  the result. What stays open must still be a valid position.

### 4.2 Size and leverage (decision 8)
- The user enters a margin in USDT and a leverage. Size = margin × leverage ÷ price.
- Per instrument, all set by the owner:
  - maximum leverage: **[Owner: V1]**;
  - minimum margin per position: **[Owner: V3]**;
  - maximum margin per position: **[Owner: V4]**.
- Maximum leverage is the same at every level (decision 10, option a). A higher level does not
  unlock more leverage, because that would reward capital size with more risk.
- A legal leverage cap, if one applies, limits V1: **[Lawyer: L7]**.
- Maximum open positions plus pending orders per user: **[Owner: V7]**.
- Maximum total open margin per user: **[Owner: V9]**.

### 4.3 Opposite positions
A user may hold a buy and a sell on the same instrument at the same time. Each order is its own
position with its own margin, as in 9b.

### 4.4 Spread
- Each instrument has a spread as a percent of price: **[Owner: V2]**.
- Buy price = agreed price + half the spread. Sell price = agreed price − half the spread. A close
  takes the opposite side.
- The spread is part of the house's result. Its cost in dollars is shown before the user confirms
  (section 10).

### 4.5 Slippage (decision 7, option a)
- A market order fills at the agreed price when the server receives it, not at the price the
  screen showed.
- **Symmetric slippage:** if the price moved in the user's favour between display and execution,
  the user gets the better price; if it moved against the user, the worse one.
- **No "last look":** the house cannot hold or reject an order after seeing which way the price
  went.
- **Optional deviation limit:** the user may set the largest deviation they accept from the shown
  price; beyond it the whole order is refused. Default limit, or none: **[Owner: V20]**.

### 4.6 Fills on one-minute candles (decision 6, option a)
The same engine as 9b runs every minute, on the two sources:
- A level fills **at the level itself**.
- When one candle reaches both stop-loss and take-profit, the stop-loss counts first.
- When the price jumps past a stop (a gap), it fills at the candle's opening price, the worse one.
  The opening price is the mean of the two sources' opens. **[Owner decision: D1]**
- A limit fills at its level, or at the opening price when that is better. A stop fills at its
  level, or at the opening price when that is worse. This is the 9b-2 rule.

> **Who bears what:** filling at the level favours the user, and the house bears any gap inside a
> minute. The house also bears any loss beyond a user's margin (5.3). A per-second worker was not
> chosen, because it needs an always-on host and adds cost. It can be added later.

### 4.7 Pending orders
- An order locks its margin from the moment it is placed. The margin comes back whole on cancel or
  expiry.
- Order lifetime in days, or until cancelled: **[Owner: V8]**.
- A pending order does not fill while the sources disagree, or in reduce-only mode if it would
  raise the exposure.
- When the kill switch is turned on, pending orders are cancelled, their margin is returned and the
  user is notified (7.5).

### 4.8 Idempotency and transactions
- Every user request and every engine event has a unique idempotency key, so a resend does nothing
  (`CLAUDE.md` §3.5).
- Every money operation runs inside a database function, in one transaction. The browser never
  computes a balance or a result as the source of truth.

---

## 5. Margin and stop-out

### 5.1 Isolated margin
Each position has its own margin. A loss on one position never touches another. There is no shared
margin.

### 5.2 Margin call and stop-out (decision 9)
- **Margin call:** when a position's loss reaches the warning level of its margin, the user is
  notified. Level: **[Owner: V6]**.
- **Stop-out:** when what is left of the margin falls to the stop-out level or below, the position
  closes automatically, as in 9b. Level: **[Owner: V5]**.
- The stop-out price is computed at opening. It is shown before the user confirms and for as long
  as the position is open.

### 5.3 No negative balance, ever (fixed, not a choice)
- **A user can never lose more than a position's margin**, whatever the gap.
- Anything beyond the margin is borne by the house: it receives the margin only.
- Nothing is taken from the available balance or from another position to cover a loss.

---

## 6. Fees and referral

### 6.1 Commission (decision 11, option a)
No commission on opening or closing. The spread is the only cost of trading.

### 6.2 Overnight fee (decision 12, option a)
- No overnight fee at launch.
- If the owner adds one later, it applies to new positions only, after advance notice and an update
  of this document.

### 6.3 Referral (decision 13, option a)
**No referral share comes from 5b at all.** Two reasons:
- A share of the house result would pay referrers when the people they invited lose. That works
  directly against the user.
- A share of a commission, if one is added later, would reward trading volume and push people to
  overtrade.

No performance fee and no welcome discount apply to 5b either. They belong to managed trades only.

### 6.4 Withdrawals
A user's profit goes to the available balance and is withdrawn under the existing rules: KYC, TOTP,
email confirmation, withdrawal fee and limits.

---

## 7. House risk limits, reserve, kill switch

### 7.1 Measuring exposure (decision 15, option a)
- **Net exposure per instrument** = (total open buy size − total open sell size, across all users)
  × agreed price.
- **Cap per instrument:** **[Owner: V10]**.
- **Total exposure cap:** **[Owner: V11]**.
- Both caps are tied to the reserve (7.3).
- **Owner decision, 2026-12-21.** Only a position that reduces net exposure may bypass exposure caps. Every opening, including pending fills in reduce-only mode, must pass the solvency check. Reserve shortfalls never block closing.
- Pending orders count when they fill, not when they are placed.

### 7.2 Per-user limits
- Maximum total open margin: **V9**.
- Maximum positions and orders: **V7**.
- Per-position limits: **V3 and V4**.
- All of them are the same at every level.

### 7.3 Reserve (decision 14, option a)
- **A separate ledger account** named `house_reserve` (section 8).
- Funded only from the owner's capital (`owner_capital`) by a recorded transaction, with a reason,
  an idempotency key and an audit entry.
- Starting amount: **[Owner: V12]**.
- **Users' profits are paid from the reserve only.** Other users' balances or deposits are never
  used to pay anyone's profit.
- **Solvency check before every opening:** compute the house's worst-case loss on all open
  positions plus the new one, if the price moved against the house by the stress move.
  - Stress move: **[Owner: V14]**.
  - If the worst-case loss exceeds the free reserve, the new position is refused.
  - Free reserve = reserve − users' net unrealised profit.
- **Taking out a surplus:** the owner moves a surplus to `owner_capital` by a recorded transaction,
  only if the solvency check still passes afterwards. **[Owner decision: D4]**
- **Where the reserve sits on chain:** in the same vault (`custody:self`), with house money and
  user money separated in the ledger only. **[Owner decision: D3]**
  - I had recommended a separate wallet, because physical separation is clearer. The owner chose
    the same vault because it is simpler to run: no on-chain transfers and no network fees to fund
    the reserve.
  - The cost: the funds are physically mixed, and protection rests on the ledger separation and the
    daily segregation check (8.4).
  - **This decision depends on the lawyer (L9).** If client money must be segregated, the reserve
    moves to a separate wallet before launch.

### 7.4 Near and at a limit (decision 16, option a)
| State | What happens |
| --- | --- |
| A cap or the free reserve reaches its warning threshold (**V13**) | Immediate alert to the owner. Trading continues. |
| An exposure cap is reached, or a new position fails the solvency check | Automatic **reduce-only**, for that instrument or overall: no opening that raises exposure. Closing, stop-loss, take-profit and stop-out always work. |
| The reserve goes negative, or exposure ends up over a cap (for example after a gap) | The **5b kill switch** turns on automatically, the owner is alerted at once, and the owner must top up the reserve from `owner_capital`. |

> **A close never fails for lack of reserve.** If it did, a user would be stuck in a winning
> position. The close is booked even if the reserve goes negative, and the kill switch turns on.
>
> **A real risk to state:** a negative reserve means the users' booked profits are not covered by
> the house's money. If the owner does not top it up, the USDT actually in the vault is the users'
> own money. That is the insolvency risk (13.1), and the daily reconciliation shows it (8.4).

### 7.5 Kill switch (decision 17, option a)
- **5b has its own switch.** The global `risk.kill_switch` also stops 5b.
- When it is on:
  - no new positions;
  - pending orders are cancelled and their margin returned;
  - closes, stop-loss, take-profit and stop-out continue;
  - withdrawals continue.
- Turning it on or off needs a fresh TOTP and is written to the audit log with a reason.
- The global maintenance mode shows its banner; closing and withdrawals stay available.

---

## 8. Ledger accounts and money flow

Description only, no SQL. Every movement is a set of entries summing to zero inside one ledger
transaction (`CLAUDE.md` §3.1). Amounts in USDT, 6 decimals.

### 8.1 New accounts
| Account | Kind | Per | Purpose |
| --- | --- | --- | --- |
| `in_positions` | liability (user balance) | each user | Margin of open positions and pending orders. Separate from `in_trades`, which holds managed trades. |
| `house_reserve` | earmarked equity | platform | The house reserve: users' profits are paid from it, users' losses go to it. |

Existing accounts involved: `available`, `owner_capital`, `custody:self` (the same vault, see D3),
`rounding`.

`in_positions` counts toward level capital at opening value, not at floating profit or loss
(section 11).

### 8.2 New transaction types
Each type needs a ledger category. Proposed new categories: `position` for locking and returning
margin, `position_result` for results, `house` for funding the reserve and taking out a surplus.
The 5b code will add them to the category list.

### 8.3 How each event is booked
| Event | Entries |
| --- | --- |
| Open a position or place a pending order | The margin moves from the user's `available` to the user's `in_positions`. |
| Cancel or expire a pending order | The whole margin moves from `in_positions` back to `available`. |
| A pending order fills | No money moves (the margin is already locked). Only the order's state changes. |
| Close in profit P | The margin moves from `in_positions` to `available`, and P moves from `house_reserve` to `available`. |
| Close in loss L (L at most the margin) | (margin − L) moves from `in_positions` to `available`, and L moves from `in_positions` to `house_reserve`. |
| Stop-out | As a loss close, with L capped at the margin. Nothing is booked for what lies beyond the margin: the house simply does not receive it. |
| Partial close | The same, for the closed share of the margin and its result. |
| Fund the reserve | From `owner_capital` to `house_reserve`. When the money comes from outside, the capital deposit is booked first into the asset account `custody:self`. |
| Take out a reserve surplus | From `house_reserve` to `owner_capital`, subject to the solvency check. |
| Fees | None at launch. The spread is inside the fill price, so it is part of P or L, not a separate entry. |
| Correction | A `correction` transaction that points to the original, with its reason (section 9). |

**Rounding:** as in 9b, profit and loss are rounded **down** to 6 decimals and never in the
user's favour: a profit rounds to less, a loss to more. The house pays or receives the same rounded
amount, so no remainder is left in the ledger. **[Owner decision: D2]**
- This is a small systematic edge for the house, under 0.000001 USDT per close. I had recommended
  rounding to nearest because it is neutral. The rule is disclosed in the terms (section 10).
- It gets a test, per `CLAUDE.md` §3.4.

**Invariants tested after every money test** (`CLAUDE.md` §7):
- every transaction sums to zero;
- `in_positions` equals the margins of open positions plus pending orders;
- no user's `available` goes negative;
- no position loses more than its margin.

### 8.4 Effect on daily reconciliation
- The reconciliation equation keeps its form: the ledger balances of the asset accounts
  (`custody:self`, which holds the reserve, `trading_account` and `payout_wallet`) must equal the real on-chain balances the admin enters.
- **A new line in the report: unrealised exposure.**
  - The users' net unrealised profit at the agreed price, which is what the house would pay if
    everything closed now.
  - It is compared with `house_reserve`.
  - If it is larger, or the reserve is negative, the admin is alerted.
- **Segregation check:** the asset accounts must be at least the total of user balances
  (`available`, `in_trades`, `in_positions`, `pending_withdrawal`, `pending_rewards`). If they are
  lower, users' money is covering the house's obligations, and an urgent alert goes out.

---

## 9. Errors and disputes

### 9.1 A wrong price (decision 18, option a)
- Execution needs two sources that agree, so a wrong price can only happen when both sources were
  wrong together.
- **A correction is made only when:**
  1. both sources are proven wrong, using independent market sources for the same moment; and
  2. the correction falls within the time limit: **[Owner: V18, limited by Lawyer: L12]**.
- **Corrections are symmetric:** they apply whether the error hurt the user or the house. A user's
  profit is never cancelled as an "error" except under the same rule that would give back a user's
  loss.
- **Form:** a recorded `correction` transaction that points to the original, with the reason and
  the evidence. **The original transaction is never edited or deleted** (`CLAUDE.md` §3.7).
- The user is notified with the evidence and can contest it through support.

> **An abusive practice we will not use:** some brokers cancel only winning trades as "price
> errors". That destroys trust and draws regulators.

### 9.2 A system error
- **The engine runs late** (a missed minute, for example): when it resumes it checks the missed
  candles in order, so levels fill at the level as if it had not been late. The house bears the
  difference.
- **A code error produces a wrong result:** it is corrected by a recorded transaction under the
  rules of 9.1, and the user is notified.
- **Any error that touches money:** the 5b kill switch is turned on until the cause is understood.
- Each case goes into `docs/RUNBOOK.md`, under the existing "wrong trade result" entry, with a new
  5b entry.

### 9.3 Audit log
Written to `audit_log` (append-only, no update or delete):
- every change to a 5b setting;
- turning the kill switch on or off;
- funding the reserve and taking out a surplus;
- every correction.

Engine events (open, close, stop-out, order fill) are kept in the position tables with both
sources' prices and times. Their results are written once and never changed.

### 9.4 Dispute flow (decision 19)
- Disputes go through support tickets (step 10c, planned, not built yet), under a new category:
  **"personal trading dispute"**.
- The user attaches the position. The admin answers with the stored record: both sources' prices
  and times, the candles the engine checked, the fill price and how it was computed.
- A proven error is corrected by a recorded transaction (9.1). Otherwise the dispute is closed with
  the evidence.
- Response-time target: the support target, not yet set by the owner (in the 10c plan).

---

## 10. Disclosure to users (decision 20, option a)

All texts: **[Lawyer: L5]**. Below is **what** must be disclosed, not the wording.

1. **Conflict of interest:** the platform is the counterparty to every position. It earns when the
   user loses, and pays from its reserve when the user wins. This appears:
   - on the acknowledgement screen;
   - on a public rules page;
   - as a fixed line on the "My trading" screen.
2. **Risk warning:** leveraged trading can lose the whole margin quickly; past results guarantee
   nothing; there are no guaranteed profits.
3. **Leverage warning:** before every confirmation the user sees:
   - the real position size;
   - the maximum loss, which is the margin;
   - the stop-out price;
   - the spread cost in dollars.
4. **Share of losing accounts:** published regularly on the public results page, computed from the
   ledger. Frequency: **[Owner: V21]**.
5. **Outage risk:** closing may be impossible while the sources disagree (3.4).
6. **Insolvency risk:** users' profits are paid from a limited house reserve, with the limits and
   stops explained (section 7).
7. **Correction rules** (9.1) and how to dispute (9.4).
8. **Rounding direction:** a profit rounds down and a loss rounds up at the sixth decimal (D2).
9. **Where house money sits:** the reserve is in the same vault as user balances, separated in the
   ledger only (D3), unless the lawyer requires otherwise.

---

## 11. Relation to the rest of the system (decision 3, option a)

| Part | Do 5b positions count? |
| --- | --- |
| Level capital | Yes: `in_positions` margin at opening value, so opening a position does not drop the level. Floating profit or loss does not count. |
| Weekly trade quota | No: the quota is for managed trades only. |
| "Active member" (team ranks) | No: still "joined a real managed trade in the last 30 days". |
| Challenges | No: challenge tasks do not count 5b positions. |
| Referral, performance fee, welcome discount | No (section 6). |
| Risk limits of managed trades | Separate: 5b has its own caps and solvency check (section 7). The global kill switch stops both. |
| Demo 9b | Fully separate (1.4). |

---

## 12. The `CLAUDE.md` update

**The owner approved this wording on 2026-12-11, and it is applied to `CLAUDE.md`.** One
difference: the "Platform income" line keeps "No fee on managed-trade losses", so the existing
safeguard for managed trades is not lost.

### 12.1 Add to §0b (after "Platform income")
```
- **Personal trading (house as counterparty, step 5b):** subscribers may also open their own
  leveraged positions with real money on the "My trading" screen. The house (the owner) is the
  counterparty: a user's profit is paid only from the house reserve, a user's loss goes to the
  house reserve, and no order reaches an external market. This is a conflict of interest and is
  disclosed before the first position and on the trading screen. Returns here come only from
  market prices agreed by two independent sources, never from other users' deposits. A user can
  never lose more than a position's margin. No referral share, performance fee or welcome
  discount applies to personal trading. The full rules are in
  `docs/rules/counterparty-trading.md` (Arabic, the reference) and its English copy.
```
And change "Platform income" to:
```
- **Platform income:** a performance fee on profitable managed trades only, a withdrawal fee,
  and the house result of personal trading (users' losses and the spread, less users' profits).
```

### 12.2 Add to §3 (accounts)
```
Per user also `in_positions` (margin of open personal positions and pending orders). Platform also
`house_reserve`, funded only from `owner_capital` by a recorded transaction; users' profits in
personal trading are paid only from it.
```

### 12.3 New subsection in §4, after "Demo"
```
**Personal trading (house as counterparty)**
- Rules: `docs/rules/counterparty-trading.md`. Every value there is an admin setting, empty until
  set; the feature stays closed until all of them exist and the owner switches it on.
- Eligibility: approved KYC, an appropriateness test and a recorded risk acknowledgement.
- Prices: two independent sources that must be fresh and agree; no execution on one source; never
  a browser price. Same one-minute candle engine as demo, levels filled at the level, both sources
  must reach a level.
- Isolated margin per position, stop-out per position, no negative balance ever.
- No commission and no overnight fee at launch; spread only.
- House limits: net exposure cap per instrument, total cap, per-user caps, a solvency check against
  the house reserve before every opening, automatic reduce-only at a limit, its own kill switch
  (the global kill switch also stops it). Closing always works.
- Corrections are symmetric, time-limited, recorded transactions with evidence; never edits.
- Real and demo stay fully separate: own tables, own ledger accounts.
```

### 12.4 Add to §9 (Do not)
```
- Do not pay a personal-trading profit from anything but the house reserve, cancel only winning
  trades as "errors", give referral shares from personal trading, or raise leverage by level.
```

### 12.5 The product spec
The owner needs to update `docs/SPEC.md`: the decision "a professional demo account instead of
personal trading with the real balance", and the compliance section.

---

## 13. Risk register

### 13.1 Risks to users
| Risk | What reduces it | What remains |
| --- | --- | --- |
| Leverage loses the margin fast; most retail traders usually lose | Appropriateness test, acknowledgement, disclosure, published share of losing accounts, isolated margin | The losses themselves are real and expected for many |
| Conflict of interest: the house earns from their losses | Disclosure, two-source prices, symmetric slippage, no last look, symmetric corrections, stored evidence | The incentive is built into the model |
| House insolvency: the reserve cannot pay profits | Solvency check, caps, reduce-only, kill switch, daily reconciliation | If the owner does not top up the reserve, booked profits are not covered |
| House money and user money in one vault | Ledger separation, daily segregation check | The owner chose the same vault (D3), so the funds stay physically mixed until the lawyer answers L9 |
| No close possible during a source outage | Disclosure, fill at the first agreed price, alerts | Price moves against the user during the outage |
| Everything rests on the owner alone (one key, one reserve) | Emergency role in `CLAUDE.md` §4b, `RUNBOOK` procedures | Key-person risk |
| Sudden regulatory shutdown freezes funds | Legal review before launch | Depends on L1 and L2 |

### 13.2 Risks to the house
| Risk | What reduces it |
| --- | --- |
| A large price move with concentrated one-sided net exposure | Net cap per instrument, total cap, solvency check with stress move V14 |
| A gap beyond the margin: the house receives the margin only | Leverage cap V1, cap V10 |
| **Negative-balance-protection arbitrage:** two linked accounts take opposite positions at high leverage; on a gap one loss is capped at its margin while the other wins in full | Device, identity and withdrawal-address signals (1.9b, 1.9d), linked-account review, leverage cap |
| Latency arbitrage (stale server price) | Maximum price age V16, two sources |
| A code bug pays wrong amounts | Mandatory money tests (`CLAUDE.md` §7), invariants, kill switch, recorded corrections |
| Hosting and infrastructure terms ban unlicensed financial activity | Lawyer question L1, provider terms review, `CLAUDE.md` §4c |

---

## 14. Questions for the lawyer

1. **Licensing (L1):** is offering leveraged crypto positions, with the platform as counterparty, a
   licensed activity in the country of operation and in the users' countries? In what capacity:
   CFD provider, market maker, derivatives dealer? Could it be classed as gambling? Which licence
   is needed?
2. **Countries (L2):** which countries ban or restrict crypto derivatives for retail clients?
   Known references for the lawyer to check:
   - the UK FCA has banned the sale of crypto derivatives to retail consumers since 2021;
   - in the EU, ESMA's retail CFD measures include a low leverage cap for crypto, negative balance
     protection, a margin close-out rule and a warning with the share of losing accounts;
   - in the United States, CFDs are not available to retail clients.

   Needed: the final allowed-country list.
3. **Leverage (L7):** is there a legal cap that limits V1 in the allowed countries?
4. **Client money segregation (L9):** may the house reserve sit in the same vault as user balances,
   or must it be in a separate wallet or account? Is a guarantee or minimum capital required?
5. **Disclosures (L5):** the mandatory texts: conflict of interest, risk warning, leverage warning,
   share of losing accounts and how it is computed and published.
6. **Appropriateness and age (L3, L4):** requirements for the appropriateness test, what happens to
   someone who fails it, and the minimum age.
7. **Incentives (L10):** some regulators ban bonuses and incentives tied to leveraged products. Is
   it a problem that referral, challenges and competitions exist on the same platform, even though
   they do not count 5b?
8. **AML (L11):** trading-specific thresholds and monitoring, such as opposite trades between
   linked accounts used to move money, and reporting duties.
9. **Correction policy (L12):** is a symmetric, time-limited correction enforceable and fair in the
   terms? What time limit is acceptable?
10. **Record keeping (L8):** how long to keep orders, prices, acknowledgements and tickets.
11. **Terms (L6):** terms of use for 5b, and what happens to open positions if the platform closes
    or is stopped by a regulator.
12. **Providers:** do the terms of Vercel, Supabase, Cloudflare and Resend allow this activity in
    the capacity the lawyer determines?

---

## 15. Final table of open values

### 15.1 Owner, set in the admin panel

Owner's decision, 2026-12-11: every value here is an admin-panel setting, empty until set, with
every change written to the audit log. The feature stays closed until all are set and the owner
switches it on.
- **V12** is not a typed setting: the reserve is funded from the panel by a recorded transaction
  from `owner_capital`.
- **V17** is picked in the panel among the sources that have code.

| Code | Value | Section |
| --- | --- | --- |
| V1 | Maximum leverage per instrument | 4.2 |
| V2 | Spread per instrument (% of price) | 4.4 |
| V3 | Minimum margin per position, per instrument | 4.2 |
| V4 | Maximum margin per position, per instrument | 4.2 |
| V5 | Stop-out level (% of margin left) | 5.2 |
| V6 | Margin-call level | 5.2 |
| V7 | Maximum open positions plus pending orders per user | 4.2 |
| V8 | Pending-order lifetime (days, or until cancelled) | 4.7 |
| V9 | Maximum total open margin per user | 4.2 |
| V10 | Net exposure cap per instrument | 7.1 |
| V11 | Total exposure cap | 7.1 |
| V12 | Starting house reserve | 7.3 |
| V13 | Warning threshold before caps and reserve | 7.4 |
| V14 | Stress move for the solvency check | 7.3 |
| V15 | Source agreement tolerance (%) | 3.3 |
| V16 | Maximum price age (seconds) | 3.3 |
| V17 | Second price source (after a reachability check) | 3.3 |
| V18 | Time limit for correcting a wrong price | 9.1 |
| V19 | Maintenance windows | 3.2 |
| V20 | Default slippage deviation limit, or none | 4.5 |
| V21 | How often the share of losing accounts is published | 10 |

### 15.2 Engineering details the owner settled on 2026-12-11
| Code | Decision | Section |
| --- | --- | --- |
| D1 | A level counts as reached only when both sources reached it in the same minute; the gap price is the mean of the two opens | 3.5, 4.6 |
| D2 | Round down against the user at the sixth decimal, as in 9b, and disclose it | 8.3, 10 |
| D3 | The reserve in the same vault, separated in the ledger only, subject to the lawyer (L9) | 7.3 |
| D4 | The house result is read from transaction categories in one account, `house_reserve`; a surplus moves to `owner_capital` by a recorded transaction only if the solvency check passes | 7.3, 8 |

### 15.3 Lawyer
| Code | Question | Section |
| --- | --- | --- |
| L1 | Licence, its type, the country of operation | 14 |
| L2 | Allowed and banned countries | 2, 14 |
| L3 | Minimum age | 2 |
| L4 | Appropriateness test content and criteria (with the owner) | 2 |
| L5 | Acknowledgement and disclosure texts | 2, 10 |
| L6 | 5b terms of use | 14 |
| L7 | Legal leverage cap, if any | 4.2 |
| L8 | Record retention period | 3.3, 14 |
| L9 | Segregating client money from the reserve | 7.3 |
| L10 | Incentive restrictions for leveraged products | 14 |
| L11 | Trading-specific AML requirements | 14 |
| L12 | Enforceability and time limit of the correction policy | 9.1 |

### 15.4 Decisions the owner approved on 2026-12-11
1. Eligibility: KYC, an appropriateness test, an acknowledgement.
2. Instruments: BTC/USDT and ETH/USDT only.
3. Relation to the system: margin counts toward level capital at opening value; no quota, no
   active member, no challenges.
4. Two sources: Binance and a second free exchange; fills at the mean.
5. On disagreement: opening stops; closing only at an agreed price; levels wait.
6. Minute engine as in demo; fills at the level.
7. Symmetric slippage, no last look, optional deviation limit.
8. Margin × leverage, isolated margin, opposite positions allowed, pending orders lock margin.
9. Stop-out per position with a margin call; no negative balance.
10. Same leverage at every level.
11. No commission; spread only.
12. No overnight fee at launch.
13. No referral shares from 5b.
14. A separate reserve funded from the owner's capital; a solvency check before every opening.
15. Net exposure per instrument plus a total cap; reducing is always allowed.
16. Alert, then automatic reduce-only, then stop.
17. Its own kill switch; the global one stops it too.
18. Symmetric, time-limited corrections with evidence.
19. Disputes through support tickets, with price evidence.
20. A conflict-of-interest statement and a published share of losing accounts.

The same day: no extra fee or limit that raises the house income for now (no overnight fee, no
commission, no minimum holding time, no hedging). D1–D4 as in table 15.2.
