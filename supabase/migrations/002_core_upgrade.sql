-- ============================================================================
-- ECOREC FACTORY SYSTEM — MIGRATION 002: FIXES + CORE UPGRADE  (Nov 2026)
-- ----------------------------------------------------------------------------
-- Run in Supabase → SQL Editor AFTER database-schema.sql (fresh install) or on
-- the live database as-is. Safe to re-run. Does not delete business data.
--
--   PART A  Fixes: login type error, duplicate document numbers, status checks
--   PART B  Supabase Auth: profiles, roles, email-verified sign-in, row security
--   PART C  Procurement controls: sorted/unsorted, field vs gate weight,
--           price band, cash float, segregation of duties
--   PART D  Batching engine: 0 → target kg, the lot that crosses the line
--           completes the batch; lots are never split
--   PART E  Production controls: batch-by-batch, stage order, dryer-line bag
--           labels, closing reconciliation + batch rating
--   PART F  Bills: request → approve → pay (maker-checker)
--   PART G  Alerts (in-app + e-mail hook), audit trail on every key table
--   PART H  Scorecards & report views
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- PART A — FIXES
-- ============================================================================

-- A1. Legacy login: VARCHAR→TEXT cast (kept only for the transition period;
--     the app now signs in through Supabase Auth — see PART B)
CREATE OR REPLACE FUNCTION app_login(p_email TEXT, p_password TEXT)
RETURNS TABLE(id UUID, email TEXT, name TEXT, role TEXT, phone TEXT, is_active BOOLEAN, last_login TIMESTAMPTZ, created_at TIMESTAMPTZ) AS $$
DECLARE u users%ROWTYPE;
BEGIN
  SELECT * INTO u FROM users WHERE lower(users.email) = lower(p_email) AND users.is_active = true;
  IF NOT FOUND THEN RETURN; END IF;
  IF u.password_hash = crypt(p_password, u.password_hash) THEN
    UPDATE users SET last_login = NOW() WHERE users.id = u.id;
    RETURN QUERY SELECT u.id, u.email::TEXT, u.name::TEXT, u.role::TEXT, u.phone::TEXT, u.is_active, NOW(), u.created_at;
  END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;

-- A2. Unique document numbers (PREFIX-YYYY-NNN), assigned by the database.
--     A blank or clashing number from the app is replaced by the next free one.
CREATE OR REPLACE FUNCTION assign_next_doc_number() RETURNS TRIGGER AS $$
DECLARE
  col TEXT := TG_ARGV[0]; prefix TEXT := TG_ARGV[1];
  cur TEXT; base TEXT; maxn INT; taken BOOLEAN;
BEGIN
  cur := to_jsonb(NEW) ->> col;
  IF cur IS NOT NULL AND cur <> '' THEN
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE %I = $1)', TG_TABLE_NAME, col) INTO taken USING cur;
    IF NOT taken THEN RETURN NEW; END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(TG_TABLE_NAME || '.' || col));
  base := prefix || '-' || to_char(NOW(), 'YYYY') || '-';
  EXECUTE format(
    'SELECT COALESCE(MAX(NULLIF(regexp_replace(substring(%1$I from %2$L), ''\D'', '''', ''g''), '''')::INT), 0) FROM %3$I WHERE %1$I LIKE %4$L',
    col, '^' || base || '(\d+)$', TG_TABLE_NAME, base || '%') INTO maxn;
  NEW := jsonb_populate_record(NEW, jsonb_build_object(col, base || lpad((maxn + 1)::TEXT, 3, '0')));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('lots','lot_number','LOT'), ('grns','grn_number','GRN'), ('trips','trip_number','TRIP'),
    ('batches','batch_number','B'), ('tolls','toll_number','TOLL'),
    ('dispatches','dispatch_number','DSP'), ('tickets','ticket_number','TKT')) AS t(tbl, col, prefix)
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_num_%1$s ON %1$I', r.tbl);
    EXECUTE format('CREATE TRIGGER trg_num_%1$s BEFORE INSERT ON %1$I FOR EACH ROW EXECUTE FUNCTION assign_next_doc_number(%2$L, %3$L)', r.tbl, r.col, r.prefix);
  END LOOP;
END $$;

-- A3. Payment status: accept the values the app actually sends
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['grns','lots','expenses','dispatches'] LOOP
    EXECUTE format('ALTER TABLE %1$I DROP CONSTRAINT IF EXISTS %1$s_payment_status_check', t);
    EXECUTE format('ALTER TABLE %1$I ADD CONSTRAINT %1$s_payment_status_check CHECK (payment_status IN (''pending'',''unpaid'',''partial'',''paid''))', t);
  END LOOP;
END $$;

-- A4. Owner settings used by the controls below
INSERT INTO settings (key, value, description) VALUES
('batch_target_kg',          '5000', 'Batch closes when the lot that reaches this weight is added (lots are never split)'),
('weight_tolerance_pct',     '2',    'Allowed gap between weight paid for in the field and weight at the factory gate'),
('moisture_allowance_pct',   '5',    'Moisture % accepted without deduction from payable kg'),
('moisture_max_pct',         '15',   'Moisture % above which a delivery is flagged'),
('contamination_max_pct',    '10',   'Contamination % above which a delivery is flagged'),
('yield_good_pct',           '80',   'Batch yield (dry flake ÷ production input) at or above this = rating A'),
('yield_min_pct',            '70',   'Batch yield below this = rating C/D and a critical alert'),
('bag_tolerance_kg',         '2',    'Allowed difference between dryer weight and bagged weight'),
('one_batch_at_a_time',      'true', 'Production line may only run one batch at a time'),
('alert_email_min_severity', 'high', 'Alerts at or above this severity are e-mailed')
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION setting_num(p_key TEXT, p_default NUMERIC) RETURNS NUMERIC
LANGUAGE sql STABLE AS $$ SELECT COALESCE((SELECT NULLIF(value,'')::NUMERIC FROM settings WHERE key = p_key), p_default) $$;
CREATE OR REPLACE FUNCTION setting_bool(p_key TEXT, p_default BOOLEAN) RETURNS BOOLEAN
LANGUAGE sql STABLE AS $$ SELECT COALESCE((SELECT lower(value) IN ('true','1','yes') FROM settings WHERE key = p_key), p_default) $$;


-- ============================================================================
-- PART B — SUPABASE AUTH: PROFILES, ROLES, ROW SECURITY
-- ============================================================================
-- Sign-in uses Supabase Auth (e-mail + password, e-mail confirmation ON).
-- Every auth user gets a profile. New profiles start INACTIVE with role
-- 'viewer'; only the owner (via the invite-user Edge Function or the Users
-- screen) sets a real role. Public sign-up must be switched OFF in Supabase.

CREATE TABLE IF NOT EXISTS profiles (
  id          UUID PRIMARY KEY,                -- = auth.users.id
  email       TEXT,
  name        TEXT NOT NULL DEFAULT '',
  role        TEXT NOT NULL DEFAULT 'viewer' CHECK (role IN ('owner','admin','procurement','warehouse_officer','sorting_supervisor','production_supervisor','logistics_officer','finance','auditor','viewer')),
  phone       TEXT,
  is_active   BOOLEAN NOT NULL DEFAULT false,
  last_login  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION my_role() RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT role FROM profiles WHERE id = auth.uid() AND is_active $$;

CREATE OR REPLACE FUNCTION has_role(VARIADIC p_roles TEXT[]) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT COALESCE((SELECT role FROM profiles WHERE id = auth.uid() AND is_active) = ANY(p_roles), false) $$;

CREATE OR REPLACE FUNCTION my_name() RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT COALESCE((SELECT NULLIF(name,'') FROM profiles WHERE id = auth.uid()), 'system') $$;

CREATE OR REPLACE FUNCTION require_role(VARIADIC p_roles TEXT[]) RETURNS VOID
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT has_role(VARIADIC p_roles) THEN
    RAISE EXCEPTION 'Not allowed: your role (%) cannot do this', COALESCE(my_role(), 'not signed in') USING ERRCODE = '42501';
  END IF;
END $$;

-- New auth user → inactive viewer profile (role is set by the owner, never by the user)
CREATE OR REPLACE FUNCTION handle_new_auth_user() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO profiles (id, email, name, phone)
  VALUES (NEW.id, NEW.email, COALESCE(NEW.raw_user_meta_data->>'name', ''), NEW.raw_user_meta_data->>'phone')
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION handle_new_auth_user();

-- Only the owner may change roles or grant owner/admin; nobody edits their own role
CREATE OR REPLACE FUNCTION guard_profile_change() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;          -- service role / SQL editor
  IF NEW.role IS DISTINCT FROM OLD.role OR NEW.is_active IS DISTINCT FROM OLD.is_active THEN
    IF NOT has_role('owner','admin') THEN RAISE EXCEPTION 'Only the owner or admin can change roles or activate users'; END IF;
    IF NEW.id = auth.uid() THEN RAISE EXCEPTION 'You cannot change your own role or status'; END IF;
    IF (NEW.role IN ('owner','admin') OR OLD.role IN ('owner','admin')) AND NOT has_role('owner') THEN
      RAISE EXCEPTION 'Only the owner can grant or remove owner/admin access';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_guard_profile ON profiles;
CREATE TRIGGER trg_guard_profile BEFORE UPDATE ON profiles FOR EACH ROW EXECUTE FUNCTION guard_profile_change();

CREATE OR REPLACE FUNCTION touch_last_login() RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public AS
$$ UPDATE profiles SET last_login = NOW() WHERE id = auth.uid() $$;


-- ============================================================================
-- PART C — PROCUREMENT CONTROLS
-- ============================================================================
ALTER TABLE lots ADD COLUMN IF NOT EXISTS sort_status       TEXT DEFAULT 'unsorted';
ALTER TABLE lots ADD COLUMN IF NOT EXISTS buyer_id          UUID;
ALTER TABLE lots ADD COLUMN IF NOT EXISTS buyer_name        TEXT;
ALTER TABLE lots ADD COLUMN IF NOT EXISTS field_weight_kg   NUMERIC(12,2);
ALTER TABLE lots ADD COLUMN IF NOT EXISTS field_location    TEXT;
ALTER TABLE lots ADD COLUMN IF NOT EXISTS field_gps         TEXT;
ALTER TABLE lots ADD COLUMN IF NOT EXISTS scale_photo_url   TEXT;
ALTER TABLE lots ADD COLUMN IF NOT EXISTS payment_channel   TEXT DEFAULT 'bank_transfer';
ALTER TABLE lots ADD COLUMN IF NOT EXISTS received_kg       NUMERIC(12,2);
ALTER TABLE lots ADD COLUMN IF NOT EXISTS moisture_pct      NUMERIC(6,2);
ALTER TABLE lots ADD COLUMN IF NOT EXISTS contamination_pct NUMERIC(6,2);
ALTER TABLE lots ADD COLUMN IF NOT EXISTS payable_kg        NUMERIC(12,2);
ALTER TABLE lots ADD COLUMN IF NOT EXISTS variance_kg       NUMERIC(12,2);
ALTER TABLE lots ADD COLUMN IF NOT EXISTS variance_pct      NUMERIC(7,2);
ALTER TABLE lots ADD COLUMN IF NOT EXISTS qc_status         TEXT DEFAULT 'pending';
ALTER TABLE lots ADD COLUMN IF NOT EXISTS qc_notes          TEXT;
ALTER TABLE lots ADD COLUMN IF NOT EXISTS received_at       TIMESTAMPTZ;
ALTER TABLE lots ADD COLUMN IF NOT EXISTS received_by       UUID;
ALTER TABLE lots ADD COLUMN IF NOT EXISTS received_by_name  TEXT;

ALTER TABLE lots ALTER COLUMN lot_number SET DEFAULT '';
ALTER TABLE lots DROP CONSTRAINT IF EXISTS lots_status_check;
ALTER TABLE lots ADD  CONSTRAINT lots_status_check CHECK (status IN ('pending','in_transit','received','cancelled'));
ALTER TABLE lots DROP CONSTRAINT IF EXISTS lots_sort_status_check;
ALTER TABLE lots ADD  CONSTRAINT lots_sort_status_check CHECK (sort_status IN ('unsorted','sorted'));
ALTER TABLE lots DROP CONSTRAINT IF EXISTS lots_payment_channel_check;
ALTER TABLE lots ADD  CONSTRAINT lots_payment_channel_check CHECK (payment_channel IN ('bank_transfer','cash_float','pay_on_delivery'));
ALTER TABLE lots DROP CONSTRAINT IF EXISTS lots_qc_status_check;
ALTER TABLE lots ADD  CONSTRAINT lots_qc_status_check CHECK (qc_status IN ('pending','ok','flagged'));
CREATE INDEX IF NOT EXISTS idx_lots_buyer ON lots(buyer_id);
CREATE INDEX IF NOT EXISTS idx_lots_batch ON lots(batch_id);

ALTER TABLE grns ALTER COLUMN grn_number SET DEFAULT '';
ALTER TABLE batches ALTER COLUMN batch_number SET DEFAULT '';
ALTER TABLE tolls ALTER COLUMN toll_number SET DEFAULT '';
ALTER TABLE dispatches ALTER COLUMN dispatch_number SET DEFAULT '';
ALTER TABLE tickets ALTER COLUMN ticket_number SET DEFAULT '';
ALTER TABLE trips ALTER COLUMN trip_number SET DEFAULT '';

-- C1. Cash float (imprest) for field buyers: issued – returned – spent = balance
CREATE TABLE IF NOT EXISTS cash_floats (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_id    UUID NOT NULL,
  buyer_name  TEXT,
  kind        TEXT NOT NULL CHECK (kind IN ('issue','return','adjust')),
  amount      NUMERIC(12,2) NOT NULL CHECK (amount <> 0),
  note        TEXT,
  created_by  UUID DEFAULT auth.uid(),
  created_by_name TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION float_balance(p_buyer UUID) RETURNS NUMERIC
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((SELECT SUM(CASE WHEN kind = 'return' THEN -abs(amount) ELSE amount END) FROM cash_floats WHERE buyer_id = p_buyer), 0)
       - COALESCE((SELECT SUM(amount_paid) FROM lots WHERE buyer_id = p_buyer AND payment_channel = 'cash_float' AND status <> 'cancelled'), 0)
$$;

-- C2. Purchase (lot) rules — run on every new purchase, cannot be bypassed
CREATE OR REPLACE FUNCTION lots_before_insert() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE floor_p NUMERIC := setting_num('price_floor_per_kg', 0);
        ceil_p  NUMERIC := setting_num('price_ceiling_per_kg', 0);
        bal NUMERIC;
BEGIN
  IF auth.uid() IS NOT NULL THEN PERFORM require_role('owner','admin','procurement'); END IF;
  IF NEW.vendor_id IS NULL THEN RAISE EXCEPTION 'Choose the supplier (vendor) for this purchase'; END IF;
  NEW.field_weight_kg := COALESCE(NEW.field_weight_kg, NEW.expected_kg);
  NEW.expected_kg     := NEW.field_weight_kg;
  IF COALESCE(NEW.field_weight_kg,0) <= 0 THEN RAISE EXCEPTION 'Enter the weight bought (kg)'; END IF;
  IF floor_p > 0 AND NEW.price_per_kg < floor_p THEN RAISE EXCEPTION 'Price ₦%/kg is below the owner floor of ₦%/kg', NEW.price_per_kg, floor_p; END IF;
  IF ceil_p  > 0 AND NEW.price_per_kg > ceil_p  THEN RAISE EXCEPTION 'Price ₦%/kg is above the owner ceiling of ₦%/kg', NEW.price_per_kg, ceil_p; END IF;
  NEW.total_cost := round(NEW.field_weight_kg * NEW.price_per_kg, 2);
  -- buyer is always the signed-in person (owner/admin may record for someone else)
  IF auth.uid() IS NOT NULL AND (NEW.buyer_id IS NULL OR NOT has_role('owner','admin')) THEN NEW.buyer_id := auth.uid(); END IF;
  NEW.buyer_name := COALESCE((SELECT name FROM profiles WHERE id = NEW.buyer_id), NEW.buyer_name);
  NEW.created_by := COALESCE(auth.uid(), NEW.created_by);
  NEW.status     := 'in_transit';
  NEW.amount_paid := COALESCE(NEW.amount_paid, 0);
  IF NEW.amount_paid > NEW.total_cost THEN RAISE EXCEPTION 'Amount paid (₦%) is more than the purchase value (₦%)', NEW.amount_paid, NEW.total_cost; END IF;
  NEW.payment_status := CASE WHEN NEW.amount_paid <= 0 THEN 'unpaid' WHEN NEW.amount_paid >= NEW.total_cost THEN 'paid' ELSE 'partial' END;
  IF NEW.payment_channel = 'cash_float' AND NEW.amount_paid > 0 THEN
    bal := float_balance(NEW.buyer_id);
    IF NEW.amount_paid > bal THEN RAISE EXCEPTION 'Cash float balance is ₦% — cannot pay ₦% from float', bal, NEW.amount_paid; END IF;
  END IF;
  NEW.received_kg := NULL; NEW.batch_id := NULL; NEW.qc_status := 'pending';   -- only receive_lot() sets these
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_lots_before_insert ON lots;
CREATE TRIGGER trg_lots_before_insert BEFORE INSERT ON lots FOR EACH ROW EXECUTE FUNCTION lots_before_insert();

-- C3. Once goods are received, the purchase record is frozen (owner excepted)
CREATE OR REPLACE FUNCTION lots_before_update() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR current_setting('ecorec.internal', true) = 'on' THEN RETURN NEW; END IF;
  IF has_role('owner') THEN RETURN NEW; END IF;
  IF OLD.status = 'received' AND (
       NEW.field_weight_kg IS DISTINCT FROM OLD.field_weight_kg OR NEW.price_per_kg IS DISTINCT FROM OLD.price_per_kg
    OR NEW.vendor_id IS DISTINCT FROM OLD.vendor_id OR NEW.received_kg IS DISTINCT FROM OLD.received_kg
    OR NEW.batch_id IS DISTINCT FROM OLD.batch_id OR NEW.total_cost IS DISTINCT FROM OLD.total_cost
    OR NEW.buyer_id IS DISTINCT FROM OLD.buyer_id OR NEW.status IS DISTINCT FROM OLD.status) THEN
    RAISE EXCEPTION 'This purchase has been received at the factory and is locked. Ask the owner to correct it.';
  END IF;
  IF NEW.received_kg IS DISTINCT FROM OLD.received_kg OR NEW.batch_id IS DISTINCT FROM OLD.batch_id
     OR NEW.buyer_id IS DISTINCT FROM OLD.buyer_id OR NEW.qc_status IS DISTINCT FROM OLD.qc_status THEN
    RAISE EXCEPTION 'Gate weight, batch and buyer can only be set by the receiving process';
  END IF;
  IF NEW.amount_paid > NEW.total_cost THEN RAISE EXCEPTION 'Amount paid is more than the purchase value'; END IF;
  NEW.payment_status := CASE WHEN NEW.amount_paid <= 0 THEN 'unpaid' WHEN NEW.amount_paid >= NEW.total_cost THEN 'paid' ELSE 'partial' END;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_lots_before_update ON lots;
CREATE TRIGGER trg_lots_before_update BEFORE UPDATE ON lots FOR EACH ROW EXECUTE FUNCTION lots_before_update();

-- C4. Same bank account on two suppliers, or on a supplier and a staff member = alert
CREATE OR REPLACE FUNCTION vendors_bank_check() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE other TEXT;
BEGIN
  IF COALESCE(NEW.account_number,'') = '' THEN RETURN NEW; END IF;
  SELECT string_agg(name, ', ') INTO other FROM vendors WHERE account_number = NEW.account_number AND id <> NEW.id;
  IF other IS NOT NULL THEN
    PERFORM raise_alert('vendor_shared_account', 'high', 'Shared bank account',
      format('Supplier %s uses the same bank account (%s) as: %s', NEW.name, NEW.account_number, other), 'vendor', NEW.id::TEXT);
  END IF;
  SELECT string_agg(name, ', ') INTO other FROM workers WHERE account_number = NEW.account_number;
  IF other IS NOT NULL THEN
    PERFORM raise_alert('vendor_staff_account', 'critical', 'Supplier paid into a staff account',
      format('Supplier %s uses the bank account of worker(s): %s', NEW.name, other), 'vendor', NEW.id::TEXT);
  END IF;
  RETURN NEW;
END $$;


-- ============================================================================
-- PART G (first) — ALERTS + AUDIT, used by everything below
-- ============================================================================
CREATE TABLE IF NOT EXISTS alerts (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  type         TEXT NOT NULL,
  severity     TEXT NOT NULL DEFAULT 'medium' CHECK (severity IN ('info','low','medium','high','critical')),
  title        TEXT NOT NULL,
  message      TEXT NOT NULL,
  entity_type  TEXT,
  entity_id    TEXT,
  target_roles TEXT[] NOT NULL DEFAULT ARRAY['owner','admin'],
  read_by      UUID[] NOT NULL DEFAULT '{}',
  resolved     BOOLEAN NOT NULL DEFAULT false,
  resolved_by  UUID,
  resolved_note TEXT,
  emailed_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_alerts_created ON alerts(created_at DESC);

CREATE OR REPLACE FUNCTION raise_alert(p_type TEXT, p_severity TEXT, p_title TEXT, p_message TEXT,
  p_entity_type TEXT DEFAULT NULL, p_entity_id TEXT DEFAULT NULL, p_roles TEXT[] DEFAULT ARRAY['owner','admin']) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE new_id UUID;
BEGIN
  INSERT INTO alerts (type, severity, title, message, entity_type, entity_id, target_roles)
  VALUES (p_type, p_severity, p_title, p_message, p_entity_type, p_entity_id, p_roles) RETURNING id INTO new_id;
  RETURN new_id;
END $$;

DROP TRIGGER IF EXISTS trg_vendors_bank_check ON vendors;
CREATE TRIGGER trg_vendors_bank_check AFTER INSERT OR UPDATE OF account_number ON vendors FOR EACH ROW EXECUTE FUNCTION vendors_bank_check();

CREATE OR REPLACE FUNCTION mark_alert_read(p_id UUID) RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public AS
$$ UPDATE alerts SET read_by = array_append(read_by, auth.uid()) WHERE id = p_id AND NOT (auth.uid() = ANY(read_by)) $$;

CREATE OR REPLACE FUNCTION resolve_alert(p_id UUID, p_note TEXT) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM require_role('owner','admin');
  UPDATE alerts SET resolved = true, resolved_by = auth.uid(), resolved_note = p_note WHERE id = p_id;
END $$;

-- Server-side audit trail: every insert/update/delete on key tables, with who and what changed
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS changed_fields TEXT[];
CREATE OR REPLACE FUNCTION audit_row() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o JSONB; n JSONB; fields TEXT[];
BEGIN
  o := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
  n := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
  IF TG_OP = 'UPDATE' THEN
    SELECT array_agg(k) INTO fields FROM jsonb_object_keys(n) k WHERE n->k IS DISTINCT FROM o->k AND k NOT IN ('updated_at');
    IF fields IS NULL THEN RETURN NEW; END IF;
  END IF;
  INSERT INTO audit_logs (user_id, user_name, action, entity_type, entity_id, old_values, new_values, changed_fields)
  VALUES (auth.uid(), my_name(), lower(TG_OP), TG_TABLE_NAME, COALESCE(n->>'id', o->>'id', n->>'key', o->>'key'), o, n, fields);
  RETURN COALESCE(NEW, OLD);
END $$;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['lots','grns','batches','tolls','production_stages','bags','sorting_entries','wage_entries',
                           'workers','vendors','expenses','dispatches','trips','handling','cash_floats','settings','profiles'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_audit_%1$s ON %1$I', t);
    EXECUTE format('CREATE TRIGGER trg_audit_%1$s AFTER INSERT OR UPDATE OR DELETE ON %1$I FOR EACH ROW EXECUTE FUNCTION audit_row()', t);
  END LOOP;
END $$;

-- The audit trail cannot be edited or deleted by anyone through the app
CREATE OR REPLACE FUNCTION audit_logs_immutable() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Audit records cannot be changed or deleted'; END $$;
DROP TRIGGER IF EXISTS trg_audit_immutable ON audit_logs;
CREATE TRIGGER trg_audit_immutable BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable();


-- ============================================================================
-- PART D — BATCHING ENGINE
-- ============================================================================
ALTER TABLE batches ADD COLUMN IF NOT EXISTS material_type   TEXT DEFAULT 'PET';
ALTER TABLE batches ADD COLUMN IF NOT EXISTS target_kg       NUMERIC(12,2);
ALTER TABLE batches ADD COLUMN IF NOT EXISTS input_kg        NUMERIC(12,2) NOT NULL DEFAULT 0;   -- gate weight of all lots
ALTER TABLE batches ADD COLUMN IF NOT EXISTS lot_count       INT NOT NULL DEFAULT 0;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS sorted_lots_kg  NUMERIC(12,2) NOT NULL DEFAULT 0;   -- bought already sorted
ALTER TABLE batches ADD COLUMN IF NOT EXISTS unsorted_lots_kg NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS sorting_output_kg NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS sorting_waste_kg  NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS production_input_kg NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS dryer_output_kg NUMERIC(12,2);                       -- optional dryer scale reading
ALTER TABLE batches ADD COLUMN IF NOT EXISTS bagged_kg       NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS bag_count       INT NOT NULL DEFAULT 0;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS yield_pct       NUMERIC(6,2);
ALTER TABLE batches ADD COLUMN IF NOT EXISTS unaccounted_kg  NUMERIC(12,2);
ALTER TABLE batches ADD COLUMN IF NOT EXISTS rating          TEXT;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS opened_at       TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE batches ADD COLUMN IF NOT EXISTS filled_at       TIMESTAMPTZ;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS production_started_at TIMESTAMPTZ;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS closed_at       TIMESTAMPTZ;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS closed_by_name  TEXT;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS notes           TEXT;
ALTER TABLE batches ALTER COLUMN initial_weight SET DEFAULT 0;
ALTER TABLE batches DROP CONSTRAINT IF EXISTS batches_status_check;
ALTER TABLE batches ADD  CONSTRAINT batches_status_check CHECK (status IN ('filling','ready','in_production','completed','dispatched','archived','active'));
ALTER TABLE batches DROP CONSTRAINT IF EXISTS batches_rating_check;
ALTER TABLE batches ADD  CONSTRAINT batches_rating_check CHECK (rating IS NULL OR rating IN ('A','B','C','D'));

-- Put a received lot into the open batch for its material. The lot that takes
-- the batch to (or past) the target completes it — lots are never split.
CREATE OR REPLACE FUNCTION assign_lot_to_batch(p_lot_id UUID) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE l lots%ROWTYPE; b batches%ROWTYPE; tgt NUMERIC := setting_num('batch_target_kg', 5000);
BEGIN
  SELECT * INTO l FROM lots WHERE id = p_lot_id FOR UPDATE;
  IF l.batch_id IS NOT NULL THEN RETURN l.batch_id; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('batch_fill.' || COALESCE(l.material_type,'PET')));
  SELECT * INTO b FROM batches WHERE status = 'filling' AND material_type = COALESCE(l.material_type,'PET')
    ORDER BY opened_at LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO batches (batch_number, material_type, target_kg, status, current_state, opened_at)
    VALUES ('', COALESCE(l.material_type,'PET'), tgt, 'filling', 'unsorted_pet', NOW()) RETURNING * INTO b;
  END IF;

  INSERT INTO tolls (toll_number, lot_id, batch_id, kg, fill_percent, status)
  VALUES ('', l.id, b.id, l.received_kg, round(100 * l.received_kg / NULLIF(b.target_kg,0), 2), 'assigned');

  PERFORM set_config('ecorec.internal', 'on', true);
  UPDATE lots SET batch_id = b.id WHERE id = l.id;
  UPDATE batches SET
    input_kg        = input_kg + l.received_kg,
    initial_weight  = input_kg + l.received_kg,
    lot_count       = lot_count + 1,
    lot_id          = COALESCE(lot_id, l.id),
    sorted_lots_kg  = sorted_lots_kg  + CASE WHEN l.sort_status = 'sorted'   THEN l.received_kg ELSE 0 END,
    unsorted_lots_kg= unsorted_lots_kg+ CASE WHEN l.sort_status = 'unsorted' THEN l.received_kg ELSE 0 END,
    production_input_kg = production_input_kg + CASE WHEN l.sort_status = 'sorted' THEN l.received_kg ELSE 0 END,
    material_cost   = material_cost + l.total_cost,
    updated_at      = NOW()
  WHERE id = b.id RETURNING * INTO b;

  IF b.input_kg >= b.target_kg THEN
    UPDATE batches SET status = 'ready', filled_at = NOW() WHERE id = b.id;
    PERFORM raise_alert('batch_ready', 'info', 'Batch complete',
      format('Batch %s is complete at %s kg from %s lots and is ready for production.', b.batch_number, b.input_kg, b.lot_count),
      'batch', b.id::TEXT, ARRAY['owner','admin','production_supervisor','sorting_supervisor']);
  END IF;
  PERFORM set_config('ecorec.internal', 'off', true);
  RETURN b.id;
END $$;

-- Gate receipt: weigh, sample, compare with what was paid for in the field,
-- then drop the lot into the batch. One call, one transaction.
CREATE OR REPLACE FUNCTION receive_lot(
  p_lot_id UUID, p_gross_kg NUMERIC, p_tare_kg NUMERIC,
  p_sample_wet_kg NUMERIC DEFAULT NULL, p_sample_dry_kg NUMERIC DEFAULT NULL,
  p_contamination_pct NUMERIC DEFAULT 0, p_vehicle TEXT DEFAULT NULL, p_driver TEXT DEFAULT NULL,
  p_driver_phone TEXT DEFAULT NULL, p_storage TEXT DEFAULT NULL, p_notes TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  l lots%ROWTYPE; b batches%ROWTYPE; g_id UUID; g_no TEXT; bid UUID;
  net NUMERIC; moist NUMERIC := 0; payable NUMERIC; var_kg NUMERIC; var_pct NUMERIC;
  tol NUMERIC := setting_num('weight_tolerance_pct', 2);
  allow NUMERIC := setting_num('moisture_allowance_pct', 5);
  flags TEXT[] := '{}';
BEGIN
  PERFORM require_role('owner','admin','warehouse_officer','procurement');
  SELECT * INTO l FROM lots WHERE id = p_lot_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase not found'; END IF;
  IF l.status = 'received' THEN RAISE EXCEPTION 'Purchase % was already received', l.lot_number; END IF;
  IF l.status = 'cancelled' THEN RAISE EXCEPTION 'Purchase % was cancelled', l.lot_number; END IF;
  IF l.buyer_id = auth.uid() AND NOT has_role('owner') THEN
    RAISE EXCEPTION 'You bought this lot, so someone else must weigh it in at the gate';
  END IF;
  net := COALESCE(p_gross_kg,0) - COALESCE(p_tare_kg,0);
  IF net <= 0 THEN RAISE EXCEPTION 'Net weight must be more than zero (loaded − empty)'; END IF;
  IF COALESCE(p_sample_wet_kg,0) > 0 AND COALESCE(p_sample_dry_kg,0) > 0 THEN
    IF p_sample_dry_kg > p_sample_wet_kg THEN RAISE EXCEPTION 'Dry sample cannot weigh more than the wet sample'; END IF;
    moist := round(100 * (p_sample_wet_kg - p_sample_dry_kg) / p_sample_wet_kg, 2);
  END IF;
  payable := round(net * (1 - GREATEST(0, moist - allow) / 100) * (1 - COALESCE(p_contamination_pct,0) / 100), 2);
  var_kg  := round(COALESCE(l.field_weight_kg, l.expected_kg) - net, 2);
  var_pct := round(100 * var_kg / NULLIF(COALESCE(l.field_weight_kg, l.expected_kg),0), 2);

  IF var_pct > tol THEN flags := flags || format('Short by %s kg (%s%%) against weight paid for in the field', var_kg, var_pct); END IF;
  IF moist > setting_num('moisture_max_pct', 15) THEN flags := flags || format('Moisture %s%% is above the limit', moist); END IF;
  IF COALESCE(p_contamination_pct,0) > setting_num('contamination_max_pct', 10) THEN flags := flags || format('Contamination %s%% is above the limit', p_contamination_pct); END IF;

  INSERT INTO grns (grn_number, lot_id, vendor_id, grn_date, material_type, grade, gross_weight, tare_weight, net_weight,
                    sample_wet_weight, sample_dry_weight, moisture_content, foreign_particles, price_per_kg, total_cost,
                    payment_status, amount_paid, vehicle_number, driver_name, driver_phone, notes, created_by)
  VALUES ('', l.id, l.vendor_id, CURRENT_DATE, l.material_type, l.grade, p_gross_kg, p_tare_kg, net,
          p_sample_wet_kg, p_sample_dry_kg, moist, COALESCE(p_contamination_pct,0), l.price_per_kg, l.total_cost,
          l.payment_status, l.amount_paid, p_vehicle, p_driver, p_driver_phone,
          concat_ws(' · ', NULLIF(p_storage,'') , NULLIF(p_notes,'')), auth.uid())
  RETURNING id, grn_number INTO g_id, g_no;

  PERFORM set_config('ecorec.internal', 'on', true);
  UPDATE lots SET status = 'received', received_kg = net, actual_kg = net, gross_weight = p_gross_kg, tare_weight = p_tare_kg,
         moisture_pct = moist, contamination_pct = COALESCE(p_contamination_pct,0), payable_kg = payable,
         variance_kg = var_kg, variance_pct = var_pct, received_at = NOW(), received_by = auth.uid(), received_by_name = my_name(),
         qc_status = CASE WHEN array_length(flags,1) > 0 THEN 'flagged' ELSE 'ok' END,
         qc_notes = array_to_string(flags, '; ')
   WHERE id = l.id RETURNING * INTO l;
  PERFORM set_config('ecorec.internal', 'off', true);

  IF array_length(flags,1) > 0 THEN
    PERFORM raise_alert('lot_qc', CASE WHEN var_pct > tol * 2 THEN 'critical' ELSE 'high' END,
      format('Delivery %s flagged', l.lot_number),
      format('%s — bought by %s from %s. %s', l.lot_number, COALESCE(l.buyer_name,'?'),
             COALESCE((SELECT name FROM vendors WHERE id = l.vendor_id),'?'), array_to_string(flags, '; ')),
      'lot', l.id::TEXT, ARRAY['owner','admin','procurement']);
  END IF;

  bid := assign_lot_to_batch(l.id);
  SELECT * INTO b FROM batches WHERE id = bid;
  RETURN jsonb_build_object(
    'lot_number', l.lot_number, 'grn_number', g_no, 'net_kg', net, 'moisture_pct', moist, 'payable_kg', payable,
    'variance_kg', var_kg, 'variance_pct', var_pct, 'flags', to_jsonb(flags),
    'batch_id', b.id, 'batch_number', b.batch_number, 'batch_input_kg', b.input_kg, 'batch_target_kg', b.target_kg,
    'batch_complete', b.status = 'ready');
END $$;

-- Owner can close a part-filled batch early (e.g. slow buying month)
CREATE OR REPLACE FUNCTION close_batch_filling(p_batch_id UUID, p_reason TEXT) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM require_role('owner');
  IF COALESCE(p_reason,'') = '' THEN RAISE EXCEPTION 'Give a reason for closing the batch early'; END IF;
  UPDATE batches SET status = 'ready', filled_at = NOW(), notes = concat_ws(' | ', notes, 'Closed early: ' || p_reason)
   WHERE id = p_batch_id AND status = 'filling';
  IF NOT FOUND THEN RAISE EXCEPTION 'Only a filling batch can be closed early'; END IF;
END $$;

-- Sorting entries roll up into the batch (sorted output + waste)
CREATE OR REPLACE FUNCTION sorting_rollup() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE bid UUID := COALESCE(NEW.batch_id, OLD.batch_id); st TEXT;
BEGIN
  SELECT status INTO st FROM batches WHERE id = bid;
  IF TG_OP <> 'DELETE' AND st NOT IN ('filling','ready','in_production') THEN
    RAISE EXCEPTION 'Sorting can only be recorded on a batch that is filling, ready or in production';
  END IF;
  PERFORM set_config('ecorec.internal', 'on', true);
  UPDATE batches b SET
    sorting_output_kg  = s.out_kg, sorting_waste_kg = s.waste_kg, sorted_pet_weight = s.out_kg,
    production_input_kg = b.sorted_lots_kg + s.out_kg, updated_at = NOW()
  FROM (SELECT COALESCE(SUM(kg_sorted),0) out_kg, COALESCE(SUM(waste_kg),0) waste_kg FROM sorting_entries WHERE batch_id = bid) s
  WHERE b.id = bid;
  PERFORM set_config('ecorec.internal', 'off', true);
  RETURN COALESCE(NEW, OLD);
END $$;
DROP TRIGGER IF EXISTS trg_sorting_rollup ON sorting_entries;
CREATE TRIGGER trg_sorting_rollup AFTER INSERT OR UPDATE OR DELETE ON sorting_entries FOR EACH ROW EXECUTE FUNCTION sorting_rollup();


-- ============================================================================
-- PART E — PRODUCTION CONTROLS
-- ============================================================================
ALTER TABLE production_stages ADD COLUMN IF NOT EXISTS recorded_by UUID;
ALTER TABLE production_stages ADD COLUMN IF NOT EXISTS recorded_by_name TEXT;
ALTER TABLE production_stages DROP CONSTRAINT IF EXISTS production_stages_stage_check;
ALTER TABLE production_stages ADD  CONSTRAINT production_stages_stage_check CHECK (stage IN ('sorting','grinding','washing','drying','bagging'));
ALTER TABLE production_stages ALTER COLUMN weight_in DROP NOT NULL;

ALTER TABLE bags ADD COLUMN IF NOT EXISTS seq          INT;
ALTER TABLE bags ADD COLUMN IF NOT EXISTS operator_name TEXT;
ALTER TABLE bags ADD COLUMN IF NOT EXISTS moisture_pct NUMERIC(6,2);
ALTER TABLE bags ADD COLUMN IF NOT EXISTS label_json   JSONB;
ALTER TABLE bags ADD COLUMN IF NOT EXISTS reprint_count INT NOT NULL DEFAULT 0;
ALTER TABLE bags ADD COLUMN IF NOT EXISTS voided       BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE bags ADD COLUMN IF NOT EXISTS void_reason  TEXT;
ALTER TABLE bags ADD COLUMN IF NOT EXISTS created_by   UUID;

CREATE OR REPLACE FUNCTION stage_rank(p TEXT) RETURNS INT LANGUAGE sql IMMUTABLE AS
$$ SELECT CASE p WHEN 'grinding' THEN 1 WHEN 'washing' THEN 2 WHEN 'drying' THEN 3 WHEN 'bagging' THEN 4 ELSE 0 END $$;

-- Record one machine run on a batch. Enforces: right batch state, one batch on
-- the line at a time, stages in order, and grinder input ≤ sorted material.
CREATE OR REPLACE FUNCTION record_stage(
  p_batch_id UUID, p_stage TEXT, p_weight_in NUMERIC, p_weight_out NUMERIC DEFAULT NULL,
  p_moisture_in NUMERIC DEFAULT NULL, p_moisture_out NUMERIC DEFAULT NULL,
  p_operator TEXT DEFAULT NULL, p_machine TEXT DEFAULT NULL, p_qc TEXT DEFAULT 'pending', p_notes TEXT DEFAULT NULL)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE b batches%ROWTYPE; busy TEXT; last_rank INT; ground NUMERIC; new_id UUID;
BEGIN
  PERFORM require_role('owner','admin','production_supervisor');
  IF p_stage NOT IN ('grinding','washing','drying') THEN RAISE EXCEPTION 'Stage must be grinding, washing or drying (bags are recorded on the dryer line)'; END IF;
  SELECT * INTO b FROM batches WHERE id = p_batch_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Batch not found'; END IF;
  IF b.status NOT IN ('ready','in_production') THEN
    RAISE EXCEPTION 'Batch % is %. Only a complete (ready) batch can go into production.', b.batch_number, b.status;
  END IF;
  IF setting_bool('one_batch_at_a_time', true) THEN
    SELECT batch_number INTO busy FROM batches WHERE status = 'in_production' AND id <> b.id LIMIT 1;
    IF busy IS NOT NULL THEN RAISE EXCEPTION 'Batch % is still on the line. Close it before starting %.', busy, b.batch_number; END IF;
  END IF;
  IF b.unsorted_lots_kg > 0 AND b.sorting_output_kg = 0 THEN
    RAISE EXCEPTION 'Batch % has % kg of unsorted material. Record sorting before production.', b.batch_number, b.unsorted_lots_kg;
  END IF;
  SELECT COALESCE(MAX(stage_rank(stage)),0) INTO last_rank FROM production_stages WHERE batch_id = b.id;
  IF stage_rank(p_stage) > last_rank + 1 THEN
    RAISE EXCEPTION 'Record % before %', (ARRAY['grinding','washing','drying'])[last_rank + 1], p_stage;
  END IF;
  IF p_stage = 'drying' THEN
    -- Drying: no weigh-in. Each cycle records only the dry weight that came out,
    -- which is deducted from what is left of the batch.
    IF COALESCE(p_weight_out,0) <= 0 THEN RAISE EXCEPTION 'Enter the dry weight that came out of this drying cycle'; END IF;
    IF COALESCE(b.dryer_output_kg,0) + p_weight_out > b.production_input_kg THEN
      RAISE EXCEPTION 'Dried total (% kg) would be more than the sorted PET in batch % (% kg). Check the scale.', COALESCE(b.dryer_output_kg,0) + p_weight_out, b.batch_number, b.production_input_kg;
    END IF;
  ELSIF COALESCE(p_weight_in,0) <= 0 THEN RAISE EXCEPTION 'Enter the weight going into the machine'; END IF;
  IF p_stage = 'grinding' THEN
    SELECT COALESCE(SUM(weight_in),0) INTO ground FROM production_stages WHERE batch_id = b.id AND stage = 'grinding';
    IF ground + p_weight_in > b.production_input_kg * 1.01 THEN
      RAISE EXCEPTION 'Grinder input (% kg in total) is more than the sorted material in this batch (% kg)', ground + p_weight_in, b.production_input_kg;
    END IF;
  END IF;

  INSERT INTO production_stages (batch_id, stage, weight_in, weight_out, moisture_in, moisture_out,
     loss_kg, loss_percent, operator_name, machine_id, start_time, end_time, quality_check, notes, recorded_by, recorded_by_name)
  VALUES (b.id, p_stage, p_weight_in, p_weight_out, p_moisture_in, p_moisture_out,
     COALESCE(GREATEST(0, p_weight_in - COALESCE(p_weight_out, p_weight_in)), 0),
     COALESCE(round(100 * GREATEST(0, p_weight_in - COALESCE(p_weight_out, p_weight_in)) / NULLIF(p_weight_in,0), 2), 0),
     p_operator, p_machine, NOW(), NOW(), COALESCE(p_qc,'pending'), p_notes, auth.uid(), my_name())
  RETURNING id INTO new_id;

  PERFORM set_config('ecorec.internal', 'on', true);
  UPDATE batches SET status = 'in_production', production_started_at = COALESCE(production_started_at, NOW()),
    current_state = CASE p_stage WHEN 'grinding' THEN 'ground_flakes' WHEN 'washing' THEN 'washed_flakes' ELSE 'final_dry_flakes' END,
    ground_flakes_weight = CASE WHEN p_stage = 'grinding' THEN ground_flakes_weight + COALESCE(p_weight_out, p_weight_in) ELSE ground_flakes_weight END,
    washed_flakes_weight = CASE WHEN p_stage = 'washing'  THEN washed_flakes_weight + COALESCE(p_weight_out, 0) ELSE washed_flakes_weight END,
    dryer_output_kg      = CASE WHEN p_stage = 'drying' AND p_weight_out IS NOT NULL THEN COALESCE(dryer_output_kg,0) + p_weight_out ELSE dryer_output_kg END,
    moisture_content     = COALESCE(p_moisture_out, moisture_content), updated_at = NOW()
  WHERE id = b.id;
  PERFORM set_config('ecorec.internal', 'off', true);

  IF p_qc = 'fail' THEN
    PERFORM raise_alert('stage_qc_fail', 'high', format('QC fail on %s', b.batch_number),
      format('%s stage failed QC on batch %s. Operator: %s. %s', initcap(p_stage), b.batch_number, COALESCE(p_operator,'?'), COALESCE(p_notes,'')),
      'batch', b.id::TEXT, ARRAY['owner','admin','production_supervisor']);
  END IF;
  RETURN new_id;
END $$;

-- Dryer-line bagging: every bag gets a number and a label at the moment it is weighed
CREATE OR REPLACE FUNCTION create_bag(p_batch_id UUID, p_weight_kg NUMERIC, p_operator TEXT DEFAULT NULL, p_moisture_pct NUMERIC DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE b batches%ROWTYPE; n INT; bag_no TEXT; lbl JSONB; dried BOOLEAN;
BEGIN
  PERFORM require_role('owner','admin','production_supervisor');
  IF COALESCE(p_weight_kg,0) <= 0 OR p_weight_kg > 100 THEN RAISE EXCEPTION 'Bag weight must be between 0 and 100 kg'; END IF;
  SELECT * INTO b FROM batches WHERE id = p_batch_id FOR UPDATE;
  IF b.status <> 'in_production' THEN RAISE EXCEPTION 'Batch % is not on the production line', b.batch_number; END IF;
  SELECT EXISTS (SELECT 1 FROM production_stages WHERE batch_id = b.id AND stage = 'drying') INTO dried;
  IF NOT dried THEN RAISE EXCEPTION 'Record a drying cycle on % before bagging', b.batch_number; END IF;
  IF b.bagged_kg + p_weight_kg > COALESCE(b.dryer_output_kg,0) + setting_num('bag_tolerance_kg', 2) THEN
    RAISE EXCEPTION 'Bags (% kg) would be more than the dried output recorded (% kg). Record the drying cycle first.', b.bagged_kg + p_weight_kg, COALESCE(b.dryer_output_kg,0);
  END IF;
  n := b.bag_count + 1;
  bag_no := b.batch_number || '-' || lpad(n::TEXT, 3, '0');
  lbl := jsonb_build_object(
    'bag_number', bag_no, 'batch_number', b.batch_number, 'seq', n, 'weight_kg', p_weight_kg,
    'material', COALESCE(b.material_type,'PET') || ' flakes (washed, dried)', 'moisture_pct', p_moisture_pct,
    'date', to_char(NOW() AT TIME ZONE 'Africa/Lagos', 'DD Mon YYYY HH24:MI'), 'operator', COALESCE(p_operator, my_name()),
    'lots', (SELECT jsonb_agg(jsonb_build_object('lot', l.lot_number, 'vendor', v.name, 'date', l.purchase_date) ORDER BY l.received_at)
               FROM lots l LEFT JOIN vendors v ON v.id = l.vendor_id WHERE l.batch_id = b.id),
    'qr', 'ECOREC|' || bag_no || '|' || p_weight_kg || 'kg');
  PERFORM set_config('ecorec.internal', 'on', true);
  INSERT INTO bags (bag_number, batch_id, weight_kg, qr_code, barcode, printed, seq, operator_name, moisture_pct, label_json, created_by)
  VALUES (bag_no, b.id, p_weight_kg, lbl->>'qr', bag_no, true, n, lbl->>'operator', p_moisture_pct, lbl, auth.uid());
  UPDATE batches SET bag_count = n, bagged_kg = bagged_kg + p_weight_kg, final_dry_flakes_weight = bagged_kg + p_weight_kg,
                     current_state = 'final_dry_flakes', updated_at = NOW() WHERE id = b.id;
  PERFORM set_config('ecorec.internal', 'off', true);
  RETURN lbl;
END $$;

CREATE OR REPLACE FUNCTION reprint_bag(p_bag_number TEXT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE lbl JSONB;
BEGIN
  PERFORM require_role('owner','admin','production_supervisor');
  UPDATE bags SET reprint_count = reprint_count + 1 WHERE bag_number = p_bag_number AND NOT voided RETURNING label_json INTO lbl;
  IF lbl IS NULL THEN RAISE EXCEPTION 'Bag % not found', p_bag_number; END IF;
  RETURN lbl || jsonb_build_object('reprint', true);
END $$;

CREATE OR REPLACE FUNCTION void_bag(p_bag_number TEXT, p_reason TEXT) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE g bags%ROWTYPE;
BEGIN
  PERFORM require_role('owner','admin');
  IF COALESCE(p_reason,'') = '' THEN RAISE EXCEPTION 'Give a reason'; END IF;
  UPDATE bags SET voided = true, void_reason = p_reason WHERE bag_number = p_bag_number AND NOT voided AND NOT dispatched RETURNING * INTO g;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bag % not found, already voided or already dispatched', p_bag_number; END IF;
  PERFORM set_config('ecorec.internal', 'on', true);
  UPDATE batches SET bagged_kg = bagged_kg - g.weight_kg, final_dry_flakes_weight = bagged_kg - g.weight_kg WHERE id = g.batch_id;
  PERFORM set_config('ecorec.internal', 'off', true);
END $$;

-- Close the batch: reconcile every kilo and rate the batch
CREATE OR REPLACE FUNCTION close_batch(p_batch_id UUID, p_notes TEXT DEFAULT NULL) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE b batches%ROWTYPE; y NUMERIC; r TEXT; flagged INT; unacc NUMERIC; tol NUMERIC := setting_num('bag_tolerance_kg', 2);
        good NUMERIC := setting_num('yield_good_pct', 80); minp NUMERIC := setting_num('yield_min_pct', 70); sort_gap NUMERIC;
BEGIN
  PERFORM require_role('owner','admin','production_supervisor');
  SELECT * INTO b FROM batches WHERE id = p_batch_id FOR UPDATE;
  IF b.status <> 'in_production' THEN RAISE EXCEPTION 'Batch % is not in production', b.batch_number; END IF;
  IF b.bag_count = 0 THEN RAISE EXCEPTION 'No bags recorded yet — bagging on the dryer line is the closing step'; END IF;
  y := round(100 * b.bagged_kg / NULLIF(b.production_input_kg,0), 2);
  unacc := round(b.unsorted_lots_kg - b.sorting_output_kg - b.sorting_waste_kg, 2);   -- yard: unsorted in vs sorted+waste out
  SELECT count(*) INTO flagged FROM lots WHERE batch_id = b.id AND qc_status = 'flagged';
  r := CASE WHEN y >= good AND flagged = 0 THEN 'A' WHEN y >= minp THEN 'B' WHEN y >= minp - 10 THEN 'C' ELSE 'D' END;

  PERFORM set_config('ecorec.internal', 'on', true);
  UPDATE batches SET status = 'completed', current_state = 'bagged', yield_pct = y, total_yield_percent = y,
         unaccounted_kg = unacc, rating = r, closed_at = NOW(), closed_by_name = my_name(),
         notes = concat_ws(' | ', notes, NULLIF(p_notes,'')), updated_at = NOW()
   WHERE id = b.id RETURNING * INTO b;
  PERFORM set_config('ecorec.internal', 'off', true);

  IF r IN ('C','D') THEN
    PERFORM raise_alert('batch_low_yield', CASE WHEN r = 'D' THEN 'critical' ELSE 'high' END,
      format('Batch %s rated %s', b.batch_number, r),
      format('Yield %s%% (%s kg bagged from %s kg into production). Investigate lots, sorting and line losses.', y, b.bagged_kg, b.production_input_kg),
      'batch', b.id::TEXT, ARRAY['owner','admin','production_supervisor']);
  END IF;
  IF b.dryer_output_kg IS NOT NULL AND abs(b.dryer_output_kg - b.bagged_kg) > tol THEN
    PERFORM raise_alert('bag_gap', 'high', format('Bagging gap on %s', b.batch_number),
      format('Dryer recorded %s kg but bags total %s kg (gap %s kg).', b.dryer_output_kg, b.bagged_kg, round(b.dryer_output_kg - b.bagged_kg,2)),
      'batch', b.id::TEXT, ARRAY['owner','admin','production_supervisor']);
  END IF;
  IF unacc > GREATEST(tol, b.unsorted_lots_kg * setting_num('weight_tolerance_pct', 2) / 100) THEN
    PERFORM raise_alert('sorting_gap', 'high', format('Sorting gap on %s', b.batch_number),
      format('%s kg of unsorted material is not accounted for by sorted output plus waste.', unacc),
      'batch', b.id::TEXT, ARRAY['owner','admin','sorting_supervisor']);
  END IF;
  RETURN jsonb_build_object('batch_number', b.batch_number, 'input_kg', b.input_kg, 'production_input_kg', b.production_input_kg,
    'bagged_kg', b.bagged_kg, 'bag_count', b.bag_count, 'yield_pct', y, 'rating', r, 'unaccounted_sorting_kg', unacc, 'flagged_lots', flagged);
END $$;

-- Direct edits to batches/bags are blocked except via the functions above (owner may correct)
CREATE OR REPLACE FUNCTION batches_guard() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR current_setting('ecorec.internal', true) = 'on' OR has_role('owner') THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'batches' THEN
    -- allow notes / cost allocation edits only
    IF (to_jsonb(NEW) - ARRAY['notes','labour_cost','logistics_cost','handling_cost','other_cost','cost_per_kg','updated_at','sticker_printed'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['notes','labour_cost','logistics_cost','handling_cost','other_cost','cost_per_kg','updated_at','sticker_printed']) THEN
      RAISE EXCEPTION 'Batch weights and status are set by receiving, sorting and production records only';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'bags' AND TG_OP = 'UPDATE' AND NEW.weight_kg IS NOT DISTINCT FROM OLD.weight_kg
     AND NEW.batch_id IS NOT DISTINCT FROM OLD.batch_id AND NEW.voided IS NOT DISTINCT FROM OLD.voided THEN
    RETURN NEW;   -- dispatch flags may be updated
  END IF;
  RAISE EXCEPTION 'Not allowed: use the production screens to change % records', TG_TABLE_NAME;
END $$;
DROP TRIGGER IF EXISTS trg_batches_guard ON batches;
CREATE TRIGGER trg_batches_guard BEFORE UPDATE OR DELETE ON batches FOR EACH ROW EXECUTE FUNCTION batches_guard();
DROP TRIGGER IF EXISTS trg_bags_guard ON bags;
CREATE TRIGGER trg_bags_guard BEFORE INSERT OR UPDATE OR DELETE ON bags FOR EACH ROW EXECUTE FUNCTION batches_guard();



-- E2. Sales cannot exceed what was actually bagged from the batch
CREATE OR REPLACE FUNCTION dispatches_check() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE avail NUMERIC; sold NUMERIC; bn TEXT;
BEGIN
  IF NEW.batch_id IS NULL THEN RAISE EXCEPTION 'Choose the batch the goods come from'; END IF;
  SELECT bagged_kg, batch_number INTO avail, bn FROM batches WHERE id = NEW.batch_id;
  SELECT COALESCE(SUM(quantity_kg),0) INTO sold FROM dispatches WHERE batch_id = NEW.batch_id AND id <> NEW.id;
  IF sold + NEW.quantity_kg > COALESCE(avail,0) + setting_num('bag_tolerance_kg', 2) THEN
    RAISE EXCEPTION 'Batch % has % kg bagged and % kg already sold — cannot sell % kg more', bn, COALESCE(avail,0), sold, NEW.quantity_kg;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_dispatches_check ON dispatches;
CREATE TRIGGER trg_dispatches_check BEFORE INSERT OR UPDATE OF quantity_kg, batch_id ON dispatches FOR EACH ROW EXECUTE FUNCTION dispatches_check();

-- ============================================================================
-- PART F — BILLS: request → approve → pay
-- ============================================================================
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS approval_status   TEXT DEFAULT 'requested';
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS due_date          DATE;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS payee             TEXT;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS vendor_id         UUID;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS requested_by_name TEXT;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS approved_by       UUID;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS approved_by_name  TEXT;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS approved_at       TIMESTAMPTZ;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS paid_by_name      TEXT;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS paid_at           TIMESTAMPTZ;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS payment_reference TEXT;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS receipt_url       TEXT;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS reject_reason     TEXT;
ALTER TABLE expenses DROP CONSTRAINT IF EXISTS expenses_approval_status_check;
ALTER TABLE expenses ADD  CONSTRAINT expenses_approval_status_check CHECK (approval_status IN ('requested','approved','rejected','paid'));
UPDATE expenses SET approval_status = 'paid' WHERE approval_status = 'requested' AND (is_paid OR payment_status = 'paid');

CREATE OR REPLACE FUNCTION bills_before_write() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.created_by := auth.uid(); NEW.requested_by_name := my_name();
    NEW.approval_status := 'requested'; NEW.is_paid := false; NEW.payment_status := 'unpaid'; NEW.amount_paid := 0;
    RETURN NEW;
  END IF;
  IF NEW.approval_status IS DISTINCT FROM OLD.approval_status THEN
    IF NEW.approval_status IN ('approved','rejected') THEN
      PERFORM require_role('owner','admin');
      IF OLD.created_by = auth.uid() AND NOT has_role('owner') THEN RAISE EXCEPTION 'You cannot approve your own bill'; END IF;
      IF NEW.approval_status = 'rejected' AND COALESCE(NEW.reject_reason,'') = '' THEN RAISE EXCEPTION 'Give a reason for rejecting'; END IF;
      NEW.approved_by := auth.uid(); NEW.approved_by_name := my_name(); NEW.approved_at := NOW();
    ELSIF NEW.approval_status = 'paid' THEN
      PERFORM require_role('owner','finance');
      IF OLD.approval_status <> 'approved' THEN RAISE EXCEPTION 'A bill must be approved before it is paid'; END IF;
      IF COALESCE(NEW.payment_reference,'') = '' AND COALESCE(NEW.payment_method,'') <> 'cash' THEN RAISE EXCEPTION 'Enter the transfer reference'; END IF;
      NEW.paid_by_name := my_name(); NEW.paid_at := NOW(); NEW.is_paid := true; NEW.payment_status := 'paid'; NEW.amount_paid := NEW.amount;
    ELSE
      RAISE EXCEPTION 'Status cannot go from % to %', OLD.approval_status, NEW.approval_status;
    END IF;
  ELSIF OLD.approval_status IN ('approved','paid') AND (NEW.amount IS DISTINCT FROM OLD.amount OR NEW.payee IS DISTINCT FROM OLD.payee OR NEW.account_number IS DISTINCT FROM OLD.account_number) AND NOT has_role('owner') THEN
    RAISE EXCEPTION 'Amount and payee are locked once a bill is approved';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_bills_before_write ON expenses;
CREATE TRIGGER trg_bills_before_write BEFORE INSERT OR UPDATE ON expenses FOR EACH ROW EXECUTE FUNCTION bills_before_write();


-- ============================================================================
-- ROW-LEVEL SECURITY — nothing is readable or writable without signing in
-- ============================================================================
DO $$
DECLARE
  r RECORD;
  read_roles TEXT := 'my_role() IS NOT NULL';
BEGIN
  FOR r IN SELECT * FROM (VALUES
    -- table,             roles that may INSERT/UPDATE (owner always may DELETE)
    ('settings',          '{owner}'),
    ('vendors',           '{owner,admin,procurement,finance}'),
    ('lots',              '{owner,admin,procurement,finance}'),
    ('grns',              '{owner,admin}'),
    ('trips',             '{owner,admin,logistics_officer,procurement,warehouse_officer}'),
    ('handling',          '{owner,admin,logistics_officer,procurement,warehouse_officer}'),
    ('batches',           '{owner,admin,finance}'),
    ('tolls',             '{owner}'),
    ('workers',           '{owner,admin,sorting_supervisor,warehouse_officer,finance}'),
    ('sorting_entries',   '{owner,admin,sorting_supervisor,warehouse_officer}'),
    ('wage_entries',      '{owner,admin,finance,sorting_supervisor}'),
    ('production_stages', '{owner,admin,production_supervisor}'),
    ('bags',              '{owner,admin,logistics_officer,finance}'),
    ('expenses',          '{owner,admin,procurement,warehouse_officer,sorting_supervisor,production_supervisor,logistics_officer,finance}'),
    ('dispatches',        '{owner,admin,finance,logistics_officer}'),
    ('tickets',           '{owner,admin,procurement,warehouse_officer,sorting_supervisor,production_supervisor,logistics_officer,finance,auditor,viewer}'),
    ('ticket_comments',   '{owner,admin,procurement,warehouse_officer,sorting_supervisor,production_supervisor,logistics_officer,finance,auditor,viewer}'),
    ('cash_floats',       '{owner,finance}'),
    ('profiles',          '{owner,admin}')
  ) AS t(tbl, writers)
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', r.tbl);
    EXECUTE format('DROP POLICY IF EXISTS p_read ON %I', r.tbl);
    EXECUTE format('DROP POLICY IF EXISTS p_insert ON %I', r.tbl);
    EXECUTE format('DROP POLICY IF EXISTS p_update ON %I', r.tbl);
    EXECUTE format('DROP POLICY IF EXISTS p_delete ON %I', r.tbl);
    EXECUTE format('CREATE POLICY p_read   ON %I FOR SELECT TO authenticated USING (%s)', r.tbl, read_roles);
    EXECUTE format('CREATE POLICY p_insert ON %I FOR INSERT TO authenticated WITH CHECK (my_role() = ANY (%L::TEXT[]))', r.tbl, r.writers);
    EXECUTE format('CREATE POLICY p_update ON %I FOR UPDATE TO authenticated USING (my_role() = ANY (%L::TEXT[])) WITH CHECK (my_role() = ANY (%L::TEXT[]))', r.tbl, r.writers, r.writers);
    EXECUTE format('CREATE POLICY p_delete ON %I FOR DELETE TO authenticated USING (my_role() = ''owner'')', r.tbl);
  END LOOP;
END $$;

-- Narrower read rules
DROP POLICY IF EXISTS p_read ON cash_floats;
CREATE POLICY p_read ON cash_floats FOR SELECT TO authenticated USING (has_role('owner','admin','finance','auditor') OR buyer_id = auth.uid());
DROP POLICY IF EXISTS p_insert ON profiles;   -- profiles are created by the auth trigger / invite function only

ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_read ON audit_logs;
DROP POLICY IF EXISTS p_insert ON audit_logs;
CREATE POLICY p_read   ON audit_logs FOR SELECT TO authenticated USING (has_role('owner','admin','auditor'));
CREATE POLICY p_insert ON audit_logs FOR INSERT TO authenticated WITH CHECK (my_role() IS NOT NULL AND user_id = auth.uid());

ALTER TABLE alerts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_read ON alerts;
CREATE POLICY p_read ON alerts FOR SELECT TO authenticated USING (my_role() = ANY (target_roles) OR has_role('owner','auditor'));

-- Legacy users table stays sealed; nothing reads it any more
ALTER TABLE users ENABLE ROW LEVEL SECURITY;

-- Function permissions. Supabase grants EXECUTE to anon/authenticated by
-- default, so access is removed explicitly, then given back where intended.
DO $$
DECLARE f TEXT;
BEGIN
  -- callable by signed-in staff (each function checks the role itself)
  FOREACH f IN ARRAY ARRAY['receive_lot(uuid,numeric,numeric,numeric,numeric,numeric,text,text,text,text,text)',
    'record_stage(uuid,text,numeric,numeric,numeric,numeric,text,text,text,text)', 'create_bag(uuid,numeric,text,numeric)',
    'reprint_bag(text)', 'void_bag(text,text)', 'close_batch(uuid,text)', 'close_batch_filling(uuid,text)',
    'mark_alert_read(uuid)', 'resolve_alert(uuid,text)', 'touch_last_login()', 'float_balance(uuid)',
    'my_role()', 'has_role(text[])', 'my_name()', 'setting_num(text,numeric)', 'setting_bool(text,boolean)']
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', f); END IF;
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
  -- internal only: never callable from the app
  FOREACH f IN ARRAY ARRAY['assign_lot_to_batch(uuid)', 'raise_alert(text,text,text,text,text,text,text[])', 'require_role(text[])',
    'app_login(text,text)', 'app_create_user(text,text,text,text,text)', 'app_change_password(uuid,text,text)', 'hash_password(text)',
    'assign_next_doc_number()', 'audit_row()', 'handle_new_auth_user()']
  LOOP
    BEGIN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon, authenticated', f); END IF;
    EXCEPTION WHEN undefined_function THEN NULL;
    END;
  END LOOP;
END $$;


-- ============================================================================
-- PART H — SCORECARDS & REPORT VIEWS (respect row security of the reader)
-- ============================================================================
CREATE OR REPLACE VIEW buyer_scorecard WITH (security_invoker = true) AS
SELECT buyer_id, COALESCE(buyer_name, 'Unknown') AS buyer_name,
       count(*)                                              AS lots,
       round(sum(field_weight_kg), 2)                        AS kg_paid_for,
       round(sum(received_kg), 2)                            AS kg_received,
       round(sum(field_weight_kg - received_kg), 2)          AS kg_short,
       round(100 * sum(field_weight_kg - received_kg) / NULLIF(sum(field_weight_kg),0), 2) AS short_pct,
       round(sum(total_cost) / NULLIF(sum(received_kg),0), 2) AS cost_per_received_kg,
       round(avg(price_per_kg), 2)                           AS avg_price,
       round(avg(moisture_pct), 2)                           AS avg_moisture,
       count(*) FILTER (WHERE qc_status = 'flagged')         AS flagged_lots,
       round(sum(total_cost), 2)                             AS spend
FROM lots WHERE status = 'received' GROUP BY buyer_id, buyer_name;

CREATE OR REPLACE VIEW vendor_scorecard WITH (security_invoker = true) AS
SELECT v.id AS vendor_id, v.name AS vendor_name, count(l.*) AS lots,
       round(sum(l.received_kg), 2) AS kg_received,
       round(100 * sum(l.field_weight_kg - l.received_kg) / NULLIF(sum(l.field_weight_kg),0), 2) AS short_pct,
       round(avg(l.moisture_pct), 2) AS avg_moisture, round(avg(l.contamination_pct), 2) AS avg_contamination,
       round(avg(l.price_per_kg), 2) AS avg_price, count(*) FILTER (WHERE l.qc_status = 'flagged') AS flagged_lots,
       round(avg(b.yield_pct), 2) AS avg_batch_yield
FROM vendors v JOIN lots l ON l.vendor_id = v.id AND l.status = 'received'
LEFT JOIN batches b ON b.id = l.batch_id AND b.status = 'completed'
GROUP BY v.id, v.name;

CREATE OR REPLACE VIEW batch_report WITH (security_invoker = true) AS
SELECT b.id, b.batch_number, b.status, b.rating, b.material_type, b.target_kg, b.input_kg, b.lot_count,
       b.sorted_lots_kg, b.unsorted_lots_kg, b.sorting_output_kg, b.sorting_waste_kg, b.production_input_kg,
       b.dryer_output_kg, b.bag_count, b.bagged_kg, b.yield_pct, b.unaccounted_kg, b.material_cost,
       round(b.material_cost / NULLIF(b.bagged_kg,0), 2) AS material_cost_per_bagged_kg,
       b.opened_at, b.filled_at, b.production_started_at, b.closed_at, b.closed_by_name
FROM batches b;

CREATE OR REPLACE VIEW float_balances WITH (security_invoker = true) AS
SELECT p.id AS buyer_id, p.name AS buyer_name, float_balance(p.id) AS balance
FROM profiles p WHERE p.role IN ('procurement','owner','admin') AND p.is_active;

GRANT SELECT ON buyer_scorecard, vendor_scorecard, batch_report, float_balances TO authenticated;


-- ============================================================================
-- EVIDENCE PHOTOS — private storage bucket (scale photos, receipts)
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'storage') THEN
    INSERT INTO storage.buckets (id, name, public) VALUES ('evidence', 'evidence', false) ON CONFLICT (id) DO NOTHING;
    DROP POLICY IF EXISTS evidence_read ON storage.objects;
    DROP POLICY IF EXISTS evidence_write ON storage.objects;
    CREATE POLICY evidence_read  ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'evidence' AND public.my_role() IS NOT NULL);
    CREATE POLICY evidence_write ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'evidence' AND public.my_role() IS NOT NULL);
    -- no UPDATE / DELETE policy: evidence cannot be replaced or removed from the app
  END IF;
END $$;

-- ============================================================================
-- DONE. Next: create the owner login (see PROGRAMMER NOTE §3), switch off public
-- sign-up, switch ON "Confirm email", deploy the two Edge Functions.
-- ============================================================================
