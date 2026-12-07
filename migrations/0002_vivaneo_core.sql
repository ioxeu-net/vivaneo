PRAGMA foreign_keys = ON;

-- VivaNeo: estrutura operacional inicial. Valores monetários sempre em centavos.
-- Nenhuma senha bancária ou token bruto deve ser armazenado nestas tabelas.

ALTER TABLE accounts ADD COLUMN business_segment TEXT NOT NULL DEFAULT 'servicos';
ALTER TABLE accounts ADD COLUMN currency TEXT NOT NULL DEFAULT 'BRL';

CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_account_id ON customers(account_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_services_account_id ON services(account_id, id);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  sku TEXT,
  name TEXT NOT NULL,
  description TEXT,
  price_cents INTEGER NOT NULL CHECK(price_cents >= 0),
  cost_cents INTEGER CHECK(cost_cents IS NULL OR cost_cents >= 0),
  stock_quantity REAL NOT NULL DEFAULT 0 CHECK(stock_quantity >= 0),
  manages_stock INTEGER NOT NULL DEFAULT 0 CHECK(manages_stock IN (0,1)),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(account_id, id),
  UNIQUE(account_id, sku),
  FOREIGN KEY(account_id) REFERENCES accounts(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_products_account_active ON products(account_id, active, name);

CREATE TABLE IF NOT EXISTS cash_registers (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT 'Caixa principal',
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  UNIQUE(account_id, id),
  FOREIGN KEY(account_id) REFERENCES accounts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS cash_sessions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  register_id TEXT NOT NULL,
  opened_by TEXT,
  closed_by TEXT,
  opening_amount_cents INTEGER NOT NULL DEFAULT 0 CHECK(opening_amount_cents >= 0),
  expected_amount_cents INTEGER,
  counted_amount_cents INTEGER,
  difference_cents INTEGER,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed','cancelled')),
  opened_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  closed_at TEXT,
  notes TEXT,
  UNIQUE(account_id, id),
  FOREIGN KEY(account_id, register_id) REFERENCES cash_registers(account_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_cash_one_open_per_register
  ON cash_sessions(account_id, register_id) WHERE status='open';

CREATE TABLE IF NOT EXISTS sales (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  customer_id TEXT,
  cash_session_id TEXT,
  sale_number INTEGER,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','partially_paid','paid','cancelled','refunded')),
  subtotal_cents INTEGER NOT NULL DEFAULT 0 CHECK(subtotal_cents >= 0),
  discount_cents INTEGER NOT NULL DEFAULT 0 CHECK(discount_cents >= 0),
  total_cents INTEGER NOT NULL DEFAULT 0 CHECK(total_cents >= 0),
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT,
  UNIQUE(account_id, id),
  FOREIGN KEY(account_id) REFERENCES accounts(id) ON DELETE CASCADE,
  FOREIGN KEY(account_id, customer_id) REFERENCES customers(account_id, id),
  FOREIGN KEY(account_id, cash_session_id) REFERENCES cash_sessions(account_id, id)
);
CREATE INDEX IF NOT EXISTS idx_sales_account_date ON sales(account_id, created_at DESC, status);
CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales(account_id, customer_id, created_at DESC);

CREATE TABLE IF NOT EXISTS sale_items (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  sale_id TEXT NOT NULL,
  item_type TEXT NOT NULL CHECK(item_type IN ('product','service','custom')),
  product_id TEXT,
  service_id TEXT,
  description TEXT NOT NULL,
  quantity REAL NOT NULL CHECK(quantity > 0),
  unit_price_cents INTEGER NOT NULL CHECK(unit_price_cents >= 0),
  total_cents INTEGER NOT NULL CHECK(total_cents >= 0),
  FOREIGN KEY(account_id, sale_id) REFERENCES sales(account_id, id) ON DELETE CASCADE,
  FOREIGN KEY(account_id, product_id) REFERENCES products(account_id, id),
  FOREIGN KEY(account_id, service_id) REFERENCES services(account_id, id),
  CHECK((item_type='product' AND product_id IS NOT NULL AND service_id IS NULL) OR
        (item_type='service' AND service_id IS NOT NULL AND product_id IS NULL) OR
        (item_type='custom' AND product_id IS NULL AND service_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(account_id, sale_id);

CREATE TABLE IF NOT EXISTS payment_methods (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  code TEXT NOT NULL CHECK(code IN ('cash','pix','debit_card','credit_card','transfer','other')),
  display_name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  UNIQUE(account_id, id),
  UNIQUE(account_id, code),
  FOREIGN KEY(account_id) REFERENCES accounts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS receivables (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  sale_id TEXT NOT NULL,
  customer_id TEXT,
  installment_number INTEGER NOT NULL DEFAULT 1,
  installments_total INTEGER NOT NULL DEFAULT 1,
  amount_cents INTEGER NOT NULL CHECK(amount_cents >= 0),
  due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','partially_paid','paid','overdue','cancelled')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(account_id, id),
  FOREIGN KEY(account_id, sale_id) REFERENCES sales(account_id, id),
  FOREIGN KEY(account_id, customer_id) REFERENCES customers(account_id, id)
);
CREATE INDEX IF NOT EXISTS idx_receivables_due ON receivables(account_id, status, due_date);

CREATE TABLE IF NOT EXISTS payment_transactions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  sale_id TEXT,
  receivable_id TEXT,
  payment_method_id TEXT,
  provider_code TEXT,
  provider_transaction_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('requested','pending','confirmed','received','failed','cancelled','refunded','chargeback')),
  amount_cents INTEGER NOT NULL CHECK(amount_cents >= 0),
  fee_cents INTEGER NOT NULL DEFAULT 0 CHECK(fee_cents >= 0),
  net_amount_cents INTEGER,
  confirmed_at TEXT,
  received_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(account_id, id),
  FOREIGN KEY(account_id, sale_id) REFERENCES sales(account_id, id),
  FOREIGN KEY(account_id, receivable_id) REFERENCES receivables(account_id, id),
  FOREIGN KEY(account_id, payment_method_id) REFERENCES payment_methods(account_id, id)
);
CREATE INDEX IF NOT EXISTS idx_payments_account_status ON payment_transactions(account_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS card_fee_rules (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  provider_name TEXT NOT NULL,
  card_type TEXT NOT NULL CHECK(card_type IN ('debit','credit')),
  installments INTEGER NOT NULL DEFAULT 1 CHECK(installments >= 1 AND installments <= 24),
  fee_basis_points INTEGER NOT NULL CHECK(fee_basis_points >= 0),
  fixed_fee_cents INTEGER NOT NULL DEFAULT 0 CHECK(fixed_fee_cents >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(account_id, id),
  FOREIGN KEY(account_id) REFERENCES accounts(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_card_fees_account ON card_fee_rules(account_id, provider_name, card_type, installments, active);

CREATE TABLE IF NOT EXISTS bank_connections (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  provider_code TEXT NOT NULL CHECK(provider_code IN ('banco_brasil','nubank','itau','caixa','santander','bradesco','mercado_pago','paypal')),
  connection_mode TEXT NOT NULL DEFAULT 'provider_oauth' CHECK(connection_mode IN ('provider_oauth','api_credentials','manual')),
  external_account_reference TEXT,
  secret_reference TEXT,
  status TEXT NOT NULL DEFAULT 'not_configured' CHECK(status IN ('not_configured','pending','connected','error','disconnected')),
  is_primary INTEGER NOT NULL DEFAULT 0 CHECK(is_primary IN (0,1)),
  capabilities_json TEXT NOT NULL DEFAULT '{}',
  last_verified_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(account_id, id),
  UNIQUE(account_id, provider_code),
  FOREIGN KEY(account_id) REFERENCES accounts(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_bank_primary_per_account
  ON bank_connections(account_id) WHERE is_primary=1 AND status='connected';

CREATE TABLE IF NOT EXISTS marketing_preferences (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  channel TEXT NOT NULL CHECK(channel IN ('whatsapp','email','sms')),
  consent_status TEXT NOT NULL DEFAULT 'unknown' CHECK(consent_status IN ('unknown','opted_in','opted_out')),
  consent_source TEXT,
  consented_at TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(account_id, customer_id, channel),
  FOREIGN KEY(account_id, customer_id) REFERENCES customers(account_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS customer_return_patterns (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  observed_interval_days INTEGER,
  confidence REAL NOT NULL DEFAULT 0 CHECK(confidence >= 0 AND confidence <= 1),
  last_calculated_at TEXT,
  owner_override_days INTEGER,
  UNIQUE(account_id, customer_id),
  FOREIGN KEY(account_id, customer_id) REFERENCES customers(account_id, id) ON DELETE CASCADE
);

-- Remove os registros artificiais usados somente na demonstração anterior.
DELETE FROM appointments WHERE account_id='demo-profissional';
DELETE FROM services WHERE account_id='demo-profissional';
DELETE FROM customers WHERE account_id='demo-profissional';
DELETE FROM integrations WHERE account_id='demo-profissional';
DELETE FROM conversations WHERE account_id='demo-profissional';
DELETE FROM messages WHERE account_id='demo-profissional';
DELETE FROM audit_log WHERE account_id='demo-profissional';
DELETE FROM accounts WHERE id='demo-profissional';
