# The farm store on its own domain

The farm store is part of the Grazerbook app (`grazerbook.com/#/shop`). It is
also published as a site of its own, on the farm's domain, so customers never
see Grazerbook.

## How it works

- **One app, two builds.** `npm run build` makes grazerbook.com (`app/dist`).
  `npm run build:store` makes the store's site (`app/dist-store`): the same
  code with `VITE_STORE_ONLY=true` (from `app/.env.store`), which renders
  `src/StoreApp.tsx` — every address is the store, and none of the farm's
  pages are in the bundle. The browser tab reads "Suchomski Family Farm · Farm
  store".
- **Two GitHub Pages sites.** Pages gives a site one custom domain, and
  grazerbook.com has this repository's. The store's site is published from
  `csuchomski/suchomski-farm-store`, which holds only a workflow
  (`docs/store-site/deploy.yml` here). It checks out this repository, runs
  `build:store`, and deploys.
- **Kept in step.** After every grazerbook.com deploy, this repository's
  deploy asks the store's to rebuild (the `store` job in
  `.github/workflows/deploy.yml`). That needs the `STORE_DEPLOY_TOKEN` secret.
  Without it the store's site still rebuilds once a day, and can be run by
  hand from its Actions tab.
- **One database.** Both sites use the same Supabase project, so products,
  orders, schedules, jars and customers are the same on both. Browsers keep a
  sign-in per domain, so a customer signs in once on the new address.

## Setting it up

1. **Create the repository** `csuchomski/suchomski-farm-store` on GitHub —
   **public** (Pages on a private repository needs a paid plan), empty.
2. **Add the workflow**: `docs/store-site/deploy.yml` from here, as
   `.github/workflows/deploy.yml` there.
3. **Turn on Pages there**: Settings → Pages → Source: **GitHub Actions**.
   Then Custom domain: the farm's domain, and tick **Enforce HTTPS** once it
   is offered (it can take a while after the DNS change).
4. **DNS**, at the company the domain is registered with:

   | Type  | Name | Value |
   |-------|------|-------|
   | A     | @    | 185.199.108.153 |
   | A     | @    | 185.199.109.153 |
   | A     | @    | 185.199.110.153 |
   | A     | @    | 185.199.111.153 |
   | AAAA  | @    | 2606:50c0:8000::153 |
   | AAAA  | @    | 2606:50c0:8001::153 |
   | AAAA  | @    | 2606:50c0:8002::153 |
   | AAAA  | @    | 2606:50c0:8003::153 |
   | CNAME | www  | csuchomski.github.io |

   Remove any other A, AAAA or forwarding records on `@` and `www` first.
5. **Supabase**: Authentication → URL Configuration → Redirect URLs: add
   `https://<the farm's domain>`. Sign-up confirmation emails then bring a
   customer back to the store's address (the shop sends `emailRedirectTo` as
   the address they signed up on); without it they land on the project's site
   URL.
6. **Automatic rebuilds** (optional, recommended): create a fine-grained
   personal access token — repository access: only
   `suchomski-farm-store`; permission: Contents, read and write — and add it
   to *this* repository as the Actions secret `STORE_DEPLOY_TOKEN`.
7. **First deploy**: run the workflow from the store repository's Actions
   tab, or deploy grazerbook.com.
