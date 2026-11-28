import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { env } from '../config/env.ts';
import type { SystemSettings } from '../types/index.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_SETTINGS: SystemSettings = {
  hall_closed_value: 0,
  temp_hysteresis_c: 0.3,
  temp_debounce_samples: 3,
  impact_threshold_g: 2.4,
  vibration_rms_threshold_g: 0.35,
  gyro_threshold_dps: 65,
  stationary_speed_threshold_kmh: 3.5,
  c3_timeout_ms: 6000,
  gps_loss_debounce_samples: 4,
  opening_debounce_samples: 2,
  notification_cooldown_sec: 180,
  serial_auto_reconnect: env.serialAutoReconnect,
  use_isolation_forest: env.enablePythonIsolationForest,
  default_geofence_radius_m: 2500,
  auto_notifications_enabled: env.autoNotificationsEnabled,
  sms_notifications_enabled: env.smsNotificationsEnabled,
  email_notifications_enabled: env.emailNotificationsEnabled,
  suppress_external_notifications: env.hardwareDebugDisableNotifications,
  notify_on_warning: false,
  notify_on_critical: true,
};

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, key] = storedHash.split(':');
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export class PharmaDatabase {
  public db: DatabaseSync;

  constructor(dbPath: string = env.dbPath) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    fs.mkdirSync(env.uploadsDir, { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.migrateExistingTables();
    const schemaPath = path.join(__dirname, 'schema.sql');
    const schemaSql = fs.readFileSync(schemaPath, 'utf-8');
    this.db.exec(schemaSql);
    this.seedDefaults();
  }

  private getTableColumns(tableName: string): Set<string> {
    const rows = this.db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
    return new Set(rows.map((r) => r.name));
  }

  private tableExists(tableName: string): boolean {
    const row = this.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(tableName) as { name?: string } | undefined;
    return Boolean(row?.name);
  }

  private migrateExistingTables(): void {
    // 1. Migrate users table if created before RBAC columns
    if (this.tableExists('users')) {
      const cols = this.getTableColumns('users');
      const tbl = this.db
        .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'")
        .get() as { sql?: string } | undefined;
      if (!cols.has('company_name') || (tbl?.sql && !tbl.sql.includes("'manufacturer'"))) {
        this.db.exec(`
          PRAGMA foreign_keys = OFF;
          BEGIN TRANSACTION;
          CREATE TABLE users_new (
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
          INSERT INTO users_new (id, email, name, role, company_name, linked_contact_id, active, password_hash, created_at)
          SELECT
            id, email, name,
            CASE WHEN role IN ('admin', 'manufacturer', 'retailer', 'operator') THEN role ELSE 'admin' END,
            ${cols.has('company_name') ? 'company_name' : "''"},
            ${cols.has('linked_contact_id') ? 'linked_contact_id' : 'NULL'},
            ${cols.has('active') ? 'active' : '1'},
            password_hash, created_at
          FROM users;
          DROP TABLE users;
          ALTER TABLE users_new RENAME TO users;
          COMMIT;
          PRAGMA foreign_keys = ON;
        `);
      }
    }

    // 2. Migrate contacts table for consent, severity preferences & placeholder flags
    if (this.tableExists('contacts')) {
      const cols = this.getTableColumns('contacts');
      if (!cols.has('consent_given')) {
        this.db.exec("ALTER TABLE contacts ADD COLUMN consent_given INTEGER NOT NULL DEFAULT 0");
      }
      if (!cols.has('consent_at')) {
        this.db.exec("ALTER TABLE contacts ADD COLUMN consent_at TEXT");
      }
      if (!cols.has('is_placeholder')) {
        this.db.exec("ALTER TABLE contacts ADD COLUMN is_placeholder INTEGER NOT NULL DEFAULT 0");
      }
      if (!cols.has('severity_preferences')) {
        this.db.exec("ALTER TABLE contacts ADD COLUMN severity_preferences TEXT NOT NULL DEFAULT '[\"critical\"]'");
      }
      if (!cols.has('created_by_user_id')) {
        this.db.exec("ALTER TABLE contacts ADD COLUMN created_by_user_id TEXT");
      }
    }

    // 3. Migrate shipments table to support medicine_id, RBAC ownership, new statuses, and retailer ack
    if (this.tableExists('shipments')) {
      const cols = this.getTableColumns('shipments');
      const tbl = this.db
        .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'shipments'")
        .get() as { sql?: string } | undefined;

      if (!cols.has('medicine_id') || (tbl?.sql && !tbl.sql.includes("'preparing'"))) {
        this.db.exec(`
          PRAGMA foreign_keys = OFF;
          BEGIN TRANSACTION;
          CREATE TABLE shipments_new (
            id TEXT PRIMARY KEY,
            code TEXT NOT NULL UNIQUE,
            medicine_id TEXT,
            product_name TEXT NOT NULL,
            batch_number TEXT NOT NULL,
            quantity REAL NOT NULL DEFAULT 0,
            unit TEXT NOT NULL DEFAULT 'units',
            manufacturer_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
            retailer_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
            manufacturer_user_id TEXT,
            retailer_user_id TEXT,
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
          INSERT INTO shipments_new (
            id, code, medicine_id, product_name, batch_number, quantity, unit,
            manufacturer_id, retailer_id, manufacturer_user_id, retailer_user_id,
            source, destination, dest_lat, dest_lng, geofence_center_lat, geofence_center_lng,
            geofence_radius_m, authorized_route, special_instructions, container_security_status,
            is_active, dispatch_time, expected_delivery_time, min_temp, max_temp, status,
            device_id, authorized_opening, authorized_opening_until, hall_closed_value,
            created_at, updated_at
          )
          SELECT
            id, code, NULL, product_name, batch_number, 100, 'vials',
            manufacturer_id, retailer_id, NULL, NULL,
            source, destination, dest_lat, dest_lng, geofence_center_lat, geofence_center_lng,
            geofence_radius_m, '', '', 'Sealed',
            CASE WHEN code = 'PT-001' THEN 1 ELSE 0 END,
            dispatch_time, expected_delivery_time, min_temp, max_temp, status,
            device_id, authorized_opening, authorized_opening_until, hall_closed_value,
            created_at, updated_at
          FROM shipments;
          DROP TABLE shipments;
          ALTER TABLE shipments_new RENAME TO shipments;
          COMMIT;
          PRAGMA foreign_keys = ON;
        `);
      }
    }

    // 4. Migrate notification_logs table for rich audit trail & new delivery statuses
    if (this.tableExists('notification_logs')) {
      const cols = this.getTableColumns('notification_logs');
      const tbl = this.db
        .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'notification_logs'")
        .get() as { sql?: string } | undefined;

      if (!cols.has('medicine_name') || (tbl?.sql && !tbl.sql.includes("'skipped_simulation'"))) {
        this.db.exec(`
          PRAGMA foreign_keys = OFF;
          BEGIN TRANSACTION;
          CREATE TABLE notification_logs_new (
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
          INSERT INTO notification_logs_new (
            id, alert_id, shipment_id, medicine_name, batch_number, anomaly_type, severity,
            source_mode, contact_id, recipient_name, recipient_role, channel, destination,
            message_body, status, attempts, retry_count, provider_message_id, error_message, created_at
          )
          SELECT
            nl.id, nl.alert_id, nl.shipment_id,
            COALESCE((SELECT s.product_name FROM shipments s WHERE s.id = nl.shipment_id), ''),
            COALESCE((SELECT s.batch_number FROM shipments s WHERE s.id = nl.shipment_id), ''),
            COALESCE((SELECT a.anomaly_type FROM alerts a WHERE a.id = nl.alert_id), ''),
            COALESCE((SELECT a.severity FROM alerts a WHERE a.id = nl.alert_id), ''),
            ${cols.has('source_mode') ? 'nl.source_mode' : "COALESCE((SELECT a.source_mode FROM alerts a WHERE a.id = nl.alert_id), 'hardware')"},
            nl.contact_id, nl.recipient_name, nl.recipient_role, nl.channel, nl.destination,
            nl.message_body,
            CASE
              WHEN nl.status = 'sent' THEN 'delivered'
              WHEN nl.status = 'skipped_demo' THEN 'skipped_simulation'
              WHEN nl.status = 'skipped_debug' THEN 'skipped_settings'
              WHEN nl.status = 'retrying' THEN 'pending'
              ELSE nl.status
            END,
            nl.attempts,
            CASE WHEN nl.attempts > 1 THEN nl.attempts - 1 ELSE 0 END,
            nl.provider_message_id, nl.error_message, nl.created_at
          FROM notification_logs nl;
          DROP TABLE notification_logs;
          ALTER TABLE notification_logs_new RENAME TO notification_logs;
          CREATE INDEX IF NOT EXISTS idx_notifications_created ON notification_logs(created_at DESC);
          COMMIT;
          PRAGMA foreign_keys = ON;
        `);
      }
    }
  }

  private seedDefaults(): void {
    const now = new Date().toISOString();

    // Seed or synchronize primary administrator from .env credentials
    this.syncAdminFromEnv(now);

    // Seed default manufacturer and retailer portal users if not already created
    const insertUser = this.db.prepare(
      'INSERT OR IGNORE INTO users (id, email, name, role, company_name, linked_contact_id, active, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)'
    );
    insertUser.run(
      'user-mfg-1',
      env.manufacturerDemoEmail.toLowerCase(),
      'Dr. Ananya Rao (Manufacturer)',
      'manufacturer',
      'Biocon Biologics India Ltd.',
      'contact-mfg-1',
      hashPassword(env.manufacturerDemoPassword),
      now
    );
    insertUser.run(
      'user-ret-1',
      env.retailerDemoEmail.toLowerCase(),
      'Vikram Nair (Retailer)',
      'retailer',
      'Apollo Health & MedSupply',
      'contact-ret-1',
      hashPassword(env.retailerDemoPassword),
      now
    );

    // Seed default settings
    const insertSetting = this.db.prepare(
      'INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)'
    );
    for (const [key, val] of Object.entries(DEFAULT_SETTINGS)) {
      insertSetting.run(key, JSON.stringify(val), now);
    }

    // Seed sample placeholder manufacturer & retailer contacts if none exist
    // Marked is_placeholder=1 so placeholder contacts never receive real external SMS/email.
    const contactCount = this.db.prepare('SELECT COUNT(*) AS cnt FROM contacts').get() as { cnt: number };
    if (contactCount.cnt === 0) {
      const insertContact = this.db.prepare(`
        INSERT INTO contacts (
          id, role, name, company_name, contact_person, country_code, phone_number,
          full_phone, email, notify_sms, notify_email, enabled, consent_given, consent_at,
          is_placeholder, alert_categories, severity_preferences, created_by_user_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const allCategories = JSON.stringify([
        'temperature',
        'tamper',
        'impact',
        'movement',
        'geofence',
        'connectivity',
        'theft',
      ]);
      const defaultSev = JSON.stringify(['critical']);

      insertContact.run(
        'contact-mfg-1',
        'manufacturer',
        'Biocon Cold-Chain Hub (Example)',
        'Biocon Biologics India Ltd.',
        'Dr. Ananya Rao',
        '+91',
        '9800011223',
        '+919800011223',
        'qa.coldchain@example.com',
        1,
        1,
        1,
        1,
        now,
        1,
        allCategories,
        defaultSev,
        'user-mfg-1',
        now,
        now
      );

      insertContact.run(
        'contact-ret-1',
        'retailer',
        'Apollo Specialty Pharmacy (Example)',
        'Apollo Health & MedSupply',
        'Vikram Nair',
        '+91',
        '9800044556',
        '+919800044556',
        'receiving.blr@example.com',
        1,
        0,
        1,
        1,
        now,
        1,
        allCategories,
        defaultSev,
        'user-ret-1',
        now,
        now
      );
    } else {
      // Mark legacy seeded example.com contacts as placeholders if unmodified
      this.db
        .prepare("UPDATE contacts SET is_placeholder = 1 WHERE email LIKE '%@example.com' AND phone_number IN ('9800011223', '9800044556')")
        .run();
    }

    // Seed clearly labelled example medicine (Insulin Glargine) for PT-001 if not present
    const existingExampleMed = this.db
      .prepare('SELECT id FROM medicines WHERE id = ?')
      .get('med-example-insulin') as { id?: string } | undefined;

    if (!existingExampleMed) {
      this.db
        .prepare(`
          INSERT INTO medicines (
            id, medicine_code, name, generic_name, brand_name, manufacturer_user_id,
            manufacturer_name, category, dosage_form, strength, batch_number,
            manufacturing_date, expiry_date, quantity, unit, description, packaging_info,
            is_example, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        `)
        .run(
          'med-example-insulin',
          'MED-EX-001',
          'Insulin Glargine 100 IU/mL (Example Product)',
          'Insulin Glargine (rDNA origin)',
          'Basalog Cold-Chain (Example)',
          'user-mfg-1',
          'Biocon Biologics India Ltd.',
          'Biologics / Refrigerated Peptide',
          'Solution for Injection',
          '100 IU/mL',
          'BATCH-INS-2026-09A',
          '2026-09-01',
          '2028-08-31',
          240,
          'pre-filled pens',
          'Example refrigerated pharmaceutical profile. Replace or register your own validated medicine profile for production shipments.',
          'Insulated EPS medical shipper with phase-change gel packs (2–8°C)',
          now,
          now
        );

      this.db
        .prepare(`
          INSERT INTO medicine_storage_requirements (
            medicine_id, min_temp_c, max_temp_c, max_excursion_minutes, max_impact_g,
            max_vibration_rms_g, max_gyro_dps, special_handling, cold_chain_required,
            authorized_opening_req, transport_restrictions, unmonitored_requirements,
            reference_doc_name, validated_by_manufacturer, validated_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 1, ?, ?)
        `)
        .run(
          'med-example-insulin',
          2.0,
          8.0,
          20,
          2.4,
          0.35,
          65,
          'Do not freeze. Keep upright inside insulated cold box.',
          'Authorized opening allowed only at origin packing and destination pharmacy QA handover.',
          'Avoid direct sunlight and temperatures <= 0°C.',
          'Relative humidity (< 75% RH) and UV light exposure — not currently monitored by existing ESP32 hardware.',
          'Example_Insulin_ColdChain_Spec.pdf',
          now,
          now
        );
    }

    // Seed default example shipment PT-001 if none exist
    const shipmentCount = this.db.prepare('SELECT COUNT(*) AS cnt FROM shipments').get() as { cnt: number };
    if (shipmentCount.cnt === 0) {
      const dispatch = new Date(Date.now() - 45 * 60_000).toISOString();
      const eta = new Date(Date.now() + 3 * 3600_000).toISOString();
      this.db
        .prepare(`
          INSERT INTO shipments (
            id, code, medicine_id, product_name, batch_number, quantity, unit,
            manufacturer_id, retailer_id, manufacturer_user_id, retailer_user_id,
            source, destination, dest_lat, dest_lng, geofence_center_lat, geofence_center_lng,
            geofence_radius_m, authorized_route, special_instructions, container_security_status,
            is_active, dispatch_time, expected_delivery_time, min_temp, max_temp,
            status, device_id, authorized_opening, authorized_opening_until, hall_closed_value,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          'ship-pt-001',
          'PT-001',
          'med-example-insulin',
          'Insulin Glargine 100 IU/mL (Example)',
          'BATCH-INS-2026-09A',
          240,
          'pre-filled pens',
          'contact-mfg-1',
          'contact-ret-1',
          'user-mfg-1',
          'user-ret-1',
          'Electronics City Biopharma Park, Bengaluru',
          'Indiranagar Specialty Hospital Hub, Bengaluru',
          12.9784,
          77.6408,
          12.9716,
          77.5946,
          6500,
          'Electronics City → Silk Board → Koramangala → Indiranagar',
          'Example cold-chain shipment. Verify thermal seal upon arrival.',
          'Sealed',
          1,
          dispatch,
          eta,
          2.0,
          8.0,
          'in_transit',
          'PT-001',
          0,
          null,
          0,
          now,
          now
        );
    } else {
      // Link existing PT-001 to example medicine & demo manufacturer/retailer users if unassigned
      this.db
        .prepare(`
          UPDATE shipments
          SET
            medicine_id = COALESCE(medicine_id, 'med-example-insulin'),
            manufacturer_user_id = COALESCE(manufacturer_user_id, 'user-mfg-1'),
            retailer_user_id = COALESCE(retailer_user_id, 'user-ret-1')
          WHERE id = 'ship-pt-001'
        `)
        .run();
      // Ensure at least one active shipment exists
      const activeCnt = this.db
        .prepare("SELECT COUNT(*) AS cnt FROM shipments WHERE is_active = 1 AND status != 'archived'")
        .get() as { cnt: number };
      if (activeCnt.cnt === 0) {
        this.db
          .prepare("UPDATE shipments SET is_active = 1 WHERE id = (SELECT id FROM shipments WHERE status != 'archived' ORDER BY updated_at DESC LIMIT 1)")
          .run();
      }
    }

    // Backfill shipment_contacts join table from shipments.manufacturer_id & retailer_id
    this.db.exec(`
      INSERT OR IGNORE INTO shipment_contacts (shipment_id, contact_id, role, created_at)
      SELECT s.id, s.manufacturer_id, 'manufacturer', s.created_at
      FROM shipments s
      INNER JOIN contacts c ON c.id = s.manufacturer_id
      WHERE s.manufacturer_id IS NOT NULL;

      INSERT OR IGNORE INTO shipment_contacts (shipment_id, contact_id, role, created_at)
      SELECT s.id, s.retailer_id, 'retailer', s.created_at
      FROM shipments s
      INNER JOIN contacts c ON c.id = s.retailer_id
      WHERE s.retailer_id IS NOT NULL;
    `);
  }

  public syncAdminFromEnv(
    now = new Date().toISOString(),
    adminEmail = env.adminEmail,
    adminPassword = env.adminPassword,
    adminName = env.adminName
  ): void {
    const targetEmail = adminEmail.trim().toLowerCase();
    const existing = this.db
      .prepare('SELECT id, email, name, password_hash FROM users WHERE id = ?')
      .get('user-admin-1') as
      | { id: string; email: string; name: string; password_hash: string }
      | undefined;

    if (!existing) {
      this.db
        .prepare(
          "INSERT INTO users (id, email, name, role, company_name, active, password_hash, created_at) VALUES (?, ?, ?, 'admin', 'Pharma Treck Operations', 1, ?, ?)"
        )
        .run('user-admin-1', targetEmail, adminName, hashPassword(adminPassword), now);
      return;
    }

    const passwordChanged = !verifyPassword(adminPassword, existing.password_hash);
    const emailChanged = existing.email !== targetEmail;
    const nameChanged = existing.name !== adminName;

    if (passwordChanged || emailChanged || nameChanged) {
      const nextHash = passwordChanged ? hashPassword(adminPassword) : existing.password_hash;
      this.db
        .prepare("UPDATE users SET email = ?, name = ?, role = 'admin', password_hash = ? WHERE id = ?")
        .run(targetEmail, adminName, nextHash, 'user-admin-1');
    }
  }

  public recordAudit(input: {
    actorUserId?: string | null;
    actorEmail: string;
    actorRole: string;
    action: string;
    entityType: string;
    entityId: string;
    details?: Record<string, unknown>;
  }): void {
    this.db
      .prepare(
        'INSERT INTO audit_logs (id, actor_user_id, actor_email, actor_role, action, entity_type, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        crypto.randomUUID(),
        input.actorUserId ?? null,
        input.actorEmail,
        input.actorRole,
        input.action,
        input.entityType,
        input.entityId,
        JSON.stringify(input.details || {}),
        new Date().toISOString()
      );
  }

  public getSettings(): SystemSettings {
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as Array<{
      key: string;
      value: string;
    }>;
    const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    for (const row of rows) {
      try {
        merged[row.key] = JSON.parse(row.value);
      } catch {
        // Ignore malformed setting JSON
      }
    }
    return merged as unknown as SystemSettings;
  }

  public updateSettings(partial: Partial<SystemSettings>): SystemSettings {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(
      'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    );
    for (const [k, v] of Object.entries(partial)) {
      if (v !== undefined) {
        stmt.run(k, JSON.stringify(v), now);
      }
    }
    return this.getSettings();
  }

  public close(): void {
    this.db.close();
  }
}
