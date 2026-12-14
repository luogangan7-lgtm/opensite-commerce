import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';
import { dictionaries, locales } from '../src/i18n';

const probe = '**/api/rfq?availability=1';
const email = '#rfq-email';
const address = 'mailto:sales@sourcyowear.com';

test.beforeEach(async ({ page, baseURL }) => {
  await page.route(url => url.origin !== baseURL, route => route.abort());
});

async function fillForm(page: Page) {
  const values = {
    first_name: 'Fixture',
    last_name: 'Buyer',
    company: 'Example',
    email: 'buyer@example.invalid',
    quantity_note: '100 pieces',
    message: 'Synthetic RFQ',
  };
  for (const [name, value] of Object.entries(values)) {
    await page.locator(`#rfq-form [name="${name}"]`).fill(value);
  }
  return values;
}

for (const locale of locales) {
  test(`localized availability warning ${locale}`, async ({ page }) => {
    const t = dictionaries[locale];
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const calls: string[] = [];
    await page.route('**/api/rfq**', async route => {
      const request = route.request();
      calls.push(request.method());
      expect(new URL(request.url()).search).toBe('?availability=1');
      expect(request.postData()).toBeNull();
      expect((await request.allHeaders()).referer).toBeUndefined();
      await pending;
      await route.fulfill({ status: 503, json: { available: false } });
    });
    const path = locale === 'en' ? '/contact' : `/${locale}/contact`;
    if (locale === 'ar') await page.route(`**${path}?intent=private-label`, async route => {
      const url = new URL(route.request().url());
      url.pathname += '/';
      await route.fulfill({ response: await route.fetch({ url: url.href, maxRedirects: 0 }) });
    });
    await page.goto(`${path}${locale === 'ar' ? '' : '/'}?intent=private-label`);
    if (locale === 'ar') expect(new URL(page.url()).pathname).toBe(path);
    const submit = page.locator('#rfq-form button[type=submit]');
    const message = page.locator('#rfq-form textarea');
    await expect(message).toHaveValue(t['home.bm.private-title'].replace(/^02 · /, ''));
    await expect(page.locator(email)).toBeHidden();
    await expect(submit).toBeEnabled();
    await message.fill('Buyer edit');
    release();
    await expect(page.locator('#rfq-status')).toHaveText(locale === 'en'
      ? 'Online inquiries may be unavailable. You can email us directly.'
      : t.rfqUnavailable);
    await expect(page.locator(email)).toBeVisible();
    await expect(page.locator(email)).toHaveAttribute('href', address);
    await expect(page.locator(email)).toHaveAttribute('dir', 'ltr');
    await expect(message).toBeFocused();
    await expect(message).toHaveValue('Buyer edit');
    await expect(submit).toBeEnabled();
    expect(calls).toEqual(['GET']);
    if (locale === 'ar') {
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const output = process.env.APPAREL_RFQ_SCREENSHOT_DIR;
      if (output) {
        await page.locator('[data-cookie-choice=essential]').click();
        await page.locator('#rfq-form').screenshot({ path: join(output, 'rtl-contact.png') });
      }
    }
  });
}

test('availability and typed text survive delayed product prefill', async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/_astro/rfq-prefill*.js', async route => { await pending; await route.continue(); });
  await page.route(probe, route => route.fulfill({ status: 503, json: { available: false } }));
  await page.goto('/contact/?product=crew-fleece-8900-38#rfq-form');
  const message = page.locator('#rfq-form textarea');
  await message.fill('My own brief');
  await expect(page.locator(email)).toBeVisible();
  await expect(page.locator('#rfq-form button[type=submit]')).toBeEnabled();
  release();
  await expect(page.locator('#rfq-form [name=product_slug]')).toHaveValue('crew-fleece-8900-38');
  await expect(message).toHaveValue('My own brief');
});

test('failed catalog download cannot disable the contact form or its email fallback', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const catalog = '**/_astro/rfq-prefill*.js';
  await page.route(catalog, route => route.abort('connectionfailed'));
  await page.route(probe, route => route.fulfill({ status: 503, json: { available: false } }));
  await page.route('**/api/rfq', route => route.fulfill({ status: 204 }));
  const failed = page.waitForEvent('requestfailed', request => request.url().includes('/rfq-prefill.'));
  await page.goto('/zh/contact/?intent=private-label');
  await failed;
  await expect(page.locator(email)).toBeVisible();
  await fillForm(page);
  await page.locator('#rfq-form button[type=submit]').click();
  await expect(page).toHaveURL('/zh/contact/?sent=1');
  expect(errors).toEqual([]);
});

for (const mode of ['healthy', 'offline', 'timeout', 'invalid JSON', 'non-200'] as const) {
  test(`availability response ${mode}`, async ({ page }) => {
    await page.route(probe, async route => {
      if (mode === 'timeout') return;
      if (mode === 'offline') return route.abort('internetdisconnected');
      if (mode === 'invalid JSON') return route.fulfill({ contentType: 'application/json', body: 'invalid' });
      await route.fulfill({ status: mode === 'non-200' ? 201 : 200, json: { available: true } });
    });
    const settled = mode === 'timeout' || mode === 'offline'
      ? page.waitForEvent('requestfailed', request => new URL(request.url()).search === '?availability=1')
      : page.waitForResponse(probe);
    await page.goto('/contact/');
    await settled;
    if (mode === 'healthy') await expect(page.locator('#rfq-status')).toBeHidden();
    else await expect(page.locator(email)).toBeVisible();
  });
}

for (const failure of ['service', 'network'] as const) {
  test(`late probe, ${failure} failure and successful retry`, async ({ page }) => {
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    let gets = 0;
    const bodies: unknown[] = [];
    await page.addInitScript(() => {
      window.addEventListener('apparel:lead', () => {
        sessionStorage.setItem('rfq-test-leads', String(Number(sessionStorage.getItem('rfq-test-leads')) + 1));
      });
    });
    await page.route(probe, async route => {
      gets++;
      await pending;
      await route.fulfill({ status: 503, json: { available: false } });
    });
    await page.route('**/api/rfq', async route => {
      expect(route.request().method()).toBe('POST');
      bodies.push(route.request().postDataJSON());
      if (bodies.length === 2) await route.fulfill({ status: 201, json: {} });
      else if (failure === 'network') await route.abort('internetdisconnected');
      else await route.fulfill({ status: 503, json: {} });
    });
    await page.goto('/contact/');
    const values = await fillForm(page);
    const button = page.locator('#rfq-form button[type=submit]');
    await button.click();
    const status = page.locator('#rfq-status');
    const text = failure === 'network' ? dictionaries.en['error.network'] : dictionaries.en.rfqServerError;
    await expect(status).toHaveText(text);
    await expect(page.locator(email)).toBeVisible();
    await expect(page.locator(email)).toHaveAttribute('href', address);
    expect(await page.evaluate(() => sessionStorage.getItem('rfq-test-leads'))).toBeNull();
    const response = page.waitForResponse(probe);
    release();
    await response;
    for (const [name, value] of Object.entries(values)) {
      await expect(page.locator(`#rfq-form [name="${name}"]`)).toHaveValue(value);
    }
    await expect(status).toHaveText(text);
    await button.click();
    await expect(page.locator('[data-rfq-success]')).toBeVisible();
    await expect(button).toBeEnabled();
    expect(await page.evaluate(() => sessionStorage.getItem('rfq-test-leads'))).toBe('1');
    expect(gets).toBe(1);
    expect(bodies).toEqual([{ ...values, locale: 'en', website: '' }, { ...values, locale: 'en', website: '' }]);
  });
}

test('no check on homepage, browse page or direct success URL', async ({ page }) => {
  const calls: string[] = [];
  await page.route('**/api/rfq**', route => {
    calls.push(route.request().method());
    return route.fulfill({ json: { available: true } });
  });
  await page.goto('/');
  await expect(page.locator('#rfq-form button[type=submit]')).toBeEnabled();
  await page.goto('/collections/');
  await page.goto('/ar/contact/?sent=1');
  await expect(page.locator('[data-rfq-success]')).toBeFocused();
  await expect(page.locator('#rfq-form button[type=submit]')).toBeEnabled();
  expect(calls).toEqual([]);
});
