import { cards } from './studioMerch';
import { merchLive } from './shopStatus';

// schema.org Product data for /merch/. Offers are only emitted while the live shop is on,
// so search engines never show a price for something that cannot be bought.
export function merchStructuredData(siteUrl: string): Record<string, unknown>[] {
  const shopUrl = `${siteUrl}merch/`;
  const products = cards.map((product) => {
    const url = shopUrl + '#' + product.key;
    const cents = product.variants.map((v) => v.cents);
    const low = (Math.min(...cents) / 100).toFixed(2);
    const high = (Math.max(...cents) / 100).toFixed(2);
    return {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: `Santo Desmadre ${product.name}`,
      description: [product.copy, product.name, product.chapter ?? 'Sacred Heart', product.detail].filter(Boolean).join(' · '),
      sku: product.defaultVariant,
      image: new URL(product.image, siteUrl).href,
      url,
      brand: { '@type': 'Brand', name: 'Santo Desmadre' },
      ...(merchLive
        ? {
            offers: {
              '@type': 'AggregateOffer',
              priceCurrency: 'USD',
              lowPrice: low,
              highPrice: high,
              offerCount: product.variants.length,
              availability: 'https://schema.org/InStock',
              url,
            },
          }
        : {}),
    };
  });
  return [
    ...products,
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: siteUrl },
        { '@type': 'ListItem', position: 2, name: 'Merch', item: shopUrl },
      ],
    },
  ];
}
