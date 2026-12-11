-- Decisões guardam o motivo e a data para revisar.
ALTER TABLE closing_items ADD COLUMN context TEXT;
ALTER TABLE closing_items ADD COLUMN revisit_on TEXT;
