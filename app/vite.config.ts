import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { rmSync } from 'node:fs'

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  // `vite build --mode store` is the farm store's own site: StoreApp in place
  // of App (VITE_STORE_ONLY, from .env.store), its own output folder, and the
  // farm's name on the browser tab rather than Grazerbook's.
  plugins: [
    react(),
    {
      name: "store-title",
      transformIndexHtml: (html: string) =>
        mode === "store" ? html.replace("<title>Grazerbook</title>", "<title>Suchomski Family Farm · Farm store</title>") : html,
    },
    {
      // public/CNAME names grazerbook.com. Pages ignores it in an Actions
      // deployment, but the store's site shouldn't carry another site's name.
      name: "store-no-cname",
      closeBundle: () => {
        if (mode === "store") rmSync("dist-store/CNAME", { force: true });
      },
    },
  ],
  build: mode === "store" ? { outDir: "dist-store" } : undefined,
  // Served from https://grazerbook.com/ — the apex, so assets are
  // root-relative. This was '/SuchomskiFarm/' while the site lived at
  // csuchomski.github.io/SuchomskiFarm/, where every asset needed the
  // repo-name prefix.
  //
  // The two changes are a pair: `public/CNAME` is what tells Pages the site
  // answers to grazerbook.com, and it has to be in the published artifact
  // because this repo deploys `app/dist` through Actions rather than from a
  // branch. Change the base without the CNAME and the domain serves nothing;
  // change the CNAME without the base and every asset 404s.
  //
  // The store's site deploys through Actions too, so its domain is set in
  // that repository's Pages settings and needs no CNAME file — Pages ignores
  // one in an Actions deployment. See docs/store-site.md.
  base: '/',
}))
