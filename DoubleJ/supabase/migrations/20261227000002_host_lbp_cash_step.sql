-- DoubleJ takes LBP in 1,000-LL notes: every LBP payment is recorded to the nearest 1,000.
-- Must equal `currencies.secondary.cashStep` in lib/acorn-pos.ts.
update acorn_pos_settings set lbp_cash_step = 1000, updated_at = now() where id = 1;
