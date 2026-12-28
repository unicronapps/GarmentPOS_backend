-- Per-store colours and sizes, plus category/colour/size snapshots on sale lines.
-- Safe to run more than once.
--   node scripts/migrate.js migrations/001_store_colors_sizes.sql

-- 1. MASTER LISTS (defaults that get copied into a store)
CREATE TABLE IF NOT EXISTS master_colors (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  hex        text,
  family     text,
  sort_order int  NOT NULL DEFAULT 100,
  used_for   text NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS master_colors_type_name_key
  ON master_colors (used_for, lower(name));

CREATE TABLE IF NOT EXISTS master_sizes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  size_group text NOT NULL,
  label      text NOT NULL,
  sort_order int  NOT NULL DEFAULT 100,
  used_for   text NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS master_sizes_type_group_label_key
  ON master_sizes (used_for, size_group, lower(label));

-- 2. STORE LISTS
CREATE TABLE IF NOT EXISTS store_colors (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id        uuid NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  master_color_id uuid REFERENCES master_colors(id) ON DELETE SET NULL,
  name            text NOT NULL,
  hex             text,
  family          text,
  sort_order      int NOT NULL DEFAULT 100,
  is_active       boolean NOT NULL DEFAULT true,
  UNIQUE (store_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS store_colors_store_name_key
  ON store_colors (store_id, lower(name));

CREATE TABLE IF NOT EXISTS store_sizes (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id       uuid NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  master_size_id uuid REFERENCES master_sizes(id) ON DELETE SET NULL,
  size_group     text NOT NULL,
  label          text NOT NULL,
  sort_order     int NOT NULL DEFAULT 100,
  is_active      boolean NOT NULL DEFAULT true,
  UNIQUE (store_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS store_sizes_store_group_label_key
  ON store_sizes (store_id, size_group, lower(label));

-- 3. NEW COLUMNS
ALTER TABLE stores
  ADD COLUMN IF NOT EXISTS business_types text[] NOT NULL DEFAULT '{garments}';

ALTER TABLE variants
  ADD COLUMN IF NOT EXISTS color_id uuid,
  ADD COLUMN IF NOT EXISTS size_id  uuid;

ALTER TABLE variants
  DROP CONSTRAINT IF EXISTS variants_color_fkey,
  DROP CONSTRAINT IF EXISTS variants_size_fkey;
ALTER TABLE variants
  ADD CONSTRAINT variants_color_fkey
    FOREIGN KEY (store_id, color_id) REFERENCES store_colors (store_id, id),
  ADD CONSTRAINT variants_size_fkey
    FOREIGN KEY (store_id, size_id) REFERENCES store_sizes (store_id, id);

ALTER TABLE sale_items
  ADD COLUMN IF NOT EXISTS category_id uuid,
  ADD COLUMN IF NOT EXISTS category    text,
  ADD COLUMN IF NOT EXISTS color_id    uuid,
  ADD COLUMN IF NOT EXISTS colour      text,
  ADD COLUMN IF NOT EXISTS size_id     uuid,
  ADD COLUMN IF NOT EXISTS size        text;

ALTER TABLE sale_items
  DROP CONSTRAINT IF EXISTS sale_items_category_fkey,
  DROP CONSTRAINT IF EXISTS sale_items_color_fkey,
  DROP CONSTRAINT IF EXISTS sale_items_size_fkey;
ALTER TABLE sale_items
  -- SET NULL so an old bill never blocks deleting a category; the name stays.
  ADD CONSTRAINT sale_items_category_fkey
    FOREIGN KEY (category_id) REFERENCES categories (id) ON DELETE SET NULL,
  ADD CONSTRAINT sale_items_color_fkey
    FOREIGN KEY (store_id, color_id) REFERENCES store_colors (store_id, id),
  ADD CONSTRAINT sale_items_size_fkey
    FOREIGN KEY (store_id, size_id) REFERENCES store_sizes (store_id, id);

-- 4. FILL OLD SALE LINES
UPDATE sale_items si
SET colour      = v.colour,
    size        = v.size,
    color_id    = v.color_id,
    size_id     = v.size_id,
    category_id = p.category_id,
    category    = COALESCE(
      (SELECT c.name FROM categories c WHERE c.id = p.category_id),
      p.category
    )
FROM variants v
JOIN products p ON p.id = v.product_id
WHERE si.variant_id = v.id AND si.colour IS NULL;

-- 5. DEFAULTS: GARMENTS
INSERT INTO master_colors (name, hex, family, sort_order, used_for) VALUES
  ('Black',       '#000000', 'Black',  1,  'garments'),
  ('White',       '#FFFFFF', 'White',  2,  'garments'),
  ('Grey',        '#808080', 'Grey',   3,  'garments'),
  ('Blue',        '#1E5AA8', 'Blue',   4,  'garments'),
  ('Navy',        '#000080', 'Blue',   5,  'garments'),
  ('Red',         '#D00000', 'Red',    6,  'garments'),
  ('Maroon',      '#800000', 'Red',    7,  'garments'),
  ('Pink',        '#FF69B4', 'Pink',   8,  'garments'),
  ('Green',       '#008000', 'Green',  9,  'garments'),
  ('Yellow',      '#FFD700', 'Yellow', 10, 'garments'),
  ('Orange',      '#FF7F00', 'Orange', 11, 'garments'),
  ('Purple',      '#800080', 'Purple', 12, 'garments'),
  ('Brown',       '#7B4B2A', 'Brown',  13, 'garments'),
  ('Beige',       '#E8DCC4', 'Brown',  14, 'garments'),
  ('Multicolour', NULL,      'Multi',  15, 'garments'),
  ('No Colour',   NULL,      'None',   99, 'garments')
ON CONFLICT DO NOTHING;

INSERT INTO master_sizes (size_group, label, sort_order, used_for) VALUES
  ('Letter', 'XS',  1, 'garments'),
  ('Letter', 'S',   2, 'garments'),
  ('Letter', 'M',   3, 'garments'),
  ('Letter', 'L',   4, 'garments'),
  ('Letter', 'XL',  5, 'garments'),
  ('Letter', 'XXL', 6, 'garments'),
  ('Letter', '3XL', 7, 'garments'),
  ('Waist', '28', 1, 'garments'),
  ('Waist', '30', 2, 'garments'),
  ('Waist', '32', 3, 'garments'),
  ('Waist', '34', 4, 'garments'),
  ('Waist', '36', 5, 'garments'),
  ('Waist', '38', 6, 'garments'),
  ('Waist', '40', 7, 'garments'),
  ('Kids', '2-3Y',   1, 'garments'),
  ('Kids', '4-5Y',   2, 'garments'),
  ('Kids', '6-7Y',   3, 'garments'),
  ('Kids', '8-9Y',   4, 'garments'),
  ('Kids', '10-11Y', 5, 'garments'),
  ('Kids', '12-13Y', 6, 'garments'),
  ('Free Size', 'Free Size', 1, 'garments')
ON CONFLICT DO NOTHING;

-- 6. DEFAULTS: FOOTWEAR (UK sizing)
INSERT INTO master_colors (name, hex, family, sort_order, used_for) VALUES
  ('Black',       '#000000', 'Black',  1,  'footwear'),
  ('White',       '#FFFFFF', 'White',  2,  'footwear'),
  ('Grey',        '#808080', 'Grey',   3,  'footwear'),
  ('Brown',       '#7B4B2A', 'Brown',  4,  'footwear'),
  ('Tan',         '#B5763A', 'Brown',  5,  'footwear'),
  ('Blue',        '#1E5AA8', 'Blue',   6,  'footwear'),
  ('Red',         '#D00000', 'Red',    7,  'footwear'),
  ('Pink',        '#FF69B4', 'Pink',   8,  'footwear'),
  ('Golden',      '#D4AF37', 'Golden', 9,  'footwear'),
  ('Multicolour', NULL,      'Multi',  10, 'footwear'),
  ('No Colour',   NULL,      'None',   99, 'footwear')
ON CONFLICT DO NOTHING;

INSERT INTO master_sizes (size_group, label, sort_order, used_for)
SELECT 'UK Men', n::text, n, 'footwear' FROM generate_series(6, 11) AS n
UNION ALL
SELECT 'UK Women', n::text, n, 'footwear' FROM generate_series(3, 8) AS n
UNION ALL
SELECT 'UK Kids', n::text, n, 'footwear' FROM generate_series(1, 5) AS n
ON CONFLICT DO NOTHING;

-- 7. DEFAULTS: LADIES SUIT
INSERT INTO master_colors (name, hex, family, sort_order, used_for) VALUES
  ('Black',       '#000000', 'Black',  1,  'ladies_suit'),
  ('White',       '#FFFFFF', 'White',  2,  'ladies_suit'),
  ('Cream',       '#FFF1D0', 'White',  3,  'ladies_suit'),
  ('Beige',       '#E8DCC4', 'Brown',  4,  'ladies_suit'),
  ('Red',         '#D00000', 'Red',    5,  'ladies_suit'),
  ('Maroon',      '#800000', 'Red',    6,  'ladies_suit'),
  ('Wine',        '#722F37', 'Red',    7,  'ladies_suit'),
  ('Pink',        '#FF69B4', 'Pink',   8,  'ladies_suit'),
  ('Rani Pink',   '#E0218A', 'Pink',   9,  'ladies_suit'),
  ('Peach',       '#FFCBA4', 'Orange', 10, 'ladies_suit'),
  ('Orange',      '#FF7F00', 'Orange', 11, 'ladies_suit'),
  ('Mustard',     '#E1AD01', 'Yellow', 12, 'ladies_suit'),
  ('Yellow',      '#FFD700', 'Yellow', 13, 'ladies_suit'),
  ('Green',       '#008000', 'Green',  14, 'ladies_suit'),
  ('Mehendi',     '#6B7A2A', 'Green',  15, 'ladies_suit'),
  ('Firozi',      '#1CA9C9', 'Blue',   16, 'ladies_suit'),
  ('Sky Blue',    '#87CEEB', 'Blue',   17, 'ladies_suit'),
  ('Blue',        '#1E5AA8', 'Blue',   18, 'ladies_suit'),
  ('Navy',        '#000080', 'Blue',   19, 'ladies_suit'),
  ('Purple',      '#800080', 'Purple', 20, 'ladies_suit'),
  ('Grey',        '#808080', 'Grey',   21, 'ladies_suit'),
  ('Golden',      '#D4AF37', 'Golden', 22, 'ladies_suit'),
  ('Multicolour', NULL,      'Multi',  23, 'ladies_suit'),
  ('No Colour',   NULL,      'None',   99, 'ladies_suit')
ON CONFLICT DO NOTHING;

INSERT INTO master_sizes (size_group, label, sort_order, used_for) VALUES
  ('Unstitched', 'Unstitched', 1, 'ladies_suit'),
  ('Free Size',  'Free Size',  1, 'ladies_suit'),
  ('Stitched', 'S',   1, 'ladies_suit'),
  ('Stitched', 'M',   2, 'ladies_suit'),
  ('Stitched', 'L',   3, 'ladies_suit'),
  ('Stitched', 'XL',  4, 'ladies_suit'),
  ('Stitched', 'XXL', 5, 'ladies_suit'),
  ('Stitched', '3XL', 6, 'ladies_suit')
ON CONFLICT DO NOTHING;
