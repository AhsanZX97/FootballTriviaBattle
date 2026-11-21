-- France Striker: a third premium striker beside Portugal (0022) and Brazil (0023).
-- Mirrors src/services/shopCatalogue.ts; purchase_item charges this price.

insert into shop_items (id, slot, name, price) values
  ('striker_mbappe', 'striker', 'France Striker', 1000);

