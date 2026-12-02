ALTER TABLE days ADD COLUMN closing_confirmed INTEGER NOT NULL DEFAULT 0
    CHECK (closing_confirmed IN (0, 1));

UPDATE days SET closing_confirmed = 1
WHERE EXISTS (SELECT 1 FROM closing_items WHERE day = days.date);
