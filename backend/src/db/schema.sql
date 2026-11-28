PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'manufacturer', 'retailer', 'operator')),
  company_name TEXT NOT NULL DEFAULT '',
  linked_contact_id TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('manufacturer', 'retailer')),
  name TEXT NOT NULL,
  company_name TEXT NOT NULL,
  contact_person TEXT NOT NULL,
  country_code TEXT NOT NULL DEFAULT '+91',
  phone_number TEXT NOT NULL,
  full_phone TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  notify_sms INTEGER NOT NULL DEFAULT 1,
  notify_email INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  consent_given INTEGER NOT NULL DEFAULT 0,
  consent_at TEXT,
  is_placeholder INTEGER NOT NULL DEFAULT 0,
  alert_categories TEXT NOT NULL DEFAULT '["temperature","tamper","impact","movement","geofence","connectivity","theft"]',
  severity_preferences TEXT NOT NULL DEFAULT '["critical"]',
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS medicines (
  id TEXT PRIMARY KEY,
  medicine_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  generic_name TEXT NOT NULL DEFAULT '',
  brand_name TEXT NOT NULL DEFAULT '',
  manufacturer_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  manufacturer_name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Biologics',
  dosage_form TEXT NOT NULL DEFAULT '',
  strength TEXT NOT NULL DEFAULT '',
  batch_number TEXT NOT NULL,
  manufacturing_date TEXT NOT NULL DEFAULT '',
  expiry_date TEXT NOT NULL DEFAULT '',
  quantity REAL NOT NULL DEFAULT 0,
  unit TEXT NOT NULL DEFAULT 'vials',
  description TEXT NOT NULL DEFAULT '',
  packaging_info TEXT NOT NULL DEFAULT '',
  photo_data_url TEXT,
  document_name TEXT,
  document_mime TEXT,
  document_path TEXT,
  is_example INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS medicine_storage_requirements (
  medicine_id TEXT PRIMARY KEY REFERENCES medicines(id) ON DELETE CASCADE,
  min_temp_c REAL NOT NULL,
  max_temp_c REAL NOT NULL,
  max_excursion_minutes REAL NOT NULL DEFAULT 15,
  max_impact_g REAL NOT NULL DEFAULT 2.4,
  max_vibration_rms_g REAL NOT NULL DEFAULT 0.35,
  max_gyro_dps REAL NOT NULL DEFAULT 65,
  special_handling TEXT NOT NULL DEFAULT '',
  cold_chain_required INTEGER NOT NULL DEFAULT 1,
  authorized_opening_req TEXT NOT NULL DEFAULT '',
  transport_restrictions TEXT NOT NULL DEFAULT '',
  unmonitored_requirements TEXT NOT NULL DEFAULT '',
  reference_doc_name TEXT NOT NULL DEFAULT '',
  validated_by_manufacturer INTEGER NOT NULL DEFAULT 0,
  validated_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS shipments (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  medicine_id TEXT REFERENCES medicines(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  batch_number TEXT NOT NULL,
  quantity REAL NOT NULL DEFAULT 0,
  unit TEXT NOT NULL DEFAULT 'units',
  manufacturer_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  retailer_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  manufacturer_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  retailer_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  source TEXT NOT NULL,
  destination TEXT NOT NULL,
  dest_lat REAL,
  dest_lng REAL,
  geofence_center_lat REAL,
  geofence_center_lng REAL,
  geofence_radius_m REAL NOT NULL DEFAULT 2500,
  authorized_route TEXT NOT NULL DEFAULT '',
  special_instructions TEXT NOT NULL DEFAULT '',
  container_security_status TEXT NOT NULL DEFAULT 'Sealed',
  is_active INTEGER NOT NULL DEFAULT 0,
  dispatch_time TEXT,
  expected_delivery_time TEXT,
  min_temp REAL NOT NULL DEFAULT 2.0,
  max_temp REAL NOT NULL DEFAULT 8.0,
  status TEXT NOT NULL DEFAULT 'preparing' CHECK (status IN (
    'preparing', 'ready_for_dispatch', 'in_transit', 'warning',
    'critical_anomaly', 'delivered', 'under_inspection',
    'planned', 'stationary', 'archived'
  )),
  device_id TEXT NOT NULL DEFAULT 'PT-001',
  authorized_opening INTEGER NOT NULL DEFAULT 0,
  authorized_opening_until TEXT,
  hall_closed_value INTEGER NOT NULL DEFAULT 0,
  retailer_acknowledged INTEGER NOT NULL DEFAULT 0,
  retailer_acknowledged_at TEXT,
  retailer_acknowledged_by TEXT,
  retailer_receipt_note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS shipment_contacts (
  shipment_id TEXT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('manufacturer', 'retailer')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (shipment_id, contact_id)
);

CREATE TABLE IF NOT EXISTS sensor_readings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shipment_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  source_mode TEXT NOT NULL CHECK (source_mode IN ('hardware', 'simulation')),
  counter INTEGER,
  recorded_at TEXT NOT NULL,
  temperature REAL,
  temp_ok INTEGER NOT NULL DEFAULT 0,
  ax REAL,
  ay REAL,
  az REAL,
  accel_magnitude REAL,
  gx REAL,
  gy REAL,
  gz REAL,
  gyro_magnitude REAL,
  mpu_ok INTEGER NOT NULL DEFAULT 0,
  hall INTEGER,
  container_open INTEGER,
  c3_connected INTEGER NOT NULL DEFAULT 0,
  latitude REAL,
  longitude REAL,
  gps_valid INTEGER NOT NULL DEFAULT 0,
  satellites INTEGER,
  altitude REAL,
  speed REAL,
  gps_age_ms INTEGER,
  raw_payload TEXT
);

CREATE INDEX IF NOT EXISTS idx_readings_shipment_mode_time
  ON sensor_readings(shipment_id, source_mode, recorded_at DESC);

CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY,
  event_code TEXT NOT NULL UNIQUE,
  shipment_id TEXT NOT NULL,
  source_mode TEXT NOT NULL CHECK (source_mode IN ('hardware', 'simulation')),
  anomaly_type TEXT NOT NULL,
  category TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  title TEXT NOT NULL,
  reason TEXT NOT NULL,
  sensor_evidence TEXT NOT NULL,
  anomaly_score REAL,
  confidence REAL,
  latitude REAL,
  longitude REAL,
  location_is_live INTEGER NOT NULL DEFAULT 0,
  detected_at TEXT NOT NULL,
  resolved_at TEXT,
  acknowledged INTEGER NOT NULL DEFAULT 0,
  acknowledged_by TEXT,
  acknowledged_at TEXT,
  acknowledgment_note TEXT
);

CREATE INDEX IF NOT EXISTS idx_alerts_mode_time
  ON alerts(source_mode, detected_at DESC);

CREATE TABLE IF NOT EXISTS notification_logs (
  id TEXT PRIMARY KEY,
  alert_id TEXT REFERENCES alerts(id) ON DELETE CASCADE,
  shipment_id TEXT NOT NULL,
  medicine_name TEXT NOT NULL DEFAULT '',
  batch_number TEXT NOT NULL DEFAULT '',
  anomaly_type TEXT NOT NULL DEFAULT '',
  severity TEXT NOT NULL DEFAULT '',
  source_mode TEXT NOT NULL DEFAULT 'hardware' CHECK (source_mode IN ('hardware', 'simulation')),
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  recipient_name TEXT NOT NULL,
  recipient_role TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('sms', 'email', 'in_app')),
  destination TEXT NOT NULL,
  message_body TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN (
    'pending', 'submitted', 'delivered', 'failed',
    'skipped_settings', 'skipped_cooldown', 'skipped_simulation'
  )),
  attempts INTEGER NOT NULL DEFAULT 1,
  retry_count INTEGER NOT NULL DEFAULT 0,
  provider_message_id TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notifications_created
  ON notification_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT,
  actor_email TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_created
  ON audit_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
