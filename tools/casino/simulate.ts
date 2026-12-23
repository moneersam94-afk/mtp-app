/**
 * The casino rate simulation for the owner (docs/rules/casino.md, decision D16).
 *
 *   pnpm casino:simulate        writes docs/casino/simulation-5c-1.md
 *
 * Every round is drawn exactly as the server will draw it (src/lib/casino/fair.ts), from fixed
 * seeds, so the report is the same on every run. The statistics use plain numbers: this is a
 * report, not money, and nothing here is booked anywhere.
 */
import { createHmac } from 'node:crypto';
import { writeFileSync } from 'node:fs';

import { drawFromHmac, riseWins, rollResult, wheelSegment } from '../../src/lib/casino/fair.ts';

const EDGE = '5'; // C1
const RTP = 0.95;
const MAX_PAYOUT_SHARE = 0.01; // C4: 1% of the reserve
const ROUNDS = 1_000_000;

function* draws(label: string, count: number) {
  const serverSeed = createHmac('sha256', 'casino-simulation').update(label).digest('hex');
  for (let nonce = 0; nonce < count; nonce++) {
    yield drawFromHmac(
      createHmac('sha256', serverSeed).update(`simulation:${nonce}`).digest('hex'),
    );
  }
}

type Game = { name: string; chance: number; multiplier: number; wins: (d: bigint) => boolean };

// Crown Roll: a win is a result under the chance, in hundredths. Multiplier = 95 / chance.
const roll = (chance: number): Game => ({
  name: `رمية التاج، فرصة ${chance}%`,
  chance: chance / 100,
  multiplier: 95 / chance,
  wins: (d) => rollResult(d) < Math.round(chance * 100),
});
const rise = (target: string): Game => ({
  name: `صعود التاج، الهدف ${target}×`,
  chance: RTP / Number(target),
  multiplier: Number(target),
  wins: (d) => riseWins(d, EDGE, target),
});
// Royal Wheel, the default table: 5 segments, two winning at 2.375×.
const WHEEL = [0, 2.375, 0, 2.375, 0];
const wheel: Game = {
  name: 'عجلة المملكة، الجدول الافتراضي',
  chance: 0.4,
  multiplier: 2.375,
  wins: (d) => (WHEEL[wheelSegment(d, WHEEL.length)] ?? 0) > 0,
};

const games = [
  roll(1.9),
  roll(10),
  roll(40),
  roll(50),
  roll(90),
  rise('1.5'),
  rise('2.375'),
  rise('10'),
  rise('50'),
  wheel,
];

const fmt = (x: number, digits = 2) => x.toFixed(digits);

function gameRows() {
  const rows: string[] = [];
  for (const game of games) {
    let wins = 0;
    for (const d of draws(game.name, ROUNDS)) if (game.wins(d)) wins++;
    const rtp = (wins * game.multiplier) / ROUNDS;
    // The 95% interval of the return over this many rounds of 1 USDT.
    const spread = 1.96 * game.multiplier * Math.sqrt((game.chance * (1 - game.chance)) / ROUNDS);
    rows.push(
      `| ${game.name} | ${fmt(game.multiplier, 3)}× | ${fmt(game.chance * 100)}% | ${fmt((wins / ROUNDS) * 100)}% | 95.00% | ${fmt(rtp * 100)}% | ±${fmt(spread * 100)}% |`,
    );
  }
  return rows;
}

// The reserve under the heaviest load: every bet is the largest the 1% cap allows. The owner
// keeps the reserve at 10,000 (each day starts there), so every day is a fresh test.
function reserveRows() {
  const rows: string[] = [];
  const start = 10_000;
  const money = (x: number) => Math.round(x).toLocaleString('en-US');
  for (const [label, game, perDay] of [
    ['فرصة 40%، 1,000 رهان يوميًا', roll(40), 1_000],
    ['فرصة 40%، 10,000 رهان يوميًا', roll(40), 10_000],
    ['مضاعف 50×، 1,000 رهان يوميًا', roll(1.9), 1_000],
    ['مضاعف 50×، 10,000 رهان يوميًا', roll(1.9), 10_000],
  ] as const) {
    let worstDay = 0;
    let worstResult = Infinity;
    let alerts = 0;
    let pauses = 0;
    let losingDays = 0;
    let total = 0;
    const source = draws(label, perDay * 365);
    for (let day = 0; day < 365; day++) {
      let reserve = start;
      let dayLow = start;
      for (let i = 0; i < perDay; i++) {
        // Players bet the day's largest amount; after losses the cap makes it smaller.
        const bet = (Math.min(reserve, start) * MAX_PAYOUT_SHARE) / game.multiplier;
        reserve += game.wins(source.next().value as bigint) ? -bet * (game.multiplier - 1) : bet;
        dayLow = Math.min(dayLow, reserve);
      }
      const drop = (start - dayLow) / start;
      worstDay = Math.max(worstDay, drop);
      worstResult = Math.min(worstResult, reserve - start);
      if (drop >= 0.1) alerts++;
      if (drop >= 0.2) pauses++;
      if (reserve < start) losingDays++;
      total += reserve - start;
    }
    rows.push(
      `| ${label} | ${money(total / 365)} | ${losingDays} | ${money(worstResult)} | ${fmt(worstDay * 100, 1)}% | ${alerts} | ${pauses} |`,
    );
  }
  return rows;
}

const report = `# تقرير محاكاة نسب الكازينو (الجزء 5c-1)

ولّدته الأداة \`tools/casino/simulate.ts\` (الأمر \`pnpm casino:simulate\`). كل جولة محسوبة بنفس معادلة الخادم ومن بذور ثابتة، فالنتيجة نفسها في كل تشغيل. القيم المعتمدة: ميزة البيت 5%، أقصى مضاعف 50×، أقصى دفع للرهان 1% من الاحتياطي.

## 1. العائد الفعلي لكل لعبة (${ROUNDS.toLocaleString('en-US')} جولة لكل سطر)

| اللعبة والاختيار | المضاعف | فرصة الفوز النظرية | الفوز الفعلي | العائد النظري | العائد الفعلي | هامش الصدفة الطبيعي (95%) |
| --- | --- | --- | --- | --- | --- | --- |
${gameRows().join('\n')}

العائد النظري 95% بالضبط في كل لعبة وكل اختيار، وأثبتته اختبارات الحساب الدقيق على كل القيم الممكنة (2^52 قيمة). العائد الفعلي يقع داخل هامش الصدفة. الهامش أكبر في المضاعفات العالية لأن الفوز فيها نادر.

## 2. الاحتياطي تحت أسوأ ضغط: كل رهان بأقصى حد مسموح

افتراضات للتوضيح: احتياطي 10,000 USDT في بداية كل يوم، ولمدة 365 يومًا. كل رهان بأقصى ما يسمح به حد 1% من الاحتياطي في لحظته: حوالي 42 USDT على فرصة 40%، و2 USDT على مضاعف 50×. هذا ضغط أشد بكثير من اللعب العادي.

| الحالة | متوسط ربح البيت في اليوم | أيام خاسرة من 365 | أسوأ نتيجة يوم | أسوأ هبوط خلال يوم | أيام فيها تنبيه (10%) | أيام فيها إيقاف (20%) |
| --- | --- | --- | --- | --- | --- | --- |
${reserveRows().join('\n')}

- **لا يُستنزف الاحتياطي أبدًا.** الحد 1% يصغّر الرهانات تلقائيًا كلما نقص الاحتياطي.
- **البيت رابح في المجموع في كل الحالات،** وربحه قريب من 5% من مجموع المراهنات.
- **"أسوأ هبوط خلال يوم" يُقاس من أدنى نقطة في اليوم،** حتى لو انتهى اليوم رابحًا. لذلك قد يحدث إيقاف في يوم ينتهي بربح.
- **تحت هذا الضغط مع احتياطي 10,000، يعمل الإيقاف التلقائي (20%) من 4 إلى 12 يومًا في السنة.** كل إيقاف يحتاج مراجعتك لإعادة التشغيل. إن أردت إيقافات أقل: احتياطي أكبر، أو حد دفع أقل من 1%، أو نسبة إيقاف أعلى. القرار لك بعد تجربة الديمو.

## 3. ما لا يقيسه هذا التقرير

- سلوك اللاعبين الحقيقيين ومدة لعبهم: نقيسها من بيانات الديمو (القرار D16).
- الأخطاء البرمجية والاختراق: تحمي منها الاختبارات والمطابقة اليومية وحماية البذور.
`;

writeFileSync(new URL('../../docs/casino/simulation-5c-1.md', import.meta.url), report);
process.stdout.write('Wrote docs/casino/simulation-5c-1.md\n');
