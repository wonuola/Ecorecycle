\set ON_ERROR_STOP 1
\pset footer off
-- ---------------------------------------------------------------- helpers
CREATE OR REPLACE FUNCTION public.t_as(p_email TEXT) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN PERFORM set_config('request.jwt.claim.sub', COALESCE((SELECT id::TEXT FROM auth.users WHERE email = p_email), ''), false); END $$;
CREATE OR REPLACE FUNCTION public.t_expect_error(p_label TEXT, p_sql TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RAISE EXCEPTION 'TEST FAILED (no error): %', p_label;
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM LIKE 'TEST FAILED%' THEN RAISE; END IF;
  RETURN 'PASS  ' || p_label || '  →  ' || SQLERRM;
END $$;
GRANT EXECUTE ON FUNCTION public.t_as(TEXT), public.t_expect_error(TEXT,TEXT) TO authenticated, anon;

-- ---------------------------------------------------------------- staff (owner sets roles)
INSERT INTO auth.users (email, raw_user_meta_data) VALUES
 ('owner@x.ng','{"name":"Owner"}'), ('buyer@x.ng','{"name":"Tunde Buyer"}'), ('gate@x.ng','{"name":"Gate Officer"}'),
 ('sort@x.ng','{"name":"Sorting Sup"}'), ('prod@x.ng','{"name":"Prod Sup"}'), ('fin@x.ng','{"name":"Finance"}'), ('adm@x.ng','{"name":"Admin"}');
UPDATE profiles SET is_active = true, role = CASE email WHEN 'owner@x.ng' THEN 'owner' WHEN 'buyer@x.ng' THEN 'procurement'
  WHEN 'gate@x.ng' THEN 'warehouse_officer' WHEN 'sort@x.ng' THEN 'sorting_supervisor' WHEN 'prod@x.ng' THEN 'production_supervisor'
  WHEN 'fin@x.ng' THEN 'finance' WHEN 'adm@x.ng' THEN 'admin' END;
\echo '1. New sign-up starts inactive viewer:'
INSERT INTO auth.users (email, raw_user_meta_data) VALUES ('stranger@x.ng', '{"name":"Stranger","role":"owner"}');
SELECT email, role, is_active FROM profiles WHERE email = 'stranger@x.ng';

SET ROLE anon;
\echo '2. Anonymous (public key only) sees nothing:'
SELECT (SELECT count(*) FROM settings) settings, (SELECT count(*) FROM lots) lots, (SELECT count(*) FROM profiles) profiles;
SELECT t_expect_error('anon cannot insert vendor', $$INSERT INTO vendors(name,type) VALUES ('x','vendor')$$);
SELECT t_expect_error('anon cannot raise fake alerts', $$SELECT raise_alert('x','critical','fake','fake')$$);
SELECT t_expect_error('anon cannot use old login', $$SELECT * FROM app_login('owner@ecorecycle.com','owner123')$$);
SELECT t_expect_error('anon cannot receive goods', $$SELECT receive_lot(gen_random_uuid(), 1, 0)$$);
RESET ROLE;

SET ROLE authenticated;
SELECT t_as('stranger@x.ng');
\echo '3. Inactive self-signup sees nothing:'
SELECT count(*) AS lots_visible FROM settings;

SELECT t_expect_error('staff cannot call internal batch function', $$SELECT assign_lot_to_batch(gen_random_uuid())$$);
SELECT t_as('fin@x.ng');
\echo '4. Finance issues ₦400,000 cash float to buyer'
INSERT INTO cash_floats (buyer_id, buyer_name, kind, amount, note) SELECT id, name, 'issue', 400000, 'Week 45 float' FROM profiles WHERE email='buyer@x.ng';

SELECT t_as('buyer@x.ng');
\echo '5. Buyer records vendors and purchases'
INSERT INTO vendors (name, type, phone, account_number) VALUES ('Mama Kemi Collections','vendor','0801','0011223344'), ('Ilesa Road Scrap','vendor','0802','5566778899');
INSERT INTO lots (lot_number, vendor_id, purchase_date, expected_kg, price_per_kg, total_cost, sort_status, payment_channel, amount_paid)
  SELECT '', id, CURRENT_DATE, 2000, 200, 0, 'unsorted', 'cash_float', 400000 FROM vendors WHERE name='Mama Kemi Collections';
INSERT INTO lots (lot_number, vendor_id, purchase_date, expected_kg, price_per_kg, total_cost, sort_status, payment_channel, amount_paid)
  SELECT '', id, CURRENT_DATE, 1800, 260, 0, 'sorted', 'bank_transfer', 0 FROM vendors WHERE name='Ilesa Road Scrap';
INSERT INTO lots (lot_number, vendor_id, purchase_date, expected_kg, price_per_kg, total_cost, sort_status, payment_channel)
  SELECT '', id, CURRENT_DATE, 1500, 210, 0, 'unsorted', 'pay_on_delivery' FROM vendors WHERE name='Ilesa Road Scrap';
INSERT INTO lots (lot_number, vendor_id, purchase_date, expected_kg, price_per_kg, total_cost, sort_status)
  SELECT '', id, CURRENT_DATE, 900, 200, 0, 'unsorted' FROM vendors WHERE name='Mama Kemi Collections';
SELECT lot_number, buyer_name, field_weight_kg, total_cost, payment_status, status FROM lots ORDER BY lot_number;
SELECT t_expect_error('price below owner floor', $$INSERT INTO lots (lot_number,vendor_id,purchase_date,expected_kg,price_per_kg,total_cost) SELECT '',id,CURRENT_DATE,100,90,0 FROM vendors LIMIT 1$$);
SELECT t_expect_error('cash float overspend', $$INSERT INTO lots (lot_number,vendor_id,purchase_date,expected_kg,price_per_kg,total_cost,payment_channel,amount_paid) SELECT '',id,CURRENT_DATE,100,200,0,'cash_float',20000 FROM vendors LIMIT 1$$);
SELECT t_expect_error('no vendor', $$INSERT INTO lots (lot_number,purchase_date,expected_kg,price_per_kg,total_cost) VALUES ('',CURRENT_DATE,100,200,0)$$);
SELECT t_expect_error('buyer cannot weigh in own lot', $$SELECT receive_lot((SELECT id FROM lots WHERE lot_number LIKE '%001'), 2950, 1000)$$);
SELECT t_expect_error('buyer cannot fake gate weight', $$UPDATE lots SET received_kg = 2000 WHERE lot_number LIKE '%001'$$);

SELECT t_as('gate@x.ng');
\echo '6. Gate weighs in: LOT-001 short 2.5% → flagged; batch fills to 5,000 then closes on the lot that crosses it'
SELECT jsonb_pretty(receive_lot((SELECT id FROM lots WHERE lot_number LIKE '%001'), 2950, 1000, 2.0, 1.86, 3, 'OS 123 KJA', 'Musa', NULL, 'Yard bay A', NULL)) AS r1;
SELECT receive_lot((SELECT id FROM lots WHERE lot_number LIKE '%002'), 2800, 1000)->>'batch_input_kg' AS after_lot2,
       receive_lot((SELECT id FROM lots WHERE lot_number LIKE '%003'), 2510, 1000) - 'flags' - 'lot_number' AS after_lot3;
SELECT receive_lot((SELECT id FROM lots WHERE lot_number LIKE '%004'), 1890, 1000)->>'batch_number' AS lot4_goes_to;
SELECT batch_number, status, input_kg, target_kg, lot_count, sorted_lots_kg, unsorted_lots_kg, production_input_kg FROM batches ORDER BY batch_number;
SELECT lot_number, received_kg, variance_pct, moisture_pct, payable_kg, qc_status, qc_notes FROM lots ORDER BY lot_number;
SELECT t_expect_error('cannot receive twice', $$SELECT receive_lot((SELECT id FROM lots WHERE lot_number LIKE '%001'), 2950, 1000)$$);
SELECT t_as('buyer@x.ng');
SELECT t_expect_error('received lot is locked (buyer edits weight)', $$UPDATE lots SET field_weight_kg = 1950 WHERE lot_number LIKE '%001'$$);
SELECT t_as('fin@x.ng');
SELECT t_expect_error('finance cannot edit batch weight', $$UPDATE batches SET input_kg = 1 WHERE batch_number LIKE 'B-%001'$$);
SELECT t_as('gate@x.ng');
UPDATE batches SET input_kg = 1;
SELECT count(*) AS batches_changed_by_gate_should_be_0 FROM batches WHERE input_kg = 1;

SELECT t_as('prod@x.ng');
\echo '7. Production rules'
SELECT t_expect_error('unsorted material must be sorted first', $$SELECT record_stage((SELECT id FROM batches WHERE batch_number LIKE '%001'), 'grinding', 1000)$$);
SELECT t_expect_error('filling batch cannot start', $$SELECT record_stage((SELECT id FROM batches WHERE batch_number LIKE '%002'), 'grinding', 100)$$);

SELECT t_as('sort@x.ng');
INSERT INTO workers (name, account_number) VALUES ('Bisi', '2233445566'), ('Kunle', '0011223344');
INSERT INTO sorting_entries (batch_id, worker_id, kg_sorted, waste_kg, date)
  SELECT b.id, w.id, x.kg, x.waste, CURRENT_DATE FROM batches b, workers w,
  (VALUES ('Bisi', 1700, 60), ('Kunle', 1600, 60)) x(n, kg, waste) WHERE b.batch_number LIKE '%001' AND w.name = x.n;
SELECT batch_number, sorting_output_kg, sorting_waste_kg, production_input_kg FROM batches WHERE batch_number LIKE '%001';

SELECT t_as('prod@x.ng');
SELECT t_expect_error('washing before grinding', $$SELECT record_stage((SELECT id FROM batches WHERE batch_number LIKE '%001'), 'washing', 1000)$$);
SELECT t_expect_error('grinding more than sorted input', $$SELECT record_stage((SELECT id FROM batches WHERE batch_number LIKE '%001'), 'grinding', 6000)$$);
SELECT record_stage((SELECT id FROM batches WHERE batch_number LIKE '%001'), 'grinding', 5100, 5080, NULL, NULL, 'Jide', 'GRD-01', 'pass') IS NOT NULL AS ground;
SELECT t_expect_error('bag before drying', $$SELECT create_bag((SELECT id FROM batches WHERE batch_number LIKE '%001'), 25)$$);
SELECT record_stage((SELECT id FROM batches WHERE batch_number LIKE '%001'), 'washing', 5080, 6200, NULL, 22, 'Jide', 'WSH-01', 'pass') IS NOT NULL AS washed;
SELECT t_expect_error('drying cycle needs the dried weight', $$SELECT record_stage((SELECT id FROM batches WHERE batch_number LIKE '%001'), 'drying', NULL, NULL)$$);
\echo '   Drying: two cycles, dried weight only (no weigh-in), deducted from the batch'
SELECT record_stage((SELECT id FROM batches WHERE batch_number LIKE '%001'), 'drying', NULL, 2050, NULL, 1.5, 'Jide', 'DRY-01', 'pass') IS NOT NULL AS cycle1;
SELECT t_expect_error('bags cannot exceed dried output', $$SELECT create_bag((SELECT id FROM batches WHERE batch_number LIKE '%001'), 25) FROM generate_series(1,90)$$);
SELECT record_stage((SELECT id FROM batches WHERE batch_number LIKE '%001'), 'drying', NULL, 2026, NULL, 1.4, 'Jide', 'DRY-02', 'pass') IS NOT NULL AS cycle2;
SELECT batch_number, production_input_kg, dryer_output_kg, production_input_kg - dryer_output_kg AS remaining_kg FROM batches WHERE batch_number LIKE '%001';

SELECT t_as('owner@x.ng');
SELECT close_batch_filling((SELECT id FROM batches WHERE batch_number LIKE '%002'), 'test: slow week');
SELECT t_as('prod@x.ng');
SELECT t_expect_error('one batch at a time', $$SELECT record_stage((SELECT id FROM batches WHERE batch_number LIKE '%002'), 'grinding', 100)$$);
\echo '8. Dryer-line bagging: 163 bags x 25 kg, each with a label'
SELECT create_bag((SELECT id FROM batches WHERE batch_number LIKE '%001'), 25, 'Ade', 1.4) AS first_label;
SELECT count(*) FROM (SELECT create_bag((SELECT id FROM batches WHERE batch_number LIKE '%001'), 25, 'Ade', 1.4) FROM generate_series(2,163)) x;
SELECT t_expect_error('bag over 100 kg', $$SELECT create_bag((SELECT id FROM batches WHERE batch_number LIKE '%001'), 250)$$);
SELECT t_expect_error('cannot insert bag directly', $$INSERT INTO bags (bag_number, batch_id, weight_kg) SELECT 'FAKE-1', id, 25 FROM batches LIMIT 1$$);
\echo '9. Close batch: reconciliation + rating'
SELECT jsonb_pretty(close_batch((SELECT id FROM batches WHERE batch_number LIKE '%001'), 'first test batch'));

\echo '10. Bills: request → approve → pay'
SELECT t_as('sort@x.ng');
INSERT INTO expenses (category, amount, description, date, payee, account_number) VALUES ('maintenance', 45000, 'Sorting table repair', CURRENT_DATE, 'Welder Sule', '9988776655');
SELECT t_expect_error('requester cannot approve', $$UPDATE expenses SET approval_status='approved'$$);
SELECT t_as('fin@x.ng');
SELECT t_expect_error('cannot pay unapproved', $$UPDATE expenses SET approval_status='paid', payment_reference='TRF1'$$);
SELECT t_as('owner@x.ng');
UPDATE expenses SET approval_status = 'approved';
SELECT t_as('fin@x.ng');
SELECT t_expect_error('transfer needs reference', $$UPDATE expenses SET approval_status='paid', payment_method='transfer'$$);
UPDATE expenses SET approval_status = 'paid', payment_method = 'transfer', payment_reference = 'GTB/45/0091';
SELECT description, approval_status, requested_by_name, approved_by_name, paid_by_name, amount_paid FROM expenses;

\echo '11. Roles & audit'
SELECT t_as('adm@x.ng');
SELECT t_expect_error('admin cannot make self owner', $$UPDATE profiles SET role='owner' WHERE email='adm@x.ng'$$);
SELECT t_expect_error('admin cannot grant admin', $$UPDATE profiles SET role='admin' WHERE email='gate@x.ng'$$);
SELECT t_as('owner@x.ng');
SELECT count(*) AS audit_rows_before FROM audit_logs \gset
DELETE FROM audit_logs; UPDATE audit_logs SET action = 'x';
SELECT :audit_rows_before AS before, count(*) AS after_delete_attempt, count(*) FILTER (WHERE action = 'x') AS rows_altered FROM audit_logs;
RESET ROLE;
SELECT t_expect_error('even database admin cannot alter audit rows', $$UPDATE audit_logs SET action = 'x'$$);
SET ROLE authenticated;
SELECT entity_type, action, count(*) FROM audit_logs GROUP BY 1,2 ORDER BY 1,2;

\echo '12. Alerts (as seen by the buyer, then owner)'
SELECT t_as('buyer@x.ng');
SELECT severity, title FROM alerts ORDER BY created_at;
SELECT t_as('owner@x.ng');
SELECT severity, title, left(message, 110) AS message FROM alerts ORDER BY created_at;
\echo '13. Scorecards'
SELECT buyer_name, lots, kg_paid_for, kg_received, kg_short, short_pct, flagged_lots FROM buyer_scorecard;
SELECT * FROM float_balances WHERE buyer_name = 'Tunde Buyer';
SELECT batch_number, status, rating, input_kg, production_input_kg, bagged_kg, yield_pct, unaccounted_kg FROM batch_report ORDER BY 1;
RESET ROLE;
\echo '14. Sales cannot exceed bagged weight'
SET ROLE authenticated;
SELECT t_as('fin@x.ng');
INSERT INTO vendors (name, type) VALUES ('Plastics Nigeria Ltd', 'buyer');
INSERT INTO dispatches (dispatch_number, batch_id, buyer_id, quantity_kg, price_per_kg, total_amount) SELECT '', b.id, v.id, 4000, 520, 2080000 FROM batches b, vendors v WHERE b.batch_number LIKE '%001' AND v.name = 'Plastics Nigeria Ltd';
SELECT t_expect_error('oversell batch', $$INSERT INTO dispatches (dispatch_number, batch_id, buyer_id, quantity_kg, price_per_kg, total_amount) SELECT '', b.id, v.id, 200, 520, 104000 FROM batches b, vendors v WHERE b.batch_number LIKE '%001' AND v.name = 'Plastics Nigeria Ltd'$$);
SELECT dispatch_number, quantity_kg FROM dispatches;
RESET ROLE;
