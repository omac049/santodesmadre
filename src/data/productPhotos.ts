// Printful exports are square. Keep the original resolution for product detail and schema.
export const hasDetail = (src: string) => src.startsWith('/ruido/') && /-(?:2000|800)\.webp$/.test(src);
export const thumbnail = (src: string) => hasDetail(src) ? src.replace(/-(?:2000|800)\.webp$/, '-540.webp') : src;

export function gridPhoto(src: string) {
  if (!hasDetail(src)) return { src };
  // Avoid cached misses from the first release of the 800px catalog.
  const small = thumbnail(src) + (src.endsWith('-800.webp') ? '?v=2' : '');
  const largeWidth = src.endsWith('-800.webp') ? 800 : 1080;
  const large = src.replace('-2000.webp', '-1080.webp');
  return {
    src: small,
    srcset: `${small} 540w, ${large} ${largeWidth}w`,
    sizes: 'auto, (max-width: 700px) 50vw, (max-width: 1020px) 33vw, (max-width: 1400px) 25vw, 316px',
  };
}
