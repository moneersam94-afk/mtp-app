// The wallet window (task 1.3c). It talks only to the wallet tool on this computer (app.ts),
// with the token of this run. The seed is read from its field once, sent to the tool for that
// one operation, and the field is cleared at once. Nothing here is stored but the language.

const token = (() => {
  const fromAddress = location.hash.slice(1);
  if (fromAddress) {
    sessionStorage.setItem('walletToken', fromAddress);
    history.replaceState(null, '', '/');
  }
  return sessionStorage.getItem('walletToken') ?? '';
})();

let messages = { ar: {}, en: {}, errors: [] };
let lang = localStorage.getItem('walletLang') === 'en' ? 'en' : 'ar';
let config = { configured: false };
let current = 'status';
let running = false;

const t = (key, params = {}) =>
  String(messages[lang][key] ?? key).replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? ''));

function errorText(message) {
  if (message === 'busy') return t('error.busy');
  if (/Not the wallet window|Failed to fetch|NetworkError/.test(message)) return t('error.lost');
  if (lang === 'en') return message;
  for (const [pattern, text] of messages.errors) {
    const match = new RegExp(pattern).exec(message);
    if (match) return text.replace(/\$(\d)/g, (_, i) => match[Number(i)] ?? '');
  }
  return message;
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (value === true) node.setAttribute(key, '');
    else if (value !== false && value !== null && value !== undefined)
      node.setAttribute(key, value);
  }
  node.append(
    ...children.flat().filter((child) => child !== null && child !== undefined && child !== false),
  );
  return node;
}

const out = (id) => document.querySelector(`#${id} .out`);
const show = (id, ...nodes) =>
  out(id).replaceChildren(...nodes.flat().filter((node) => node !== null && node !== undefined));
const card = (kind, ...children) => el('div', { class: `card ${kind}` }, ...children);
const addr = (text) => el('span', { class: 'addr' }, text);
const loading = () => el('p', { class: 'muted' }, t('loading'));
const errorCard = (error) =>
  card('error', el('strong', {}, t('stopped')), el('p', {}, errorText(error.message)));
const txLink = (hash) =>
  /^0x[0-9a-f]{64}$/.test(hash)
    ? el(
        'a',
        {
          class: 'addr',
          href: `https://bscscan.com/tx/${hash}`,
          target: '_blank',
          rel: 'noreferrer',
        },
        hash,
      )
    : addr(hash);

/** One action of the tool: its events as they come, then its result or its error. */
async function call(name, body = {}, onEvent = () => {}) {
  const response = await fetch(`/api/${name}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-wallet-token': token },
    body: JSON.stringify(body),
  });
  if (response.status === 409) throw new Error('busy');
  if (!response.ok) throw new Error(await response.text());
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let outcome = null;
  for (;;) {
    const { done, value } = await reader.read();
    if (value) buffer += decoder.decode(value, { stream: true });
    let at;
    while ((at = buffer.indexOf('\n')) >= 0) {
      const line = JSON.parse(buffer.slice(0, at));
      buffer = buffer.slice(at + 1);
      if ('event' in line) onEvent(line.event);
      else outcome = line;
    }
    if (done) break;
  }
  if (!outcome) throw new Error('Failed to fetch');
  if ('error' in outcome) throw new Error(outcome.error);
  return outcome.result;
}

let fieldId = 0;
function field(labelKey, input, hint) {
  fieldId += 1;
  input.id = `f${fieldId}`;
  return [
    el('label', { for: input.id }, labelKey),
    input,
    hint ? el('p', { class: 'hint' }, hint) : null,
  ];
}

/** The seed box: hidden like a password, never spell-checked, saved or suggested. */
const seedBox = () =>
  el('textarea', {
    class: 'seed',
    rows: '3',
    spellcheck: 'false',
    autocomplete: 'off',
    autocorrect: 'off',
    autocapitalize: 'off',
    'data-gramm': 'false',
  });

function lock(on) {
  running = on;
  for (const button of document.querySelectorAll('main button')) button.disabled = on;
}

const eventLine = (event) =>
  el('li', {}, t(`event.${event.kind}`, event), event.hash ? [' ', txLink(event.hash)] : null);

/**
 * The last step of a sweep or a send: the seed, the typed total, and the button. The seed box
 * is emptied the moment the button is pressed, whatever happens next.
 */
function confirmStep(id, { total, needTotal, runKey, canRun = () => true, run, done }) {
  const seed = seedBox();
  const typed = el('input', {
    dir: 'ltr',
    autocomplete: 'off',
    spellcheck: 'false',
    inputmode: 'decimal',
  });
  const button = el('button', { type: 'button', class: 'danger' }, t(runKey));
  const box = card(
    '',
    field(t('seedLabel'), seed, t('seedHint')),
    needTotal ? field(t('totalLabel', { total }), typed) : null,
    el('p', {}, button),
  );
  button.addEventListener('click', async () => {
    if (!canRun()) return;
    const words = seed.value;
    seed.value = '';
    const log = el('ol', { class: 'log' });
    const state = el('p', {}, t('working'));
    const report = card('', state, log);
    box.after(report);
    lock(true);
    try {
      const result = await call(id, run(words, typed.value.trim()), (event) =>
        log.append(eventLine(event)),
      );
      state.textContent = t('done');
      report.classList.add('success');
      done?.(result, report);
    } catch (error) {
      state.textContent = t('stopped');
      report.append(errorCard(error));
    } finally {
      lock(false);
    }
  });
  return box;
}

function table(columns, rows) {
  return el(
    'table',
    {},
    el(
      'thead',
      {},
      el(
        'tr',
        {},
        columns.map((column) => el('th', {}, column)),
      ),
    ),
    el(
      'tbody',
      {},
      rows.map((cells) =>
        el(
          'tr',
          {},
          cells.map((cell) => el('td', {}, cell)),
        ),
      ),
    ),
  );
}

// Status ----------------------------------------------------------------------------------

async function renderStatus() {
  if (!config.configured) return show('status', card('warn', t('needSetup')));
  show('status', loading());
  try {
    const s = await call('status');
    const amount = (value, unit) =>
      value === null ? t('status.disagree') : el('bdi', { dir: 'ltr' }, `${value} ${unit}`);
    show(
      'status',
      el(
        'div',
        { class: 'cards' },
        card(
          '',
          el('h2', {}, t('status.vault')),
          el('p', { class: 'big' }, amount(s.vaultUsdt, 'USDT')),
          addr(s.vault),
        ),
        card(
          '',
          el('h2', {}, t('status.payout')),
          el('p', { class: 'big' }, amount(s.payoutUsdt, 'USDT')),
          el('p', {}, amount(s.payoutBnb, 'BNB')),
          addr(s.payoutAddress),
        ),
        card(
          '',
          el('h2', {}, t('status.gas')),
          el('p', { class: 'big' }, amount(s.gasBnb, 'BNB')),
          addr(s.gasAddress),
        ),
      ),
    );
  } catch (error) {
    show('status', errorCard(error));
  }
}

// Sweep -----------------------------------------------------------------------------------

async function renderSweep() {
  if (!config.configured) return show('sweep', card('warn', t('needSetup')));
  show('sweep', loading());
  try {
    const p = await call('sweepPreview');
    const nodes = [
      el('p', { class: 'muted' }, t('sweep.checked', { count: p.addresses })),
      p.disputed.map((d) => el('p', { class: 'warn' }, t('sweep.disputed', d))),
    ];
    if (p.items.length === 0) nodes.push(card('', t('sweep.none')));
    else {
      nodes.push(
        card(
          '',
          el('p', {}, t('sweep.summary', { count: p.items.length, total: p.total })),
          el('p', {}, addr(p.vault)),
          table(
            [t('col.index'), t('col.address'), t('col.amount')],
            p.items.map((item) => [String(item.index), addr(item.address), item.amount]),
          ),
        ),
        confirmStep('sweepRun', {
          total: p.total,
          needTotal: true,
          runKey: 'sweep.run',
          run: (seed, total) => ({ seed, total }),
          done: (result, report) =>
            report.append(
              el('p', {}, t('sweep.done', { count: result.swept, total: result.total })),
            ),
        }),
      );
    }
    show('sweep', ...nodes);
  } catch (error) {
    show('sweep', errorCard(error));
  }
}

// Send ------------------------------------------------------------------------------------

const when = (ms) =>
  new Date(ms).toLocaleString(lang === 'ar' ? 'ar-u-nu-latn' : 'en', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

async function renderBatches() {
  if (!config.configured) return show('send', card('warn', t('needSetup')));
  show('send', loading());
  try {
    const found = await call('batches');
    if (found.length === 0) return show('send', card('warn', t('send.none')));
    show(
      'send',
      el('h2', {}, t('send.choose')),
      found.map((batch) =>
        batch.problem
          ? el('p', { class: 'warn' }, t('send.badFile', batch))
          : el(
              'button',
              { type: 'button', class: 'batch', onclick: () => previewBatch(batch.path) },
              t('send.item', { ...batch, date: when(batch.modified) }),
            ),
      ),
    );
  } catch (error) {
    show('send', errorCard(error));
  }
}

async function previewBatch(path) {
  show('send', loading());
  try {
    const p = await call('sendPreview', { path });
    const matches = el('input', { type: 'checkbox' });
    const nodes = [
      card(
        '',
        el('h2', {}, t('send.fingerprint')),
        el('p', { class: 'mono fingerprint' }, p.fingerprint.slice(0, 16).match(/.{4}/g).join(' ')),
        el('p', { class: 'hint mono' }, p.fingerprint),
        el('p', { class: 'warn' }, t('send.fingerprintHint')),
        el('label', { class: 'check' }, matches, t('send.fingerprintOk')),
      ),
      card(
        '',
        table(
          [t('col.withdrawal'), t('col.to'), t('col.amount'), t('col.state')],
          p.rows.map((row) => [
            String(row.withdrawal),
            addr(row.to),
            row.amount,
            t(`send.state.${row.state}`),
          ]),
        ),
        el('p', {}, t('send.balance', { balance: p.balance, count: p.toSign, total: p.total })),
      ),
    ];
    if (!p.enough) nodes.push(card('error', t('send.notEnough')));
    else {
      const step = confirmStep('sendRun', {
        total: p.total,
        needTotal: p.toSign > 0,
        runKey: p.toSign > 0 ? 'send.run' : 'send.runNoSign',
        canRun: () => matches.checked,
        run: (seed, total) => ({ path, seed, total }),
        done: (result, report) =>
          report.append(
            el('p', {}, t('send.done', result)),
            el('p', { class: 'warn' }, t('send.resultsHint')),
            el(
              'button',
              {
                type: 'button',
                class: 'quiet',
                onclick: () => call('showResults').catch(() => {}),
              },
              t('send.showResults'),
            ),
          ),
      });
      // The run waits until the owner ticks that the fingerprint matches the panel.
      const run = step.querySelector('button.danger');
      run.disabled = true;
      matches.addEventListener('change', () => (run.disabled = !matches.checked || running));
      nodes.push(step);
    }
    show('send', ...nodes);
  } catch (error) {
    show('send', errorCard(error));
  }
}

// New addresses ---------------------------------------------------------------------------

async function renderAddresses() {
  if (!config.configured) return show('addresses', card('warn', t('needSetup')));
  show('addresses', loading());
  try {
    const pools = await call('pools');
    const count = el('input', {
      type: 'number',
      min: '1',
      max: '10000',
      dir: 'ltr',
      placeholder: '500',
    });
    const seed = seedBox();
    const result = el('div');
    const summary = el(
      'p',
      {},
      t('addresses.current', { count: pools.count, files: pools.files.length, next: pools.next }),
    );
    const button = el('button', { type: 'button' }, t('addresses.run'));
    button.addEventListener('click', async () => {
      const words = seed.value;
      seed.value = '';
      lock(true);
      result.replaceChildren(el('p', {}, t('working')));
      try {
        const made = await call('addresses', { seed: words, count: count.value });
        const now = await call('pools');
        summary.textContent = t('addresses.current', {
          count: now.count,
          files: now.files.length,
          next: now.next,
        });
        const sql = el('textarea', { class: 'sql', readonly: true }, made.sql);
        const copied = el('span', { class: 'hint' });
        result.replaceChildren(
          card(
            'success',
            el('p', {}, t('addresses.written', made)),
            el('p', { class: 'warn' }, t('addresses.sqlHint')),
            sql,
            el(
              'p',
              {},
              el(
                'button',
                {
                  type: 'button',
                  onclick: async () => {
                    await navigator.clipboard.writeText(made.sql);
                    copied.textContent = ` ${t('addresses.copied')}`;
                  },
                },
                t('addresses.copy'),
              ),
              copied,
            ),
          ),
        );
      } catch (error) {
        result.replaceChildren(errorCard(error));
      } finally {
        lock(false);
      }
    });
    show(
      'addresses',
      card(
        '',
        summary,
        field(t('addresses.count'), count),
        field(t('seedLabel'), seed, t('seedHint')),
        el('p', {}, button),
      ),
      result,
    );
  } catch (error) {
    show('addresses', errorCard(error));
  }
}

// Setup -----------------------------------------------------------------------------------

function renderSetup() {
  const input = (value) =>
    el('input', { dir: 'ltr', autocomplete: 'off', spellcheck: 'false', value: value ?? '' });
  const vault = input(config.vault);
  const rpc1 = input(config.rpcs?.[0]);
  const rpc2 = input(config.rpcs?.[1]);
  const minSweep = input(config.minSweep);
  const seed = seedBox();
  const result = el('div');
  const button = el('button', { type: 'button' }, t('setup.save'));
  button.addEventListener('click', async () => {
    const words = seed.value;
    seed.value = '';
    lock(true);
    try {
      const saved = await call('setup', {
        vault: vault.value,
        rpc1: rpc1.value,
        rpc2: rpc2.value,
        minSweep: minSweep.value,
        seed: words,
      });
      config = await call('config');
      result.replaceChildren(card('success', el('p', {}, t('setup.saved')), addresses(saved)));
    } catch (error) {
      result.replaceChildren(errorCard(error));
    } finally {
      lock(false);
    }
  });
  const addresses = (a) => [
    el('p', {}, el('strong', {}, t('status.gas')), ' ', addr(a.gasAddress)),
    el('p', {}, el('strong', {}, t('status.payout')), ' ', addr(a.payoutAddress)),
  ];
  show(
    'setup',
    config.problem ? card('error', t('setup.problem', config)) : null,
    config.gasAddress ? card('', addresses(config)) : null,
    card(
      '',
      field(t('setup.vault'), vault),
      field(t('setup.rpc1'), rpc1),
      field(t('setup.rpc2'), rpc2),
      field(t('setup.minSweep'), minSweep),
      field(t('seedLabel'), seed, t('seedHint')),
      el('p', {}, button),
    ),
    result,
  );
}

async function newSeed() {
  const box = document.querySelector('#setup .seed-out');
  try {
    const { words } = await call('newSeed');
    const list = el(
      'ol',
      { class: 'words' },
      words.split(' ').map((word) => el('li', {}, word)),
    );
    box.replaceChildren(
      card(
        '',
        list,
        el(
          'button',
          { type: 'button', class: 'quiet', onclick: () => box.replaceChildren() },
          t('setup.hideSeed'),
        ),
      ),
    );
  } catch (error) {
    box.replaceChildren(errorCard(error));
  }
}

// The window ------------------------------------------------------------------------------

const renderers = {
  status: renderStatus,
  sweep: () => show('sweep'),
  send: renderBatches,
  addresses: renderAddresses,
  setup: renderSetup,
};

function open(tab) {
  current = tab;
  for (const button of document.querySelectorAll('nav button')) {
    if (button.dataset.tab === tab) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  for (const section of document.querySelectorAll('main section'))
    section.hidden = section.id !== tab;
  void renderers[tab]();
}

function applyLanguage() {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  document.title = t('title');
  for (const node of document.querySelectorAll('[data-t]')) node.textContent = t(node.dataset.t);
}

async function start() {
  messages = await fetch('/messages.json').then((response) => response.json());
  applyLanguage();
  for (const button of document.querySelectorAll('nav button'))
    button.addEventListener('click', () => !running && open(button.dataset.tab));
  const actions = {
    status: renderStatus,
    sweepPreview: renderSweep,
    batches: renderBatches,
    newSeed,
  };
  for (const button of document.querySelectorAll('[data-action]'))
    button.addEventListener('click', () => void actions[button.dataset.action]());
  document.getElementById('lang').addEventListener('click', () => {
    if (running) return;
    lang = lang === 'ar' ? 'en' : 'ar';
    localStorage.setItem('walletLang', lang);
    applyLanguage();
    open(current);
  });
  // Closing the window in the middle of a run asks first.
  addEventListener('beforeunload', (event) => {
    if (running) event.preventDefault();
  });
  // The tool stops by itself a few minutes after the window stops calling.
  setInterval(() => void call('ping').catch(() => {}), 20_000);
  try {
    config = await call('config');
  } catch (error) {
    document.querySelector('main').prepend(errorCard(error));
  }
  open(config.configured ? 'status' : 'setup');
}

void start();
