-- 097 — hide a product from the store when it's out
--
-- STATUS: run 2026-12-24
--
-- A product with nothing to sell still showed in the store, greyed out,
-- with its weekly-pickup sign-up. products.hide_when_empty takes it off the
-- shelf while nothing is available (on hand less reserved is 0), and puts
-- it back as soon as there is. Off for every product until the farm turns
-- it on, so nothing changes by itself.
--
-- Readable by customers like the rest of the row (products_read): the
-- store decides what to show from it. Written by owners only ("farmer
-- manages products").

alter table public.products
  add column if not exists hide_when_empty boolean not null default false;

comment on column public.products.hide_when_empty is
  'Hide from the store while nothing is available to buy (097).';
