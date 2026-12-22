-- DialBridge Commercial Licensing & Payments Schema (PostgreSQL 14+)
-- Portable standalone SQL file for Cloud SQL or self-hosted Windows/Linux VPS PostgreSQL.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS commercial_users (
  id SERIAL PRIMARY KEY,
  uid TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  password_hash TEXT,
  role TEXT NOT NULL DEFAULT 'customer',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS commercial_sessions (
  id SERIAL PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES commercial_users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS plans (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_inr_paise INTEGER NOT NULL,
  license_count INTEGER NOT NULL DEFAULT 1,
  trial_hours INTEGER,
  update_days INTEGER NOT NULL DEFAULT 365,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id INTEGER NOT NULL REFERENCES commercial_users(id) ON DELETE CASCADE,
  plan_code TEXT NOT NULL,
  order_type TEXT NOT NULL DEFAULT 'purchase',
  target_license_id UUID,
  target_batch_id TEXT,
  razorpay_order_id TEXT NOT NULL UNIQUE,
  razorpay_payment_id TEXT,
  amount_paise INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'created',
  key_batch_id TEXT,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS licenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key_hash TEXT NOT NULL UNIQUE,
  key_prefix TEXT NOT NULL,
  encrypted_key TEXT NOT NULL,
  key_batch_id TEXT NOT NULL,
  owner_user_id INTEGER NOT NULL REFERENCES commercial_users(id) ON DELETE CASCADE,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  plan_code TEXT NOT NULL,
  edition TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  activated_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  updates_until TIMESTAMPTZ,
  machine_id_hash TEXT,
  machine_label TEXT,
  reset_count INTEGER NOT NULL DEFAULT 0,
  last_reset_at TIMESTAMPTZ,
  last_check_in_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS machine_trial_claims (
  id SERIAL PRIMARY KEY,
  machine_id_hash TEXT NOT NULL UNIQUE,
  owner_user_id INTEGER NOT NULL REFERENCES commercial_users(id) ON DELETE CASCADE,
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id SERIAL PRIMARY KEY,
  event_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS releases (
  id SERIAL PRIMARY KEY,
  edition TEXT NOT NULL,
  version TEXT NOT NULL,
  download_url TEXT NOT NULL,
  sha256 TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS download_logs (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES commercial_users(id) ON DELETE CASCADE,
  license_id UUID REFERENCES licenses(id) ON DELETE SET NULL,
  release_id INTEGER NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for fast license checks and reporting
CREATE INDEX IF NOT EXISTS idx_licenses_owner ON licenses(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_licenses_batch ON licenses(key_batch_id);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON commercial_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_releases_edition_active ON releases(edition, is_active);

-- Default DialBridge one-time pricing & annual update renewal tiers
INSERT INTO plans (code, name, description, price_inr_paise, license_count, trial_hours, update_days, is_active)
VALUES
  (
    'single_trial',
    'Single-User Free Trial (24 Hours)',
    'Try DialBridge for 24 hours on 1 PC. Locks automatically after 24 hours UTC time.',
    0,
    1,
    24,
    0,
    TRUE
  ),
  (
    'single_onetime',
    'Single-User License',
    '1 perpetual license key for 1 PC/workspace. Includes 1 year of software updates and support.',
    499900,
    1,
    NULL,
    365,
    TRUE
  ),
  (
    'reseller_25_pack',
    'Reseller 25-Key Pack',
    '25 individual perpetual license keys plus the compiled software only. Includes 1 year of updates and support.',
    1499900,
    25,
    NULL,
    365,
    TRUE
  ),
  (
    'updates_renewal_single',
    'Single-User Updates & Support Renewal (1 Year)',
    'Extend software updates and support by 1 year for an existing Single-User license key.',
    149900,
    0,
    NULL,
    365,
    TRUE
  ),
  (
    'updates_renewal_reseller',
    'Reseller 25-Key Updates & Support Renewal (1 Year)',
    'Extend software updates and support by 1 year for all 25 keys in a Reseller license batch.',
    399900,
    0,
    NULL,
    365,
    TRUE
  )
ON CONFLICT (code) DO NOTHING;
