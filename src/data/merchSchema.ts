import { cards, type StoreCard } from './studioMerch';
import { merchLive, offersEnabled } from './shopStatus';
import { usd, fromPrice } from './merch';

const context = 'https://schema.org';
const brand = { '@type': 'Brand', name: 'Santo Desmadre' };

export const productSlug = (p: StoreCard) => p.name.normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const productPath = (p: StoreCard) => '/products/' + productSlug(p) + '/';
export const productSummary = (p: StoreCard) => {
  const low = fromPrice(p);
  const price = p.variants.some(v => v.cents !== low) ? 'From ' + usd(low) : usd(low);
  return [p.name, p.chapter, p.detail, price].filter(Boolean).join(' · ') + '. Made to order by Santo Desmadre. Ships within the US.';
};

// Publish storewide terms once. Quotes below the threshold depend on the address
// and cart. The claims policy is not a blanket 30-day return window.
export function storePolicies(site: string) {
  return {
    hasMerchantReturnPolicy: {
      '@type': 'MerchantReturnPolicy', applicableCountry: 'US',
      merchantReturnLink: new URL('/returns/', site).href,
    },
    ...(offersEnabled && { hasShippingService: {
      '@type': 'ShippingService', name: 'Free standard US shipping on $65+ before discounts and tax',
      url: new URL('/shipping/', site).href,
      shippingConditions: {
        '@type': 'ShippingConditions',
        shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'US' },
        orderValue: { '@type': 'MonetaryAmount', minValue: 65, currency: 'USD' },
        shippingRate: { '@type': 'MonetaryAmount', value: 0, currency: 'USD' },
      },
    } }),
  };
}

export function merchStructuredData(site: string): Record<string, unknown>[] {
  return [{
    '@context': context, '@type': 'CollectionPage', url: site, name: 'Santo Desmadre Shop',
    mainEntity: {
      '@type': 'ItemList', numberOfItems: cards.length,
      itemListElement: cards.map((p, i) => ({
        '@type': 'ListItem', position: i + 1, name: p.name,
        url: new URL(merchLive ? productPath(p) : '#' + p.key, site).href,
      })),
    },
  }];
}

export function productStructuredData(p: StoreCard, site: string): Record<string, unknown>[] {
  if (!merchLive) return [];
  const url = new URL(productPath(p), site).href;
  const grouped = p.variants.length > 1;
  const description = [p.name, p.detail, p.copy].filter(Boolean).join(' · ');
  const variants = p.variants.map(v => {
    const link = grouped ? url + '?variant=' + encodeURIComponent(v.id) : url;
    return {
      '@type': 'Product', name: grouped ? p.name + ' — ' + v.label : p.name,
      sku: v.id, url: link, image: new URL(v.img || p.image, site).href,
      description, brand, ...(grouped && { size: v.label }),
      offers: {
        '@type': 'Offer', url: link, priceCurrency: 'USD', price: (v.cents / 100).toFixed(2),
        availability: context + (v.available === false ? '/OutOfStock' : '/InStock'),
        itemCondition: context + '/NewCondition', eligibleRegion: 'US',
      },
    };
  });
  const entity = grouped ? {
    '@type': 'ProductGroup', productGroupID: p.key, name: p.name, url, description, brand,
    image: new URL(p.image, site).href, variesBy: [context + '/size'], hasVariant: variants,
  } : variants[0];
  return [
    { '@context': context, ...entity },
    { '@context': context, '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Shop', item: site },
      { '@type': 'ListItem', position: 2, name: p.name, item: url },
    ] },
  ];
}
