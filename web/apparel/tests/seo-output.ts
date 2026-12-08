/** Post-build acceptance of actual HTML/XML and reciprocal locale clusters. */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { cluster, validateCluster, validateSitemap } from '../seo/contract';
import { isProduction, placeholderOrigin } from '../seo/mode';
import { seoOrigin, publishedPaths } from '../seo/published';
import products from '../src/data/products.json';
import privateLabelMedia from '../private-label-media.json';
import homeMedia from '../home-media.json';
import aboutMedia from '../about-media.json';
import { dictionaries } from '../src/i18n';
import { locales } from '../seo/contract';
const root = process.env.APPAREL_DIST || 'web/apparel/dist';
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const attrs = (tag: string) => Object.fromEntries([...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
function head(html: string) { return html.match(/<head>([\s\S]*?)<\/head>/)?.[1] || ''; }
// All HTML, including routes excluded from the sitemap, must obey the indexing policy.
function files(path: string): string[] { return readdirSync(path, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(path, e.name)) : [join(path, e.name)]); }
let productAndCollectionPages = 0;
for (const file of files(root).filter(f => f.endsWith('.html'))) {
  const html = readFileSync(file, 'utf8');
  if (/(?:^|\/)(products|collections)\//.test(file)) {
    productAndCollectionPages++;
    const text = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<[^>]*>/g, ' ');
    if (/\b(?:TBD|placeholder|lorem ipsum)\b/i.test(text) || /\bTODO\b/.test(text)) throw Error(`Product placeholder: ${file}`);
  }
  const robots = [...head(html).matchAll(/<meta\b[^>]*>/g)].map(m => attrs(m[0])).filter(a => /^(robots|googlebot)$/i.test(a.name || ''));
  const noindex = robots.some(a => /\bnoindex\b/i.test(a.content || ''));
  if (isProduction ? noindex : !noindex) throw Error('HTML robots policy');
  if (isProduction && html.includes(placeholderOrigin)) throw Error('Production placeholder HTML');
}
if (productAndCollectionPages < products.length * locales.length) throw Error('Missing product/card output');
const headers = read('_headers');
const headerNoindex = /^\s*X-Robots-Tag:.*\bnoindex\b/im.test(headers);
const globalNoindex = /^\/\*\r?\n(?:(?:[ \t]+[^\n]*|[ \t]*)\r?\n)*?[ \t]+X-Robots-Tag:[^\n]*\bnoindex\b/im.test(headers);
if (isProduction ? headerNoindex : !globalNoindex) throw Error('X-Robots-Tag policy');
let count = 0;
const priorityPaths = new Set(['/', '/collections/', '/collections/zip-ups-jackets/', '/collections/cotton430-hoodie/', '/oem-odm/', '/about-us/', '/private-label/']);
const seenDescriptions = new Map<string, string>();
const wholesale = { en: 'wholesale', zh: '批发', es: 'al por mayor', fr: 'en gros', de: 'großhandel', pt: 'atacado', ru: 'оптом', ar: 'بالجملة' };
const photoPages = new Set(['/', '/oem-odm/', '/about-us/', '/private-label/']);
const ownerPhotos = new Set([...homeMedia, ...aboutMedia].filter(m => 'rights' in m && m.rights === 'owner-supplied factory photo').map(m => m.src));
for (const path of publishedPaths) {
  const pages = cluster(seoOrigin, path).map(expected => {
    const isProduct = path.startsWith('/products/');
    const pathname = new URL(expected.canonical).pathname;
    const html = read(join(pathname.slice(1), 'index.html'));
    const h = head(html);
    const links = [...h.matchAll(/<link\b[^>]*>/g)].map(m => attrs(m[0]));
    const canonical = links.filter(a => a.rel === 'canonical');
    if (canonical.length !== 1) throw Error('Canonical count');
    const alternatives = links.filter(a => a.rel === 'alternate');
    if (alternatives.length !== 9) throw Error('Alternate count');
    if (/<script\b[^>]*\stype\s*=\s*["']application\/ld\+json["']/i.test(html)) throw Error(`Unexpected JSON-LD: ${pathname}`);
    const meta = [...h.matchAll(/<meta\b[^>]*>/g)].map(m => attrs(m[0]));
    for (const key of ['title', 'description', 'type', 'url', 'site_name']) {
      const values = meta.filter(a => a.property === `og:${key}`);
      if (values.length !== 1 || !values[0].content || /UNKNOWN/.test(values[0].content)) throw Error(`Missing OG ${key}`);
      if (key === 'url' && values[0].content !== expected.canonical) throw Error('OG URL');
      if (key === 'type' && values[0].content !== (isProduct ? 'product' : 'website')) throw Error(`OG type: ${pathname}`);
    }
    if (priorityPaths.has(path) || isProduct) {
      const descriptions = meta.filter(a => a.name === 'description');
      const description = descriptions[0]?.content;
      const title = h.match(/<title>([\s\S]*?)<\/title>/)?.[1];
      if (descriptions.length !== 1 || !description || !title ||
        description !== meta.find(a => a.property === 'og:description')?.content ||
        title !== meta.find(a => a.property === 'og:title')?.content) throw Error(`Search/share metadata mismatch: ${pathname}`);
      if (path === '/' && !title.toLocaleLowerCase(expected.locale).includes(wholesale[expected.locale])) throw Error(`Wholesale missing from home title: ${pathname}`);
      const descriptionKey = `${expected.locale}:${description}`;
      const previous = seenDescriptions.get(descriptionKey);
      if (previous) throw Error(`Repeated search description: ${pathname} and ${previous}`);
      seenDescriptions.set(descriptionKey, pathname);
      if (isProduct) {
        const t = dictionaries[expected.locale];
        const name = title.replace(/ \| Sourcyo Apparel$/, '');
        if (!description.includes(name)) throw Error(`Product name missing from description: ${pathname}`);
        const colour = html.match(/<p\b[^>]*data-gallery-colour-label[^>]*>[^<]*? \/ ([^<]+)<\/p>/)?.[1];
        if (!colour || !description.toLocaleLowerCase(expected.locale).includes(` · ${t.pdpShownColour}: ${colour} · `.toLocaleLowerCase(expected.locale))) throw Error(`Description differs from gallery colour: ${pathname}`);
        const table = html.match(/<table\b[^>]*data-size-table\b[^>]*>([\s\S]*?)<\/table>/)?.[1];
        if (table) {
          const sizes = [...table.matchAll(/<th scope="row"[^>]*><bdi[^>]*>([^<]+)<\/bdi><\/th>/g)].map(m => m[1]);
          if (!sizes.length || !description.endsWith(t['seo.product.chart'].replace('{sizes}', sizes.join(' / ')))) throw Error(`Description differs from public size chart: ${pathname}`);
        } else if (!description.endsWith(t['seo.product.inquiry'])) throw Error(`Missing neutral product inquiry: ${pathname}`);
      }
      const images = meta.filter(a => a.property === 'og:image');
      if (images.length !== (photoPages.has(path) ? 1 : 0)) throw Error(`Share image count: ${pathname}`);
      if (images.length) {
        const image = new URL(images[0].content);
        const approved = path === '/private-label/' ? image.pathname === privateLabelMedia.front.src : ownerPhotos.has(image.pathname);
        if (image.href !== seoOrigin + image.pathname || !approved || !html.includes(`src="${image.pathname}"`)) throw Error(`Share image must be approved media on this page: ${pathname}`);
      }
    }
    count++;
    return { ...expected, canonical: canonical[0].href, alternates: Object.fromEntries(alternatives.map(a => [a.hreflang, a.href])) };
  });
  validateCluster(seoOrigin, path, pages);
}
const xml = read('sitemap.xml');
if (!xml.startsWith('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">') || !xml.endsWith('</urlset>')) throw Error('Invalid XML envelope');
const urls = [...xml.matchAll(/<url><loc>([^<]+)<\/loc><\/url>/g)].map(m => m[1]);
if (xml.replace(/^.*?<urlset[^>]*>/, '').replace('</urlset>', '').replace(/<url><loc>[^<]+<\/loc><\/url>/g, '') !== '') throw Error('Unexpected XML fields');
validateSitemap(seoOrigin, publishedPaths, urls);
if (/UNKNOWN|pages\.dev|preview/i.test(xml)) throw Error('Unsafe sitemap');
if (read('robots.txt') !== `User-agent: *\nAllow: /\nSitemap: ${seoOrigin}/sitemap.xml\n`) throw Error('Crawler policy');
console.log(`PASS: ${count} real HTML pages; reciprocal canonical/hreflang, OG, no unsupported JSON-LD; ${urls.length} XML URLs; crawler access.`);

// Release acceptance uses the actual bytes, including the compiled worker and all locale RFQs.
if (isProduction) {
  for (const file of files(root)) {
    if (readFileSync(file).includes(Buffer.from('example.invalid'))) throw Error(`Production example.invalid: ${file}`);
  }
  const siteKey = process.env.PUBLIC_TURNSTILE_SITE_KEY?.trim();
  if (!siteKey) throw Error('Production public Turnstile site key missing');
  const policies = [...headers.matchAll(/^\s*Content-Security-Policy:\s*(.+)$/gmi)].map(m => m[1]);
  // The generated /* policy covers every locale, including every page containing an RFQ.
  if (!/^\/\*\r?\n(?:[ \t]+[^\n]*\r?\n)*[ \t]+Content-Security-Policy:/m.test(headers) || policies.length !== 1) throw Error('Production global CSP missing');
  for (const directive of ['script-src', 'frame-src']) {
    const sources = policies[0].split(';').map(s => s.trim()).find(s => s.startsWith(`${directive} `))?.split(/\s+/).slice(1);
    if (!sources?.includes('https://challenges.cloudflare.com')) throw Error(`Production Turnstile CSP ${directive}`);
  }
  for (const locale of locales) {
    const html = read(join(locale === 'en' ? '' : locale, 'contact/index.html'));
    const widgets = [...html.matchAll(/<div\b[^>]*>/g)].map(m => attrs(m[0])).filter(a => a.class?.split(/\s+/).includes('cf-turnstile'));
    if (widgets.length !== 1 || widgets[0]['data-sitekey'] !== siteKey || !html.includes('src="https://challenges.cloudflare.com/turnstile/v0/api.js"')) throw Error(`Production Turnstile widget: ${locale}`);
  }
  console.log('PASS: production dist has no example.invalid; eight contact widgets use the public key; global CSP allows Turnstile script and frame.');
}
