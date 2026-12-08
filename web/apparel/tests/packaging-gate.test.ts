/** Negative fixtures exercise the same public preflight CI calls; no private image sources needed. */
import { test, expect } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { packagingGate } from '../packaging-gate';
import { activeSlotInput } from '../image-plan';
import privateLabelMedia from '../private-label-media.json';
import digital from '../digital-sources.json';
import details from '../detail-sources.json';
import { productText } from '../src/i18n';
import { digitalAlt } from '../src/data/imagery';

test('unknown images, missing static assets, wrong localized alt and retired PDP slots fail then recover', () => {
 const dir=mkdtempSync(join(process.cwd(), 'wave6/FX-PKG/gate-fixture-'));
 const file=join(dir,'fr/products/fixture/index.html'), image=digital[0];
 const good=`<img src="${image.src}" alt="${digitalAlt(image.src,'fr')}"><img src="/brand/primary.svg" alt>`;
 const write=(html:string)=>writeFileSync(file,html);
 try {
  mkdirSync(join(dir,'fr/products/fixture'),{recursive:true}); mkdirSync(join(dir,'brand'));
  mkdirSync(join(dir,'img/private-label'),{recursive:true});
  for (const {src} of Object.values(privateLabelMedia)) copyFileSync(`web/apparel/public${src}`, join(dir,src));
  writeFileSync(join(dir, privateLabelMedia.fabricPhone.src), 'wrong derivative');
  expect(() => packagingGate(dir)).toThrow(/Private Label delivery/);
  copyFileSync(`web/apparel/public${privateLabelMedia.fabricPhone.src}`, join(dir, privateLabelMedia.fabricPhone.src));
  write(good); expect(()=>packagingGate(dir)).toThrow(/static asset/);
  copyFileSync('web/apparel/public/brand/primary.svg',join(dir,'brand/primary.svg'));
  expect(()=>packagingGate(dir)).not.toThrow();
  write(good.replace(image.src,'/img/unplanned.webp')); expect(()=>packagingGate(dir)).toThrow(/unplanned image/);
  const localized = digitalAlt(image.src, 'fr')!;
  const namedAlt = `${productText.fr[image.slug].name} — ${localized}`;
  write(good.replace(localized, namedAlt)); expect(() => packagingGate(dir)).not.toThrow();
  write(good.replace(localized, `wrong product — ${localized}`)); expect(() => packagingGate(dir)).toThrow(/unlocalized alt/);
  write(good.replace(digitalAlt(image.src,'fr')!,digitalAlt(image.src,'en')!)); expect(()=>packagingGate(dir)).toThrow(/unlocalized alt/);
  write(good+ '<picture data-slot="pdp/craft_fleece"><img src="/img/site/illustrative_pdp_craft_fleece-1024.webp" alt="legacy"></picture>');
  expect(()=>packagingGate(dir)).toThrow(/Unpublished slot/);
  // srcset, href, data-* and JS-derived -640 URLs must be planned too, not only <img src>.
  const mobile=image.src.replace(/\.webp$/,'-640.webp');
  write(good+`<picture><source srcset="${mobile}"></picture><a href="${image.src}" data-role="front"><img src="${image.src}" alt="${digitalAlt(image.src,'fr')}"></a>`); expect(()=>packagingGate(dir)).not.toThrow();
  write(good+'<picture><source srcset="/img/unplanned-640.webp"></picture>'); expect(()=>packagingGate(dir)).toThrow(/unplanned image reference/);
  write(good+'<span data-src="/img/unplanned.webp"></span>'); expect(()=>packagingGate(dir)).toThrow(/unplanned image reference/);
  write(good+`<a href="${details[0].src}" data-role="structure"></a>`); expect(()=>packagingGate(dir)).toThrow(/-640\.webp/);
  write(good+`<a href="${details[0].src}" data-role="structure" data-fit="contain"></a>`); expect(()=>packagingGate(dir)).not.toThrow();
  write(good+`<source srcset="${mobile} 640w, /img/second-missing.webp 1024w">`); expect(()=>packagingGate(dir)).toThrow(/second-missing/);
  write(good+'<script>const image="/img/js-missing.webp"</script>'); expect(()=>packagingGate(dir)).toThrow(/js-missing/);
  write(good+'<span data-src="/img/site/unknown-640.webp"></span>'); expect(()=>packagingGate(dir)).toThrow(/unknown-640/);
  write(good); expect(()=>packagingGate(dir)).not.toThrow();
  expect(activeSlotInput({pdp:{craft:'legacy'},about:{hero:'current'},unknown:{hero:'invalid'}})).toEqual({about:{hero:'current'},unknown:{hero:'invalid'}});
 } finally { rmSync(dir,{recursive:true,force:true}); }
});
