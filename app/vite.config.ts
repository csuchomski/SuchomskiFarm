import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'

/**
 * The farm's own domain, suchomskifarm.com, with nothing of its own at the
 * root yet. The store's build puts a page there (and as the site's 404) that
 * sends the visitor on to the store, so the bare domain and any mistyped
 * address both end up somewhere useful. A farm homepage would replace it.
 */
const toStore = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Suchomski Family Farm</title>
    <meta http-equiv="refresh" content="0; url=/store/" />
    <link rel="canonical" href="/store/" />
    <script>location.replace("/store/" + location.search + location.hash);</script>
  </head>
  <body>
    <p><a href="/store/">Suchomski Family Farm · Farm store</a></p>
  </body>
</html>
`

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // `vite build --mode store` is the farm store's own site: StoreApp in place
  // of App (VITE_STORE_ONLY, from .env.store), served at
  // suchomskifarm.com/store/, and the farm's name on the browser tab rather
  // than Grazerbook's. See docs/store-site.md.
  const store = mode === 'store'
  return {
    plugins: [
      react(),
      {
        name: 'store-site',
        // A clean folder: the store's build fills only dist-store/store/, so
        // nothing else would clear the redirect pages written beside it.
        buildStart: () => {
          if (store) rmSync('dist-store', { recursive: true, force: true })
        },
        transformIndexHtml: (html: string) =>
          store ? html.replace('<title>Grazerbook</title>', '<title>Suchomski Family Farm · Farm store</title>') : html,
        closeBundle: () => {
          if (!store) return
          // public/CNAME names grazerbook.com. Pages ignores it in an Actions
          // deployment, but the store's site shouldn't carry another site's name.
          rmSync('dist-store/store/CNAME', { force: true })
          mkdirSync('dist-store', { recursive: true })
          writeFileSync('dist-store/index.html', toStore)
          writeFileSync('dist-store/404.html', toStore)
        },
      },
    ],
    build: store ? { outDir: 'dist-store/store' } : undefined,
    // grazerbook.com is served from the apex, so assets are root-relative.
    // This was '/SuchomskiFarm/' while the site lived at
    // csuchomski.github.io/SuchomskiFarm/, where every asset needed the
    // repo-name prefix.
    //
    // The two changes are a pair: `public/CNAME` is what tells Pages the site
    // answers to grazerbook.com, and it has to be in the published artifact
    // because this repo deploys `app/dist` through Actions rather than from a
    // branch. Change the base without the CNAME and the domain serves nothing;
    // change the CNAME without the base and every asset 404s.
    //
    // The store is served under /store/ on suchomskifarm.com, so its assets
    // carry that prefix. Its site deploys through Actions too, so the domain
    // is set in that repository's Pages settings and needs no CNAME file.
    base: store ? '/store/' : '/',
  }
})
