-- =====================================================================================
-- FUTURR ERP - PREVENT DOUBLE-COUNTING LIABILITIES ALREADY RECORDED IN EXPENSES
-- =====================================================================================

ALTER TABLE liabilities
  ADD COLUMN IF NOT EXISTS "recorded_in_expenses" BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS "linked_expense_id" BIGINT REFERENCES expenses(id) ON DELETE SET NULL;

-- Link & mark the 3 historical Paid liabilities that were also submitted as Approved expenses
UPDATE liabilities l
SET "recorded_in_expenses" = true, "linked_expense_id" = 52
WHERE l.id = 6 AND l.amount = 19000 AND EXISTS (SELECT 1 FROM expenses e WHERE e.id = 52 AND e."totalAmount" = 19000);

UPDATE liabilities l
SET "recorded_in_expenses" = true, "linked_expense_id" = 58
WHERE l.id = 12 AND l.amount = 106000 AND EXISTS (SELECT 1 FROM expenses e WHERE e.id = 58 AND e."totalAmount" = 106000);

UPDATE liabilities l
SET "recorded_in_expenses" = true, "linked_expense_id" = 48
WHERE l.id = 13 AND l.amount = 5000 AND EXISTS (SELECT 1 FROM expenses e WHERE e.id = 48 AND e."totalAmount" = 5000);
