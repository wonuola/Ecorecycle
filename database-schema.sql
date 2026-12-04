-- ============================================================================
-- ECORECYCLE FACTORY MANAGEMENT SYSTEM — DATABASE SCHEMA v2 (COMMERCIAL GRADE)
-- Run this in Supabase SQL Editor. Safe to re-run (uses IF NOT EXISTS).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 1. USERS
-- ============================================================================
CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    email VARCHAR(255) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    name VARCHAR(255) NOT NULL,
    role VARCHAR(50) NOT NULL DEFAULT 'procurement',
    phone VARCHAR(20),
    is_active BOOLEAN DEFAULT true,
    last_login TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- bcrypt helpers ---------------------------------------------------------
CREATE OR REPLACE FUNCTION hash_password(plain TEXT) RETURNS TEXT AS $$
BEGIN RETURN crypt(plain, gen_salt('bf')); END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE OR REPLACE FUNCTION app_login(p_email TEXT, p_password TEXT)
RETURNS TABLE(id UUID, email TEXT, name TEXT, role TEXT, phone TEXT, is_active BOOLEAN, last_login TIMESTAMPTZ, created_at TIMESTAMPTZ) AS $$
DECLARE u users%ROWTYPE;
BEGIN
  SELECT * INTO u FROM users WHERE users.email = lower(p_email) AND users.is_active = true;
  IF NOT FOUND THEN RETURN; END IF;
  -- support both bcrypt hashes and legacy plaintext seeds
  IF u.password_hash = crypt(p_password, u.password_hash) OR u.password_hash = p_password THEN
    UPDATE users SET last_login = NOW() WHERE users.id = u.id;
    RETURN QUERY SELECT u.id, u.email, u.name, u.role, u.phone, u.is_active, NOW(), u.created_at;
  END IF;
  RETURN;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE OR REPLACE FUNCTION app_change_password(p_user_id UUID, p_old TEXT, p_new TEXT) RETURNS BOOLEAN AS $$
DECLARE u users%ROWTYPE;
BEGIN
  SELECT * INTO u FROM users WHERE users.id = p_user_id;
  IF NOT FOUND THEN RETURN false; END IF;
  IF u.password_hash = crypt(p_old, u.password_hash) OR u.password_hash = p_old THEN
    UPDATE users SET password_hash = crypt(p_new, gen_salt('bf')) WHERE users.id = p_user_id;
    RETURN true;
  END IF;
  RETURN false;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE OR REPLACE FUNCTION app_create_user(p_email TEXT, p_password TEXT, p_name TEXT, p_role TEXT, p_phone TEXT DEFAULT NULL)
RETURNS UUID AS $$
DECLARE new_id UUID;
BEGIN
  INSERT INTO users (email, password_hash, name, role, phone)
  VALUES (lower(p_email), crypt(p_password, gen_salt('bf')), p_name, p_role, p_phone)
  RETURNING users.id INTO new_id;
  RETURN new_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================================================
-- 2. SETTINGS (owner-controlled, key-value)
-- ============================================================================
CREATE TABLE IF NOT EXISTS settings (
    key VARCHAR(100) PRIMARY KEY,
    value TEXT NOT NULL,
    description TEXT,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_by UUID
);
INSERT INTO settings (key, value, description) VALUES
('price_floor_per_kg', '150', 'Owner-set minimum purchase price per kg'),
('price_ceiling_per_kg', '300', 'Owner-set maximum purchase price per kg'),
('moisture_monitoring_enabled', 'true', 'Owner toggle for moisture monitoring on production line'),
('max_batch_kg', '5000', 'Maximum kg per batch (owner-controlled)'),
('toll_threshold_percent', '75', 'Minimum toll fill % before assignment to batch'),
('batch_clause', 'Each batch must be traced to source lots; no mixing without owner approval', 'Batch management clause')
ON CONFLICT (key) DO NOTHING;

-- ============================================================================
-- 3. VENDORS (suppliers, collectors, institutions & buyers)
-- ============================================================================
CREATE TABLE IF NOT EXISTS vendors (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255) NOT NULL,
    type VARCHAR(20) NOT NULL CHECK (type IN ('vendor', 'buyer')),
    category VARCHAR(50) DEFAULT 'vendor' CHECK (category IN ('vendor', 'collector', 'institution')),
    contact_person VARCHAR(255),
    location VARCHAR(255),
    email VARCHAR(255),
    phone VARCHAR(20),
    address TEXT,
    bank_name VARCHAR(255),
    account_number VARCHAR(100),
    account_name VARCHAR(255),
    notes TEXT,
    material_types TEXT[],
    reliability_score INTEGER DEFAULT 80,
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================================
-- 4. LOTS (purchase orders) — auto-creates batch + tolls
-- ============================================================================
CREATE TABLE IF NOT EXISTS lots (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    lot_number VARCHAR(50) UNIQUE NOT NULL,
    vendor_id UUID REFERENCES vendors(id),
    purchase_date DATE NOT NULL,
    expected_kg DECIMAL(10,2) NOT NULL,
    actual_kg DECIMAL(10,2),
    gross_weight DECIMAL(10,2),
    tare_weight DECIMAL(10,2),
    price_per_kg DECIMAL(10,2) NOT NULL,
    total_cost DECIMAL(12,2) NOT NULL,
    material_type VARCHAR(50),
    grade VARCHAR(50),
    status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending', 'in_transit', 'received', 'cancelled')),
    payment_status VARCHAR(20) DEFAULT 'pending' CHECK (payment_status IN ('pending', 'partial', 'paid')),
    amount_paid DECIMAL(12,2) DEFAULT 0,
    payment_account_number VARCHAR(100),
    payment_account_name VARCHAR(255),
    payment_bank_name VARCHAR(255),
    batch_id UUID,
    notes TEXT,
    created_by UUID,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================================
-- 5. GRNs (Goods Receipt Notes)
-- ============================================================================
CREATE TABLE IF NOT EXISTS grns (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    grn_number VARCHAR(50) UNIQUE NOT NULL,
    lot_id UUID REFERENCES lots(id),
    vendor_id UUID REFERENCES vendors(id),
    grn_date DATE NOT NULL,
    material_type VARCHAR(50),
    grade VARCHAR(50),
    gross_weight DECIMAL(10,2),
    tare_weight DECIMAL(10,2),
    net_weight DECIMAL(10,2),
    sample_wet_weight DECIMAL(10,2),
    sample_dry_weight DECIMAL(10,2),
    moisture_content DECIMAL(5,2),
    foreign_particles DECIMAL(5,2),
    price_per_kg DECIMAL(10,2),
    total_cost DECIMAL(12,2),
    payment_status VARCHAR(20) DEFAULT 'pending' CHECK (payment_status IN ('pending', 'partial', 'paid')),
    amount_paid DECIMAL(12,2) DEFAULT 0,
    paid_date DATE,
    payment_method VARCHAR(50),
    paid_into_account VARCHAR(255),
    account_name VARCHAR(255),
    vehicle_number VARCHAR(50),
    driver_name VARCHAR(255),
    driver_phone VARCHAR(20),
    notes TEXT,
    created_by UUID,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================================
-- 6. TRIPS (inward & outward logistics)
-- ============================================================================
CREATE TABLE IF NOT EXISTS trips (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    trip_number VARCHAR(50) UNIQUE NOT NULL,
    lot_id UUID REFERENCES lots(id),
    dispatch_id UUID,
    direction VARCHAR(20) DEFAULT 'inward' CHECK (direction IN ('inward', 'outward')),
    type VARCHAR(20) DEFAULT 'pickup' CHECK (type IN ('pickup', 'delivery', 'transfer')),
    driver_name VARCHAR(255) NOT NULL,
    driver_phone VARCHAR(20),
    vehicle_number VARCHAR(50),
    pickup_location TEXT,
    delivery_location TEXT,
    logistics_cost DECIMAL(10,2) DEFAULT 0,
    fuel_cost DECIMAL(10,2) DEFAULT 0,
    driver_wage DECIMAL(10,2) DEFAULT 0,
    other_costs DECIMAL(10,2) DEFAULT 0,
    status VARCHAR(20) DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'in_transit', 'completed', 'cancelled')),
    scheduled_date DATE,
    completed_date DATE,
    departure_time TIMESTAMP WITH TIME ZONE,
    arrival_time TIMESTAMP WITH TIME ZONE,
    account_number VARCHAR(100),
    account_name VARCHAR(255),
    bank_name VARCHAR(255),
    payment_timing VARCHAR(20) CHECK (payment_timing IN ('before', 'after', 'pending')),
    payment_status VARCHAR(20) CHECK (payment_status IN ('paid', 'unpaid', 'partial')),
    amount_paid DECIMAL(10,2) DEFAULT 0,
    notes TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================================
-- 7. HANDLING (pickup & offloading)
-- ============================================================================
CREATE TABLE IF NOT EXISTS handling (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    lot_id UUID REFERENCES lots(id),
    batch_id UUID,
    event_type VARCHAR(20) DEFAULT 'offloading' CHECK (event_type IN ('pickup', 'offloading', 'loading', 'transfer')),
    offloader_name VARCHAR(255),
    handling_cost DECIMAL(10,2) DEFAULT 0,
    offloading_date DATE,
    notes TEXT,
    account_number VARCHAR(100),
    account_name VARCHAR(255),
    bank_name VARCHAR(255),
    payment_timing VARCHAR(20) CHECK (payment_timing IN ('before', 'after', 'pending')),
    payment_status VARCHAR(20) CHECK (payment_status IN ('paid', 'unpaid', 'partial')),
    amount_paid DECIMAL(10,2) DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================================
-- 8. BATCHES
-- ============================================================================
CREATE TABLE IF NOT EXISTS batches (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    batch_number VARCHAR(50) UNIQUE NOT NULL,
    lot_id UUID REFERENCES lots(id),
    initial_weight DECIMAL(10,2) NOT NULL,
    sorted_pet_weight DECIMAL(10,2) DEFAULT 0,
    caps_weight DECIMAL(10,2) DEFAULT 0,
    labels_weight DECIMAL(10,2) DEFAULT 0,
    ground_flakes_weight DECIMAL(10,2) DEFAULT 0,
    washed_flakes_weight DECIMAL(10,2) DEFAULT 0,
    final_dry_flakes_weight DECIMAL(10,2) DEFAULT 0,
    rejects_weight DECIMAL(10,2) DEFAULT 0,
    total_yield_percent DECIMAL(5,2) DEFAULT 0,
    material_cost DECIMAL(12,2) DEFAULT 0,
    labour_cost DECIMAL(12,2) DEFAULT 0,
    logistics_cost DECIMAL(12,2) DEFAULT 0,
    handling_cost DECIMAL(12,2) DEFAULT 0,
    other_cost DECIMAL(12,2) DEFAULT 0,
    cost_per_kg DECIMAL(10,2) DEFAULT 0,
    moisture_content DECIMAL(5,2),
    sticker_printed BOOLEAN DEFAULT false,
    current_state VARCHAR(50) DEFAULT 'unsorted_pet',
    status VARCHAR(20) DEFAULT 'active' CHECK (status IN ('active', 'completed', 'dispatched', 'archived')),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================================
-- 9. TOLLS (75% threshold rule)
-- ============================================================================
CREATE TABLE IF NOT EXISTS tolls (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    toll_number VARCHAR(50) UNIQUE NOT NULL,
    lot_id UUID REFERENCES lots(id),
    batch_id UUID REFERENCES batches(id),
    kg DECIMAL(10,2) NOT NULL,
    fill_percent DECIMAL(5,2) DEFAULT 0,
    status VARCHAR(20) DEFAULT 'open' CHECK (status IN ('open', 'assigned', 'cancelled')),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================================
-- 10. WORKERS (with bank details)
-- ============================================================================
CREATE TABLE IF NOT EXISTS workers (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255) NOT NULL,
    role VARCHAR(50) DEFAULT 'sorter',
    phone VARCHAR(20),
    bank_name VARCHAR(255),
    account_number VARCHAR(100),
    account_name VARCHAR(255),
    is_active BOOLEAN DEFAULT true,
    total_kg_sorted DECIMAL(10,2) DEFAULT 0,
    total_wages_earned DECIMAL(12,2) DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================================
-- 11. SORTING ENTRIES
-- ============================================================================
CREATE TABLE IF NOT EXISTS sorting_entries (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    batch_id UUID REFERENCES batches(id) ON DELETE CASCADE,
    worker_id UUID REFERENCES workers(id),
    kg_sorted DECIMAL(10,2) NOT NULL,
    waste_kg DECIMAL(10,2) DEFAULT 0,
    wage_amount DECIMAL(10,2) DEFAULT 0,
    date DATE NOT NULL,
    notes TEXT,
    account_number VARCHAR(100),
    account_name VARCHAR(255),
    bank_name VARCHAR(255),
    payment_timing VARCHAR(20) CHECK (payment_timing IN ('before', 'after', 'pending')),
    payment_status VARCHAR(20) CHECK (payment_status IN ('paid', 'unpaid', 'partial')),
    amount_paid DECIMAL(10,2) DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================================
-- 12. WAGE ENTRIES
-- ============================================================================
CREATE TABLE IF NOT EXISTS wage_entries (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    worker_id UUID REFERENCES workers(id),
    amount DECIMAL(10,2) NOT NULL,
    date DATE NOT NULL,
    notes TEXT,
    created_by UUID,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================================
-- 13. PRODUCTION STAGES (linked to batches)
-- ============================================================================
CREATE TABLE IF NOT EXISTS production_stages (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    batch_id UUID REFERENCES batches(id) ON DELETE CASCADE,
    stage VARCHAR(30) NOT NULL CHECK (stage IN ('sorting', 'grinding', 'washing', 'drying', 'bagging')),
    weight_in DECIMAL(10,2) NOT NULL,
    weight_out DECIMAL(10,2),
    moisture_in DECIMAL(5,2),
    moisture_out DECIMAL(5,2),
    loss_kg DECIMAL(10,2) DEFAULT 0,
    loss_percent DECIMAL(5,2) DEFAULT 0,
    operator_name VARCHAR(255),
    machine_id VARCHAR(100),
    start_time TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    end_time TIMESTAMP WITH TIME ZONE,
    quality_check VARCHAR(20) DEFAULT 'pending' CHECK (quality_check IN ('pass', 'fail', 'pending')),
    notes TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================================
-- 14. BAGS (bag labeling)
-- ============================================================================
CREATE TABLE IF NOT EXISTS bags (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    bag_number VARCHAR(50) UNIQUE NOT NULL,
    batch_id UUID REFERENCES batches(id) ON DELETE CASCADE,
    weight_kg DECIMAL(10,2) NOT NULL,
    qr_code TEXT,
    barcode TEXT,
    printed BOOLEAN DEFAULT false,
    dispatched BOOLEAN DEFAULT false,
    dispatch_id UUID,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================================
-- 15. EXPENSES
-- ============================================================================
CREATE TABLE IF NOT EXISTS expenses (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    category VARCHAR(50) NOT NULL,
    amount DECIMAL(10,2) NOT NULL,
    description TEXT,
    date DATE NOT NULL,
    batch_id UUID REFERENCES batches(id),
    allocated_to VARCHAR(100),
    account_name VARCHAR(255),
    account_number VARCHAR(100),
    bank_name VARCHAR(255),
    payment_method VARCHAR(50),
    payment_status VARCHAR(20) DEFAULT 'pending' CHECK (payment_status IN ('pending', 'partial', 'paid')),
    amount_paid DECIMAL(10,2) DEFAULT 0,
    is_paid BOOLEAN DEFAULT false,
    created_by UUID,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================================
-- 16. DISPATCHES
-- ============================================================================
CREATE TABLE IF NOT EXISTS dispatches (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    dispatch_number VARCHAR(50) UNIQUE NOT NULL,
    batch_id UUID REFERENCES batches(id),
    buyer_id UUID REFERENCES vendors(id),
    quantity_kg DECIMAL(10,2) NOT NULL,
    price_per_kg DECIMAL(10,2) NOT NULL,
    total_amount DECIMAL(12,2) NOT NULL,
    handling_cost DECIMAL(10,2) DEFAULT 0,
    delivery_cost DECIMAL(10,2) DEFAULT 0,
    dispatch_date DATE,
    delivery_status VARCHAR(20) DEFAULT 'preparing' CHECK (delivery_status IN ('preparing', 'dispatched', 'in_transit', 'delivered', 'confirmed')),
    payment_status VARCHAR(20) DEFAULT 'pending' CHECK (payment_status IN ('pending', 'partial', 'paid')),
    amount_paid DECIMAL(12,2) DEFAULT 0,
    payment_date DATE,
    payment_received_date DATE,
    received_into_account VARCHAR(255),
    notes TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================================
-- 17. TICKETS + COMMENTS
-- ============================================================================
CREATE TABLE IF NOT EXISTS tickets (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    ticket_number VARCHAR(50) UNIQUE NOT NULL,
    title VARCHAR(255) NOT NULL,
    description TEXT,
    category VARCHAR(50) NOT NULL,
    priority VARCHAR(20) DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'critical')),
    status VARCHAR(20) DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
    batch_id UUID REFERENCES batches(id),
    created_by UUID,
    assigned_to UUID,
    resolution TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    resolved_at TIMESTAMP WITH TIME ZONE
);

CREATE TABLE IF NOT EXISTS ticket_comments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    ticket_id UUID REFERENCES tickets(id) ON DELETE CASCADE,
    user_id UUID,
    user_name VARCHAR(255),
    comment TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================================
-- 18. AUDIT LOGS
-- ============================================================================
CREATE TABLE IF NOT EXISTS audit_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID,
    user_name VARCHAR(255),
    action VARCHAR(100) NOT NULL,
    entity_type VARCHAR(50) NOT NULL,
    entity_id TEXT,
    old_values JSONB,
    new_values JSONB,
    field_name VARCHAR(255),
    reason TEXT,
    ip_address VARCHAR(50),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================================
-- INDEXES
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_lots_vendor ON lots(vendor_id);
CREATE INDEX IF NOT EXISTS idx_lots_status ON lots(status);
CREATE INDEX IF NOT EXISTS idx_grns_lot ON grns(lot_id);
CREATE INDEX IF NOT EXISTS idx_trips_lot ON trips(lot_id);
CREATE INDEX IF NOT EXISTS idx_batches_lot ON batches(lot_id);
CREATE INDEX IF NOT EXISTS idx_batches_status ON batches(status);
CREATE INDEX IF NOT EXISTS idx_sorting_batch ON sorting_entries(batch_id);
CREATE INDEX IF NOT EXISTS idx_sorting_worker ON sorting_entries(worker_id);
CREATE INDEX IF NOT EXISTS idx_stages_batch ON production_stages(batch_id);
CREATE INDEX IF NOT EXISTS idx_bags_batch ON bags(batch_id);
CREATE INDEX IF NOT EXISTS idx_dispatches_batch ON dispatches(batch_id);
CREATE INDEX IF NOT EXISTS idx_expenses_batch ON expenses(batch_id);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);

-- ============================================================================
-- RLS — permissive for authenticated app usage; users table protected
-- ============================================================================
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS users_no_direct_read ON users;
CREATE POLICY users_no_direct_read ON users FOR ALL USING (false) WITH CHECK (false);
-- (login happens only through the app_login SECURITY DEFINER function)

-- ============================================================================
-- SEED DEFAULT USERS (bcrypt-hashed)
-- ============================================================================
INSERT INTO users (email, password_hash, name, role, is_active) VALUES
('owner@ecorecycle.com', crypt('owner123', gen_salt('bf')), 'Business Owner', 'owner', true),
('admin@ecorecycle.com', crypt('admin123', gen_salt('bf')), 'System Administrator', 'admin', true),
('procurement@ecorecycle.com', crypt('procure123', gen_salt('bf')), 'Procurement Officer', 'procurement', true),
('warehouse@ecorecycle.com', crypt('warehouse123', gen_salt('bf')), 'Warehouse Officer', 'warehouse_officer', true),
('sorting@ecorecycle.com', crypt('sorting123', gen_salt('bf')), 'Sorting Supervisor', 'sorting_supervisor', true),
('production@ecorecycle.com', crypt('production123', gen_salt('bf')), 'Production Supervisor', 'production_supervisor', true),
('logistics@ecorecycle.com', crypt('logistics123', gen_salt('bf')), 'Logistics Officer', 'logistics_officer', true),
('finance@ecorecycle.com', crypt('finance123', gen_salt('bf')), 'Finance Officer', 'finance', true),
('auditor@ecorecycle.com', crypt('auditor123', gen_salt('bf')), 'System Auditor', 'auditor', true)
ON CONFLICT (email) DO NOTHING;

-- ============================================================================
-- MIGRATION for existing deployments: allow 'completed' batch status
-- (bagging totals close each batch's production audit)
-- ============================================================================
ALTER TABLE batches DROP CONSTRAINT IF EXISTS batches_status_check;
ALTER TABLE batches ADD CONSTRAINT batches_status_check CHECK (status IN ('active', 'completed', 'dispatched', 'archived'));
