import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { readFile, readdir, unlink } from 'node:fs/promises';

// Omit unlisted supplier mockups from built artifacts in every mode.
const listedImages = {
  name: 'listed-product-images',
  hooks: {
    'astro:build:done': async ({dir}) => {
      const page = await readFile(new URL('index.html',dir), 'utf8');
      // Keep the actual filenames in src, srcset, gallery buttons and bag data.
      // A listed 540px thumbnail can belong to an 800px or a 2000px original.
      const listed = new Set(Array.from(page.matchAll(/\/ruido\/([\w.-]+\.webp)\b/g), m => m[1]));
      const photos = new URL('ruido/', dir);
      for (const name of await readdir(photos)) {
        // Color changes can request responsive sizes after the page loads.
        const original = name.replace(/-(?:540|1080)\.webp$/, '-2000.webp');
        if (!listed.has(name) && !listed.has(original)) await unlink(new URL(name, photos));
      }
      const folder = new URL('proofs/',dir);
      for (const name of await readdir(folder)) {
        if (/^\d+[a-z]*\.png$/.test(name) && !page.includes('/proofs/' + name + '"')) {
          await unlink(new URL(name,folder));
        }
      }
    },
  },
};

export default defineConfig({
  site: 'https://santodesmother.com',
  integrations: [listedImages, sitemap({filter: page => !new URL(page).pathname.startsWith('/products/') && !['/merch/', '/admin/'].includes(new URL(page).pathname)})],
});
