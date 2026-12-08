import homeMedia from '../home-media.json';
import aboutMedia from '../about-media.json';
import { products } from '../src/data/catalog';
import { primaryColour } from '../src/data/gallery';
import { colourFamily } from '../src/data/shop';
import { productSizeChart, visibleChartSizes } from '../src/data/size-charts';
import { dictionaries, type Key, type Locale } from '../src/i18n';

const landings: Record<string, [Key, Key, string?]> = {
  '/': ['seo.home.title', 'seo.home.description', homeMedia.find(m => m.id === 'factory-floor')?.src],
  '/collections/': ['seo.catalog.title', 'seo.catalog.description'],
  '/collections/zip-ups-jackets/': ['seo.zip.title', 'seo.zip.description'],
  '/collections/cotton430-hoodie/': ['seo.fleece.title', 'seo.fleece.description'],
  '/oem-odm/': ['seo.oem.title', 'seo.oem.description', aboutMedia.find(m => m.id === 'factory-floor')?.src],
  '/about-us/': ['seo.about.title', 'seo.about.description', aboutMedia.find(m => m.id === 'factory-portrait')?.src],
};

export function pageMetadata(path: string, locale: Locale, title: string): { title: string; description: string; image?: string } {
  const t = dictionaries[locale], landing = landings[path];
  if (landing) return { title: t[landing[0]], description: t[landing[1]], image: landing[2] };

  const product = path.startsWith('/products/') && products.find(p => path === `/products/${p.slug}/`);
  if (!product) return { title, description: t.heroText };

  const parts = [title];
  const colour = colourFamily[primaryColour(product.images) ?? ''];
  if (colour) parts.push(`${t.pdpShownColour}: ${t[`cp-shop/colour-${colour}`]}`);
  const chart = productSizeChart(product.slug);
  const sizes = chart && visibleChartSizes(chart).map(row => row.size).join(' / ');
  parts.push(sizes ? t['seo.product.chart'].replace('{sizes}', sizes) : t['seo.product.inquiry']);
  return { title, description: parts.join(' · ') };
}
