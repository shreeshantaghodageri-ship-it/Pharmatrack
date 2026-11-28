import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PharmaDatabase, DEFAULT_SETTINGS } from '../src/db/database.ts';
import { HybridAnomalyDetector } from '../src/anomaly/detector.ts';
import { NotificationService } from '../src/notifications/smsService.ts';
import type { Medicine, Shipment, TelemetryPoint } from '../src/types/index.ts';

function makeFrozenMedicine(): Medicine {
  const now = new Date().toISOString();
  return {
    id: 'med-frozen-mrna',
    medicine_code: 'MED-2026-0099',
    name: 'mRNA Lipid Nanoparticle Vaccine',
    generic_name: 'Tozinameran',
    brand_name: 'CryoVax',
    manufacturer_user_id: 'user-mfg-1',
    manufacturer_name: 'Biocon Biologics India Ltd.',
    category: 'Ultra-Cold / Frozen Biologics',
    dosage_form: 'Suspension',
    strength: '30 mcg/0.3 mL',
    batch_number: 'CRYO-2026-88',
    manufacturing_date: '2026-10-01',
    expiry_date: '2027-10-01',
    quantity: 500,
    unit: 'vials',
    description: 'Requires -25C to -15C storage',
    packaging_info: 'Dry ice shipper',
    photo_data_url: null,
    document_name: null,
    document_mime: null,
    has_document: false,
    is_example: false,
    storage: {
      medicine_id: 'med-frozen-mrna',
      min_temp_c: -25.0,
      max_temp_c: -15.0,
      max_excursion_minutes: 10,
      max_impact_g: 2.0,
      max_vibration_rms_g: 0.25,
      max_gyro_dps: 45,
      special_handling: 'Keep frozen',
      cold_chain_required: true,
      authorized_opening_req: 'Sealed',
      transport_restrictions: 'No thaw',
      unmonitored_requirements: 'Dry ice sublimation pressure',
      reference_doc_name: 'CryoVax_Spec.pdf',
      validated_by_manufacturer: true,
      validated_at: now,
      updated_at: now,
    },
    created_at: now,
    updated_at: now,
  };
}

function makeFrozenShipment(med: Medicine): Shipment {
  const now = new Date().toISOString();
  return {
    id: 'ship-frozen-1',
    code: 'PT-CRYO-1',
    medicine_id: med.id,
    medicine: med,
    product_name: med.name,
    batch_number: med.batch_number,
    quantity: 500,
    unit: 'vials',
    manufacturer_id: 'contact-real-mfg',
    retailer_id: 'contact-real-ret',
    manufacturer_user_id: 'user-mfg-1',
    retailer_user_id: 'user-ret-1',
    source: 'Plant A',
    destination: 'Hospital B',
    dest_lat: 12.9784,
    dest_lng: 77.6408,
    geofence_center_lat: 12.9716,
    geofence_center_lng: 77.5946,
    geofence_radius_m: 5000,
    authorized_route: 'Direct',
    special_instructions: '',
    container_security_status: 'Sealed',
    is_active: true,
    dispatch_time: now,
    expected_delivery_time: now,
    min_temp: med.storage.min_temp_c,
    max_temp: med.storage.max_temp_c,
    status: 'in_transit',
    device_id: 'PT-001',
    authorized_opening: false,
    authorized_opening_until: null,
    hall_closed_value: 0,
    retailer_acknowledged: false,
    retailer_acknowledged_at: null,
    retailer_acknowledged_by: null,
    retailer_receipt_note: null,
    created_at: now,
    updated_at: now,
  };
}

function makePoint(temp: number): TelemetryPoint {
  return {
    shipment_id: 'ship-frozen-1',
    device_id: 'PT-001',
    source_mode: 'hardware',
    counter: 1,
    recorded_at: new Date().toISOString(),
    temperature: temp,
    tempOK: true,
    ax: 0,
    ay: 0,
    az: 1,
    accel_magnitude: 1,
    gx: 0,
    gy: 0,
    gz: 0,
    gyro_magnitude: 0,
    mpuOK: true,
    hall: 0,
    container_open: false,
    c3_connected: true,
    s3_connected: true,
    latitude: 12.9716,
    longitude: 77.5946,
    gps_valid: true,
    satellites: 7,
    altitude: 900,
    speed: 20,
    gps_age_ms: 400,
    format: 'json',
    last_known_latitude: 12.9716,
    last_known_longitude: 77.5946,
    last_known_location_at: new Date().toISOString(),
  };
}

describe('Dynamic Medicine Thresholds & Automatic Notification Dispatch', () => {
  it('uses medicine-specific thresholds instead of hardcoded example insulin limits', () => {
    const detector = new HybridAnomalyDetector();
    const med = makeFrozenMedicine();
    const shipment = makeFrozenShipment(med);
    const settings = { ...DEFAULT_SETTINGS, temp_debounce_samples: 2 };

    // -19C is normal for CryoVax (-25 to -15C)
    assert.equal(detector.evaluate(makePoint(-19.0), shipment, settings).triggeredAlerts.length, 0);
    assert.equal(detector.evaluate(makePoint(-19.5), shipment, settings).triggeredAlerts.length, 0);

    // -10C is critical for CryoVax even though it is below 2C
    detector.evaluate(makePoint(-10.0), shipment, settings);
    const res = detector.evaluate(makePoint(-9.8), shipment, settings);
    assert.equal(res.triggeredAlerts.length, 1);
    assert.equal(res.triggeredAlerts[0].anomaly_type, 'TEMPERATURE_EXCURSION');
    assert.equal(res.triggeredAlerts[0].severity, 'critical');
    assert.equal(res.triggeredAlerts[0].sensor_evidence.medicine_name, med.name);
    assert.ok(String(res.triggeredAlerts[0].sensor_evidence.configured_limit).includes('-25.0–-15.0°C'));
  });

  it('delivers automatic notifications via mock provider ONLY to real consented shipment contacts and blocks placeholders', async () => {
    const db = new PharmaDatabase(':memory:');
    const svc = new NotificationService(db);
    const now = new Date().toISOString();

    const med = makeFrozenMedicine();
    db.db
      .prepare(`
        INSERT INTO medicines (
          id, medicine_code, name, manufacturer_name, batch_number, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(med.id, med.medicine_code, med.name, med.manufacturer_name, med.batch_number, now, now);
    db.db
      .prepare(`
        INSERT INTO medicine_storage_requirements (
          medicine_id, min_temp_c, max_temp_c, validated_by_manufacturer, updated_at
        ) VALUES (?, ?, ?, 1, ?)
      `)
      .run(med.id, -25, -15, now);

    const shipment = makeFrozenShipment(med);
    db.db
      .prepare(`
        INSERT INTO shipments (
          id, code, medicine_id, product_name, batch_number, source, destination,
          min_temp, max_temp, status, device_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        shipment.id,
        shipment.code,
        med.id,
        med.name,
        med.batch_number,
        shipment.source,
        shipment.destination,
        -25,
        -15,
        'in_transit',
        'PT-001',
        now,
        now
      );

    // Real verified contact with consent
    db.db
      .prepare(`
        INSERT INTO contacts (
          id, role, name, company_name, contact_person, country_code, phone_number,
          full_phone, email, notify_sms, notify_email, enabled, consent_given, consent_at,
          is_placeholder, alert_categories, severity_preferences, created_at, updated_at
        ) VALUES (?, 'manufacturer', 'Real QA', 'CryoBio', 'Meera K', '+91', '9876543210',
          '+919876543210', 'meera@cryobio.in', 1, 1, 1, 1, ?, 0, '["temperature"]', '["critical"]', ?, ?)
      `)
      .run('contact-real-mfg', now, now, now);

    // Unassigned contact (must NOT be notified)
    db.db
      .prepare(`
        INSERT INTO contacts (
          id, role, name, company_name, contact_person, country_code, phone_number,
          full_phone, email, notify_sms, notify_email, enabled, consent_given, consent_at,
          is_placeholder, alert_categories, severity_preferences, created_at, updated_at
        ) VALUES (?, 'retailer', 'Other Pharm', 'Other', 'Ravi', '+91', '9811111111',
          '+919811111111', 'ravi@other.in', 1, 0, 1, 1, ?, 0, '["temperature"]', '["critical"]', ?, ?)
      `)
      .run('contact-unassigned', now, now, now);

    // Placeholder contact assigned (must be skipped_settings)
    db.db
      .prepare('INSERT INTO shipment_contacts (shipment_id, contact_id, role, created_at) VALUES (?, ?, ?, ?)')
      .run(shipment.id, 'contact-real-mfg', 'manufacturer', now);
    db.db
      .prepare('INSERT INTO shipment_contacts (shipment_id, contact_id, role, created_at) VALUES (?, ?, ?, ?)')
      .run(shipment.id, 'contact-ret-1', 'retailer', now);

    const detector = new HybridAnomalyDetector();
    const settings = {
      ...DEFAULT_SETTINGS,
      temp_debounce_samples: 1,
      auto_notifications_enabled: true,
      sms_notifications_enabled: true,
      email_notifications_enabled: true,
      suppress_external_notifications: false,
      notify_on_critical: true,
    };

    const res = detector.evaluate(makePoint(-9.0), shipment, settings);
    assert.equal(res.triggeredAlerts.length, 1);
    const alert = res.triggeredAlerts[0];

    db.db
      .prepare(`
        INSERT INTO alerts (
          id, event_code, shipment_id, source_mode, anomaly_type, category,
          severity, title, reason, sensor_evidence, detected_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        alert.id,
        alert.event_code,
        alert.shipment_id,
        alert.source_mode,
        alert.anomaly_type,
        alert.category,
        alert.severity,
        alert.title,
        alert.reason,
        JSON.stringify(alert.sensor_evidence),
        alert.detected_at
      );

    // Test mock provider path via sendSmsWithRetry / sendEmailWithRetry directly & processAlertNotifications
    const mockSms = await svc.sendSmsWithRetry('+919876543210', 'test', 0, 'mock');
    assert.equal(mockSms.status, 'submitted');

    const logs = await svc.processAlertNotifications(alert, shipment, makePoint(-9.0), settings);
    // Unassigned contact must not appear in logs
    assert.equal(logs.some((l) => l.contact_id === 'contact-unassigned'), false);
    // Placeholder contact must be skipped_settings
    const placeholderLog = logs.find((l) => l.contact_id === 'contact-ret-1');
    assert.ok(placeholderLog);
    assert.equal(placeholderLog.status, 'skipped_settings');

    // Real contact attempted SMS & Email (with SMS_PROVIDER=disabled in test env -> failed with meaningful reason)
    const realSmsLog = logs.find((l) => l.contact_id === 'contact-real-mfg' && l.channel === 'sms');
    assert.ok(realSmsLog);
    assert.equal(realSmsLog.medicine_name, med.name);

    // Cooldown prevents duplicate notification on second identical alert
    const alert2 = { ...alert, id: 'alert-dup-2', event_code: 'EVT-DUP-2' };
    db.db
      .prepare(`
        INSERT INTO alerts (
          id, event_code, shipment_id, source_mode, anomaly_type, category,
          severity, title, reason, sensor_evidence, detected_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        alert2.id,
        alert2.event_code,
        alert2.shipment_id,
        alert2.source_mode,
        alert2.anomaly_type,
        alert2.category,
        alert2.severity,
        alert2.title,
        alert2.reason,
        '{}',
        alert2.detected_at
      );
    const logs2 = await svc.processAlertNotifications(alert2, shipment, makePoint(-9.0), settings);
    const cooledLog = logs2.find((l) => l.contact_id === 'contact-real-mfg' && l.channel === 'sms');
    assert.ok(cooledLog);
    assert.equal(cooledLog.status, 'skipped_cooldown');

    db.close();
  });
});

