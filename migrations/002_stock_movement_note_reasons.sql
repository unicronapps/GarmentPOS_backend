-- Manual stock add/remove: a note column and more removal reasons.
-- Safe to run more than once.
--   node scripts/migrate.js migrations/002_stock_movement_note_reasons.sql

ALTER TABLE stock_movements
  ADD COLUMN IF NOT EXISTS note text;

ALTER TABLE stock_movements
  DROP CONSTRAINT IF EXISTS stock_movements_reason_check;
ALTER TABLE stock_movements
  ADD CONSTRAINT stock_movements_reason_check
    CHECK (reason IN ('purchase', 'sale', 'return', 'damage', 'correction',
                      'lost', 'supplier_return', 'other'));
