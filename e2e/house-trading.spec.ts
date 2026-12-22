import { expect, test } from '@playwright/test';
import { clientOfPage } from './auth-support';
import type { HouseDesk, HousePosition } from '../src/lib/house';
import { locales, localized, messages, horizontalOverflow } from './support';

// These fixtures live in the browser test only. Neither market data nor commands
// reach a live exchange, a real trading account or the demo wallet.
for (const locale of locales) {
  const t = messages[locale].trading.house;
  test(`${locale} / personal trading stays locked by default`, async ({ page }) => {
    await page.goto(localized(locale, '/real/trading'));
    await expect(page.getByTestId('house-market')).toContainText(t.errors.feature_closed);
    await expect(page.getByTestId('house-ticket')).toHaveCount(0);
    await expect(page.getByText(t.conflict)).toBeVisible();
    await page.getByRole('link', { name: t.rules }).click();
    await expect(page.getByText(t.unpublished)).toBeVisible();
  });
  test(`${locale} / personal position review, acknowledgement, retry, protection and close`, async ({
    page,
  }) => {
    test.setTimeout(60000);
    const at = '2026-12-21T12:00:00Z';
    const desk: HouseDesk = {
      account: '00000000-0000-4000-8000-000000000123',
      countries_set: true,
      min_age: '18',
      quiz: 1,
      eligibility: ['acknowledgement'],
      disclosure: {
        version: 3,
        body_ar: 'إفصاح اختباري',
        body_en: 'Test disclosure',
        published_at: at,
        accepted_at: null,
      },
      available: '500.000000',
      held: '0.000000',
      positions: [],
      orders: [],
      markets: [
        {
          symbol: 'BTC/USDT',
          enabled: true,
          reason: null,
          max_leverage: 10,
          min_margin: '10',
          max_margin: '500',
          spread_percent: '0.1000',
          stop_out_percent: '20',
          pending_order_days: null,
          max_deviation_percent: '1',
          quote: null,
        },
      ],
    };
    const position: HousePosition = {
      id: 73,
      symbol: 'BTC/USDT',
      side: 'buy',
      leverage: 2,
      margin: '100.000000',
      initial_margin: '100.000000',
      size: '2.000000000000',
      entry_price: '100.0500000000',
      spread_percent: '0.1000',
      stop_out_price: '60.03',
      stop_loss: null,
      take_profit: null,
      status: 'open',
      opened_at: at,
      closed_at: null,
      order_id: null,
      closes: [],
    };
    const ids: string[] = [];
    await page.route('**/rest/v1/rpc/get_my_house_desk', (route) => route.fulfill({ json: desk }));
    await page.route('**/rest/v1/rpc/accept_house_disclosure', (route) => {
      expect(route.request().postDataJSON()).toEqual({ p_version: 3 });
      desk.disclosure!.accepted_at = at;
      desk.eligibility = [];
      return route.fulfill({ json: at });
    });
    await page.route('**/rest/v1/rpc/set_my_house_position_levels', (route) => {
      expect(route.request().postDataJSON()).toEqual({
        p_position: 73,
        p_stop_loss: '95',
        p_take_profit: '',
      });
      position.stop_loss = '95';
      desk.markets[0]!.reason = 'paused';
      return route.fulfill({ status: 204 });
    });
    await page.route('**/rest/v1/rpc/cancel_my_house_order', (route) => {
      expect(route.request().postDataJSON()).toEqual({ p_order: 84 });
      desk.orders[0]!.status = 'cancelled';
      desk.orders[0]!.ended_at = at;
      desk.available = '400.000000';
      desk.held = '100.000000';
      return route.fulfill({ status: 204 });
    });
    await page.route('**/functions/v1/house-trading', (route) => {
      const body = route.request().postDataJSON();
      if (body.action === 'quote')
        return route.fulfill({
          json: {
            quote: {
              mid: '100',
              ask: '100.05',
              bid: '99.95',
              spread: '0.1000',
              source: 'okx',
              at,
              ttl: 30000,
            },
          },
        });
      expect(body.account).toBe(desk.account);
      expect(body).not.toHaveProperty('prices');
      if (body.action === 'open') {
        expect(body).toMatchObject({
          side: 'buy',
          symbol: 'BTC/USDT',
          margin: '100',
          leverage: 2,
          shownPrice: '100.0500000000',
        });
        ids.push(body.requestId);
        desk.positions = [position];
        desk.held = '100.000000';
        desk.available = '400.000000';
        if (ids.length === 1) return route.abort('failed');
        return route.fulfill({ json: { id: 73 } });
      }
      if (body.action === 'order') {
        expect(body).toMatchObject({
          orderType: 'limit',
          side: 'buy',
          margin: '20',
          level: '90.0000000000',
        });
        desk.orders = [
          {
            id: 84,
            symbol: 'BTC/USDT',
            status: 'pending',
            side: 'buy',
            leverage: 2,
            margin: '20.000000',
            level: '90',
            spread_percent: '0.1000',
            stop_loss: null,
            take_profit: null,
            order_type: 'limit',
            placed_at: at,
            expires_at: null,
            ended_at: null,
          },
        ];
        desk.available = '380.000000';
        desk.held = '120.000000';
        return route.fulfill({ json: { id: 84 } });
      }
      if (body.percent === '100') {
        expect(body).toMatchObject({ action: 'close', position: 73 });
        position.closes.unshift({ ...position.closes[0]!, id: 124 });
        position.margin = '0.000000';
        position.size = '0.000000000000';
        position.status = 'closed';
        position.closed_at = at;
        desk.held = '0.000000';
        desk.available = '499.800000';
        return route.fulfill({ json: { id: 124 } });
      }
      expect(body).toMatchObject({ action: 'close', position: 73, percent: '50' });
      position.margin = '50.000000';
      position.size = '1.000000000000';
      position.closes = [
        {
          id: 123,
          price: '99.95',
          pnl: '-0.100000',
          reason: 'manual',
          created_at: at,
          correction: null,
          margin: '50.000000',
          size: '1.000000000000',
        },
      ];
      desk.held = '50.000000';
      desk.available = '449.900000';
      return route.fulfill({ json: { id: 123 } });
    });
    await page.goto(localized(locale, '/real/trading'));
    await page.getByRole('button', { name: t.accept, exact: true }).click();
    const ticket = page.getByTestId('house-ticket');
    await ticket.getByLabel(t.ticket.margin, { exact: true }).fill('100');
    await ticket.getByLabel(t.ticket.leverage, { exact: true }).fill('2');
    await ticket.getByTestId('house-ticket-submit').click();
    await expect(page.getByTestId('house-ticket-review')).toContainText(t.ticket.maxLoss);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);
    await ticket.getByTestId('house-ticket-confirm').click();
    await page.getByRole('button', { name: t.retry, exact: true }).click();
    await expect(page.getByText(t.success.open)).toBeVisible();
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBeTruthy();
    expect(ids[0]).toBe(ids[1]);
    await ticket.getByLabel(t.ticket.type, { exact: true }).selectOption('limit');
    await ticket.getByLabel(t.ticket.margin, { exact: true }).fill('20');
    await ticket.getByLabel(t.ticket.level, { exact: true }).fill('90');
    await ticket.getByTestId('house-ticket-submit').click();
    await ticket.getByTestId('house-ticket-confirm').click();
    const order = page.getByTestId('house-order');
    await order.getByRole('button', { name: t.book.cancelOrder }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: t.book.cancelOrder }).click();
    await expect(order).toContainText(t.book.orderStatus.cancelled);
    const item = page.getByTestId('house-position');
    await item.getByRole('button', { name: t.book.manageLevels }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(t.book.stopLoss, { exact: true }).fill('95');
    await dialog.getByRole('button', { name: t.book.saveLevels }).click();
    await expect(page.getByTestId('house-market')).toContainText(t.errors.paused);
    await expect(ticket).toHaveCount(0);
    await item.getByRole('button', { name: t.book.closePosition }).click();
    await dialog.getByText(t.book.partialClose, { exact: true }).click();
    await dialog.getByLabel(t.book.closePercent, { exact: true }).fill('50');
    await dialog.getByRole('button', { name: t.book.confirmClose }).click();
    await expect(page.getByTestId('house-close-record')).toContainText(t.book.bookedPnl);
    await expect(item.getByRole('link', { name: t.book.dispute })).toHaveAttribute(
      'href',
      /category=house_trade_dispute&position=73/,
    );
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);
    await item.getByRole('button', { name: t.book.closePosition }).click();
    await dialog.getByRole('button', { name: t.book.confirmClose }).click();
    await expect(item).toHaveCount(0);
    await expect(page.getByTestId('house-close-record')).toHaveCount(2);
  });
}

// Exercise Auth, the local Edge gateway and the caller-scoped SQL lookup together.
// A nonexistent position is refused before any third-party price request.
test('house close checks the signed-in account before sourcing prices', async ({ context }) => {
  test.setTimeout(60000);
  const client = await clientOfPage(context);
  const { data, error } = await client.rpc('get_my_house_session');
  expect(error).toBeNull();
  const { user } = data as { user: string };
  const rejected = await client.functions.invoke('house-trading', {
    body: {
      action: 'close',
      account: user,
      symbol: 'ETH/USDT',
      position: 987654321,
      percent: '100',
      requestId: crypto.randomUUID(),
    },
    timeout: 30000,
  });
  expect(rejected.error?.context?.status).toBe(409);
  expect(await rejected.error.context.json()).toEqual({ error: 'position_closed' });
});
