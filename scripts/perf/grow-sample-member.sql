-- Grows the local sample member (scripts/seed-local.js, 86 transactions) to 5,160
-- transactions over two years, about 215 a month. Local test database only.
BEGIN;
SELECT setseed(0.42); -- the same amounts every time
CREATE TEMP TABLE src AS SELECT t.*, m.cash_account_id, m.cash_account_reference FROM transactions t LEFT JOIN transaction_manual_accounts m ON m.transaction_id=t.id;
CREATE TEMP TABLE newt AS
SELECT nextval('transactions_id_seq') AS id, s.user_id, s.description,
       round((s.amount * (0.85 + 0.3*random()))::numeric, 2) AS amount, s.status,
       (s.post_date - (p*60) - (c*3))::date AS post_date, s.cash_account_id, s.cash_account_reference
FROM src s, generate_series(0,11) p, generate_series(0,4) c
WHERE NOT (p=0 AND c=0);
INSERT INTO transactions (id,user_id,description,amount,status,post_date) SELECT id,user_id,description,amount,status,post_date FROM newt;
INSERT INTO transaction_manual_accounts (transaction_id,user_id,cash_account_id,cash_account_reference) SELECT id,user_id,cash_account_id,cash_account_reference FROM newt WHERE cash_account_id IS NOT NULL OR cash_account_reference IS NOT NULL;
COMMIT;
ANALYZE;
