The supplied brand identity board is preserved as `santo-desmadre-brand-identity-board.png`. It is one raster image containing the logo and other brand examples. Separate original logo and font files are still needed.

The WebP, social preview, icon, and playlist cover files (`covers/`) are generated from the original board. Run `npm run assets:brand` after changing the source board.

The refined standalone logo is `santo-desmadre-logo-commercial.png`. Its website and social preview versions are generated with `node scripts/generate-commercial-logo-assets.mjs` using Node 22.23.4 or later. Keep the source artwork.
