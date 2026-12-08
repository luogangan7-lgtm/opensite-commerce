import privateLabelMedia from '../private-label-media.json';
import homeMedia from '../home-media.json';
import aboutMedia from '../about-media.json';
import { digitalAlt } from '../src/data/imagery';
import { productSizeChart, visibleChartSizes } from '../src/data/size-charts';
import { dictionaries, type Key, type Locale } from '../src/i18n';

const landings: Record<string, [Key, Key, string?]> = {
  '/': ['seo.home.title', 'seo.home.description', homeMedia.find(m => m.id === 'factory-floor')?.src],
  '/collections/': ['seo.catalog.title', 'seo.catalog.description'],
  '/collections/zip-ups-jackets/': ['seo.zip.title', 'seo.zip.description'],
  '/collections/cotton430-hoodie/': ['seo.fleece.title', 'seo.fleece.description'],
  '/private-label/': ['seo.privateLabel.title', 'privateLabel.intro', privateLabelMedia.front.src],
  '/oem-odm/': ['seo.oem.title', 'seo.oem.description', aboutMedia.find(m => m.id === 'factory-floor')?.src],
  '/about-us/': ['seo.about.title', 'seo.about.description', aboutMedia.find(m => m.id === 'factory-portrait')?.src],
};

export function pageMetadata(path: string, locale: Locale, title: string, productImage?: string): { title: string; description: string; image?: string } {
  const t = dictionaries[locale], landing = landings[path];
  if (landing) return { title: t[landing[0]], description: t[landing[1]], image: landing[2] };

  const slug = path.match(/^\/products\/([^/]+)\/$/)?.[1];
  if (!slug) return { title, description: t.heroText };

  const parts = [title];
  const colour = productImage && digitalAlt(productImage, locale)?.split(';')[0];
  if (colour) parts.push(`${t.pdpShownColour}: ${colour}`);
  const chart = productSizeChart(slug);
  const sizes = chart && visibleChartSizes(chart).map(row => row.size).join(' / ');
  parts.push(sizes ? t['seo.product.chart'].replace('{sizes}', sizes) : t['seo.product.inquiry']);
  return { title, description: parts.join(' · ') };
}
