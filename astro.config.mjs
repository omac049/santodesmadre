import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { readFile, readdir, unlink } from 'node:fs/promises';

// Omit unlisted supplier mockups from built artifacts in every mode.
const listedImages = {
  name: 'listed-product-images',
  hooks: {
    'astro:build:done': async ({dir}) => {
      const page = await readFile(new URL('index.html',dir), 'utf8');
      // Only ship responsive sizes for views that belong to a listed product or variant.
      const photos = new URL('ruido/', dir);
      for (const name of await readdir(photos)) {
        const detail = name.replace(/-(540|1080)\.webp$/, '-2000.webp');
        if (!page.includes('/ruido/' + detail + '"')) await unlink(new URL(name, photos));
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
  integrations: [listedImages, sitemap({filter: page => !['/merch/', '/admin/'].includes(new URL(page).pathname)})],
});
