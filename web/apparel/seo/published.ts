/** Published SEO inventory. Only catalog products corroborated by pinned identities enter the sitemap. */
import { products, categories } from '../src/data/catalog';
import { factPaths } from './contract';
export { buildOrigin as seoOrigin } from './mode';
export const publishedProductPaths = products.map(p => `/products/${p.slug}/`).filter(p => factPaths.includes(p));
export const publishedPaths = ['/', '/about-us/', '/collections/', '/contact/', '/oem-odm/', '/private-label/', '/sampling/', '/shipping/', '/privacy/', '/terms/', ...Object.keys(categories).map(c => `/collections/${c}/`), ...publishedProductPaths];
