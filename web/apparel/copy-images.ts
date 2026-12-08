/** Deploy packaging only: exact green artifact + freshly reviewed sources -> isolated output, never a build. */
import { mkdirSync, readFileSync, writeFileSync, readdirSync, existsSync, realpathSync } from 'node:fs';
import { dirname, resolve, join, relative } from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { verifyBuildReceipt } from './build-receipt';
import products from './src/data/products.json';
import frozen from './design/collection-frozen.json';
import digital from './digital-sources.json';
import privateLabelMedia from './private-label-media.json';
import homeMedia from './home-media.json';
import aboutMedia from './about-media.json';
import serviceMedia from './service-media.json';
import contactMedia from './contact-media.json';
import details from './detail-sources.json';
import { packageDetails, readDetailLedger, copyFallbackImage } from './detail-images';
import { digitalDelivery, assertDetailDigest, imageDimensions, type DetailSource } from './image-plan';
import { assertSingleRelease, assertDigitalDigest, imagePlan, publishSlotMarkup, assertSlotReferences, type Review, type Approved } from './image-plan';
import { activeSlotInput, staticImages } from './image-plan';
import { packagingGate, htmlFiles, imageReferences } from './packaging-gate';
import { widths, imageBase } from './src/data/imagery';
import { packageDigital } from './digital-images';
const sharp = createRequire(import.meta.resolve('astro/package.json'))('sharp');
const common = execFileSync('git', ['rev-parse', '--git-common-dir'], { encoding: 'utf8' }).trim();
const sourceRoot = process.env.APPAREL_SOURCE_DIR || resolve(dirname(resolve(common)), 'work/apparel-b2b');
const hd = join(sourceRoot, 'hd'), destination = resolve(process.argv[2] || '');
// Clean CI includes only verified committed derivatives; other pre-existing img output is refused.
const committedImages = Object.values(privateLabelMedia);
const committedFiles = new Map([
  ...[...frozen.assets, ...frozen.catalog].flatMap(a => a.derivatives),
  ...committedImages,
].map(d => [d.src, d.sha256]));
const existingImages = existsSync(join(destination, 'img')) ? readdirSync(join(destination, 'img'), {recursive:true}).filter(p => /\.[a-z]+$/.test(String(p))).map(p => '/img/' + p) : [];
const invalidImages = existingImages.some(url => !committedFiles.has(url) || createHash('sha256').update(readFileSync(join(destination,url))).digest('hex') !== committedFiles.get(url));
if (!process.argv[2] || !existsSync(join(destination, 'index.html')) || invalidImages || existsSync(join(destination, 'deploy-manifest.json'))) throw Error('Pass a fresh downloaded apparel-dist directory');
const packagerSha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const build = verifyBuildReceipt(destination, packagerSha, process.env.APPAREL_BUILD_RECEIPT_SHA256 || '');
const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
packagingGate(destination);
const slotInput = activeSlotInput(json(join(hd, '_site/slots.json')));
const review: Review[] = readFileSync(join(hd, 'review.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
const detailLedger = readDetailLedger(sourceRoot);
const plan = imagePlan({ slots: slotInput, review, provenance: json(join(hd, '_site/provenance.json')), digital, detailLedger, details: details as DetailSource[], published: products.map(p => p.slug) });
const hash = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const safeInput = (root: string, path: string) => {
  const input = realpathSync(resolve(root, path));
  if (!input.startsWith(realpathSync(root) + '/')) throw Error('Source escaped approved directory');
  return input;
};
const files: { url: string; bytes: number; sha256: string; sourceSha256: string }[] = [];
const dimensions = new Map<string, { w: number; h: number }>(Object.entries(staticImages));
for (const {src, w, h, sourceSha256} of committedImages) {
  dimensions.set(src, { w, h });
  record(src, sourceSha256);
}
for (const url of Object.keys(staticImages)) record(url, hash(readFileSync(join(destination, url))));
function record(url: string, sourceSha256: string) {
  const data = readFileSync(join(destination, url));
  files.push({ url, bytes: data.length, sha256: hash(data), sourceSha256 });
}
// All digital models share the existing SHA-bound, isolated packaging pipeline.
for (const image of plan.digital) {
  if (image.acceptance.endsWith('/r5-one-visual-20261107/REPORT.md')) assertSingleRelease(readFileSync(safeInput(sourceRoot, image.acceptance), 'utf8'), image.key, image.sha256);
  const input = safeInput(sourceRoot, image.source), metadata = await sharp(input).metadata();
  assertDigitalDigest(image, hash(readFileSync(input)));
  if (!metadata.width || !metadata.height) throw Error(`Missing digital model geometry: ${image.key}`);
  dimensions.set(image.src, { w: metadata.width, h: metadata.height });
}
// Validate every G digest and native geometry before any image is copied.
for (const image of plan.details) {
  const input = safeInput(sourceRoot, image.source), metadata = await sharp(input).metadata();
  assertDetailDigest(image, hash(readFileSync(input)), detailLedger);
  dimensions.set(image.src, imageDimensions(image.role, metadata));
}
// Validate all review-bound originals before writing any deploy images.
for (const image of [...plan.slots, ...plan.packshots]) {
  const input = safeInput(hd, image.source), metadata = await sharp(input).metadata();
  if (hash(readFileSync(input)) !== image.sha256 || metadata.width !== image.w || metadata.height !== image.h) throw Error(`Reviewed source changed: ${image.id || image.slug}`);
}
for (const product of products) for (const image of [...product.images, ...product.size_chart.map(src => ({ src, web_sha256: '' }))]) {
  if (dimensions.has(image.src)) continue;
  const name = image.src.replace(/^\/img\//, '');
  if (!/^[a-z0-9-]+\/[a-z0-9-]+\.webp$/.test(name)) throw Error('Invalid published fallback path');
  const input = safeInput(join(sourceRoot, 'images'), name.replace(/^pullover-hoodie-/, 'aston-hoodie-'));
  const receipt = await copyFallbackImage(image, input, join(destination, image.src));
  dimensions.set(image.src, {w:receipt.w, h:receipt.h}); record(image.src, receipt.sha256);
}
for (const receipt of await packageDetails(plan.details, sourceRoot, destination, detailLedger)) {
  dimensions.set(receipt.src, {w:receipt.w, h:receipt.h});
  record(receipt.src, receipt.sourceSha256);
}
for (const image of [...plan.digital, ...homeMedia, ...aboutMedia, ...serviceMedia, ...frozen.assets, ...contactMedia]) {
  await packageDigital(image, sourceRoot, destination);
  for (const delivery of digitalDelivery(image)) {
    const outputMetadata = await sharp(join(destination, delivery.src)).metadata();
    dimensions.set(delivery.src, { w: outputMetadata.width!, h: outputMetadata.height! });
    record(delivery.src, delivery.sourceSha256);
  }
}
for (const image of [...plan.slots, ...plan.packshots]) {
  const input = safeInput(hd, image.source);
  mkdirSync(dirname(join(destination, image.src)), { recursive: true });
  if (image.id) {
    for (const width of widths) for (const format of ['avif', 'webp']) {
      const url = `${imageBase(image.id)}-${width}.${format}`;
      await sharp(input).resize({ width })[format]({ quality: format === 'avif' ? 50 : 76 }).toFile(join(destination, url));
      record(url, image.sha256);
    }
  } else {
    await sharp(input).resize({ width: 1024 }).webp({ quality: 82 }).toFile(join(destination, image.src));
    record(image.src, image.sha256);
  }
  dimensions.set(image.src, { w: image.w, h: image.h });
}
const replacements = new Map(plan.packshots.filter(image => !products.find(p => p.slug === image.slug)!.images[0].src.includes("/digital-")).map(image => [products.find(p => p.slug === image.slug)!.images[0].src, image.src]));
const html = htmlFiles(destination);
for (const file of html) {
  let text = publishSlotMarkup(readFileSync(file, 'utf8'), plan.slots);
  for (const [fallback, approved] of replacements) text = text.replaceAll(`"${fallback}"`, `"${approved}"`);
  text = text.replace(/<img\b[^>]*>/g, tag => {
    const src = tag.match(/\bsrc="([^"]+)"/)?.[1], size = src && dimensions.get(src);
    if (!size) throw Error(`Unpackaged image: ${relative(destination, file)} ${src}`);
    return tag.replace(/\s(?:width|height)="[^"]*"/g, '').replace(/\s*\/?>$/, ` width="${size.w}" height="${size.h}">`);
  });
  if (/(?:src|href|srcset)="[^"\n]*\bhd\//.test(text)) throw Error('Private HD path in HTML');
  writeFileSync(file, text);
}
// The external inventory, not a copied build-time list, determines deploy completeness.
const targets: Record<string, string[]> = { home: [''], collection: ['collections', ...new Set(products.map(p => `collections/${p.category}`))], about: ['about'], oem: ['about'], pdp: products.map(p => `products/${p.slug}`), contact: ['contact'] };
for (const locale of ['en', 'zh', 'es', 'fr', 'de', 'pt', 'ru', 'ar']) for (const page of Object.keys(slotInput)) {
  if (!targets[page]) throw Error('Unknown page slot');
  for (const route of targets[page]) assertSlotReferences(readFileSync(join(destination, locale === 'en' ? '' : locale, route, 'index.html'), 'utf8'), plan.slots, page);
}
for (const file of html) for (const match of readFileSync(file, 'utf8').matchAll(/<img\b[^>]*\bsrc="([^"]+)"/g)) {
  if (!existsSync(join(destination, match[1]))) throw Error(`Missing packaged image: ${relative(destination, file)} ${match[1]}`);
}
for (const file of html) for (const src of imageReferences(readFileSync(file,'utf8'))) {
 if (!existsSync(join(destination,src))) throw Error(`Missing packaged image reference: ${relative(destination,file)} ${src}`);
}
console.log(`PASS: ${html.length} HTML files; 0 missing <img> files; 0 missing srcset/data/JS image references`);
const receipt = (image: Approved) => ({ id: image.id, slug: image.slug, role: image.id ? 'illustrative' : image.role, src: image.src, sha256: image.sha256, w: image.w, h: image.h, rights: image.rights });
const manifest = { schema: 1, sha: build.sha, buildRunId: build.runId, buildReceiptSha256: process.env.APPAREL_BUILD_RECEIPT_SHA256, packagerSha, details: plan.details.map(({slug, role, colour, src, sha256}) => ({slug, role, colour, src, sha256, rights: 'ai-generated-illustrative', ...dimensions.get(src)})), slots: plan.slots.map(receipt), slotReviews: plan.slotReviews, packshots: plan.packshots.map(receipt), digital: plan.digital.map(image => ({slug:image.slug,role:image.role,src:image.src,sha256:image.sha256,rights:'ai-generated-illustrative',...dimensions.get(image.src),derivatives:digitalDelivery(image).map(({src,sourceSha256}) => ({src,sourceSha256,...dimensions.get(src)}))})), aboutMedia: aboutMedia.map(image => ({id:image.id,src:image.src,sha256:image.sha256,rights:image.rights,derivatives:digitalDelivery(image).map(({src,sourceSha256}) => ({src,sourceSha256,...dimensions.get(src)}))})), contactMedia: contactMedia.map(({id,src,sha256,rights}) => ({id,src,sha256,rights})), serviceMedia: serviceMedia.map(image => ({id:image.id,src:image.src,sha256:image.sha256,derivatives:digitalDelivery(image).map(({src,sourceSha256}) => ({src,sourceSha256,...dimensions.get(src)}))})), homeMedia: homeMedia.map(image => ({id:image.id,src:image.src,sha256:image.sha256,...(image.rights ? {rights:image.rights} : {}),...(image.crop ? {crop:image.crop} : {}),derivatives:digitalDelivery(image).map(({src,sourceSha256}) => ({src,sourceSha256,...dimensions.get(src)}))})), files };
writeFileSync(join(destination, 'deploy-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify({ sha: manifest.sha, slots: plan.slots.length, packshots: plan.packshots.map(p => p.slug), files: files.length, hero1024: files.filter(p => p.url.includes('illustrative_home_hero-1024')) }));
