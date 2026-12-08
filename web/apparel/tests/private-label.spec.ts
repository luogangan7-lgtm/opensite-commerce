import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { dictionaries, locales } from '../src/i18n';
import media from '../private-label-media.json' with { type: 'json' };

for (const locale of locales) {
  const prefix = locale === 'en' ? '' : `/${locale}`;
  const route = prefix + '/private-label/';
  const t = dictionaries[locale];

  test(`Private Label actions and locale stay on public routes (${locale})`, async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    expect((await page.goto(route))?.status()).toBe(200);
    await page.locator('[data-cookie-choice=essential]').click();

    for (const [action, path, label] of [
      ['rfq', '/contact/?intent=private-label#rfq-form', t['privateLabel.rfq']],
      ['browse', '/collections/?intent=private-label', t['privateLabel.browse']],
      ['sampling', '/sampling/', t['privateLabel.sampling']],
      ['oem', '/oem-odm/', t['privateLabel.oem']],
    ]) {
      const link = page.locator(`[data-pl-action=${action}]`);
      await expect(link).toHaveText(label);
      await expect(link).toHaveAttribute('href', prefix + path);
      await link.click();
      await expect(page).toHaveURL(prefix + path);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      if (action === 'rfq') {
        await expect(page.locator('#rfq-form [name=message]')).toHaveValue(t['home.bm.private-title'].replace(/^02 · /, ''));
        await expect(page.locator('#rfq-form [name=quantity_note]')).toHaveValue('');
      }
      await page.goto(route);
    }

    const next = locale === 'ar' ? 'en' : 'ar';
    const switcher = page.locator('.language-switcher');
    await switcher.locator('summary').click();
    await switcher.locator(`[data-locale-link][lang=${next}]`).click();
    await expect(page).toHaveURL(next === 'en' ? '/private-label/' : '/ar/private-label/');
    await expect(page.locator('html')).toHaveAttribute('dir', next === 'ar' ? 'rtl' : 'ltr');
  });

  for (const [width, height] of [[1440, 900], [768, 1024], [390, 844]]) {
    test(`Private Label first view (${locale}, ${width}px)`, async ({page}) => {
      await page.setViewportSize({width, height});
      expect((await page.goto(route))?.status()).toBe(200);
      await page.locator('[data-cookie-choice=essential]').click();
      await page.evaluate(() => document.fonts.ready);
      await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
      await expect(page.getByRole('heading', {level: 1})).toHaveText(t['privateLabel.headline'].replace('\n', ' '));
      await expect(page.locator('.pl-map svg text')).toHaveText(['01', '02', '03', '04']);
      await expect(page.locator('.pl-branding li h3')).toHaveText([t['privateLabel.neck'], t['privateLabel.care'], t['privateLabel.tag'], t['privateLabel.packaging']]);
      const firstView = await page.locator('.pl-intro').evaluate(intro => {
        const hero = [...intro.querySelectorAll('h1, .pl-plates figcaption, .pl-disclosure, .pl-plates img, .button')];
        const figures = [...intro.querySelectorAll('.pl-plates img')].filter(img => img.getClientRects().length > 0) as HTMLImageElement[];
        return {
          fits: document.documentElement.scrollWidth === innerWidth && hero.filter(e => e.getClientRects().length).every(e => {
            const { top, bottom, left, right, height } = e.getBoundingClientRect();
            return top >= 0 && bottom <= innerHeight && left >= 0 && right <= innerWidth && (!e.matches('.button') || height >= 44);
          }),
          frames: figures.map(img => ({
            x: img.getBoundingClientRect().x,
            y: img.getBoundingClientRect().y,
            path: new URL(img.currentSrc).pathname,
            loaded: img.complete && img.naturalWidth > 0,
            untransformed: getComputedStyle(img).transform === 'none',
          })),
        };
      });
      const phone = width === 390;
      expect(firstView.fits).toBe(true);
      expect(firstView.frames.map(f => f.path)).toEqual(phone
        ? [media.front.src, media.fabricPhone.src, media.hoodie.src]
        : [media.front.src, media.collar.src, media.fabric.src, media.hoodie.src]);
      expect(firstView.frames.every(f => f.loaded && f.untransformed)).toBe(true);
      const front = firstView.frames[0], hoodie = firstView.frames.at(-1)!;
      expect(Math.sign(hoodie.x - front.x)).toBe(locale === 'ar' ? -1 : 1);
      const steps = await page.locator('.pl-steps li').evaluateAll(rows => rows.map(row => {
        const {x,y} = row.getBoundingClientRect();
        return {x,y};
      }));
      for (let i = 1; i < steps.length; i++) {
        if (phone) expect(steps[i].y).toBeGreaterThan(steps[i - 1].y);
        else expect(Math.sign(steps[i].x - steps[i - 1].x)).toBe(locale === 'ar' ? -1 : 1);
      }
    });
  }
}

test('Private Label text contrast and semantics', async ({page}) => {
  await page.goto('/private-label/');
  await page.locator('[data-cookie-choice=essential]').click();
  await page.evaluate(() => document.fonts.ready);
  const result = await new AxeBuilder({page}).include('.private-label').analyze();
  expect(result.violations).toEqual([]);
});
