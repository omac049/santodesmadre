// Printful exports are square. Keep the original resolution for product detail and schema.
export const hasDetail = (src: string) => src.startsWith('/ruido/') && src.endsWith('-2000.webp');
export const thumbnail = (src: string) => hasDetail(src) ? src.replace('-2000.webp', '-540.webp') : src;

export function gridPhoto(src: string) {
  if (!hasDetail(src)) return { src };
  const small = thumbnail(src);
  const large = src.replace('-2000.webp', '-1080.webp');
  return {
    src: small,
    srcset: `${small} 540w, ${large} 1080w`,
    sizes: 'auto, (max-width: 700px) 50vw, (max-width: 1020px) 33vw, (max-width: 1400px) 25vw, 316px',
  };
}
