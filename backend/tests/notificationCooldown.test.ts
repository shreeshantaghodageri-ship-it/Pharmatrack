import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PharmaDatabase } from '../src/db/database.ts';
import { NotificationService, formatEmergencySms } from '../src/notifications/smsService.ts';
import type { AlertRecord, Shipment } from '../src/types/index.ts';

function makeTestShipment(overrides: Partial<Shipment> = {}): Shipment {
  const now = new Date().toISOString();
  return {
    id: 'ship-pt-001',
    code: 'PT-001',
    medicine_id: null,
    medicine: null,
    product_name: 'Insulin Glargine',
    batch_number: 'B1',
    quantity: 100,
    unit: 'vials',
    manufacturer_id: 'contact-mfg-1',
    retailer_id: 'contact-ret-1',
    manufacturer_user_id: null,
    retailer_user_id: null,
    source: 'A',
    destination: 'B',
    dest_lat: null,
    dest_lng: null,
    geofence_center_lat: null,
    geofence_center_lng: null,
    geofence_radius_m: 2000,
    authorized_route: '',
    special_instructions: '',
    container_security_status: 'Sealed',
    is_active: true,
    dispatch_time: null,
    expected_delivery_time: null,
    min_temp: 2,
    max_temp: 8,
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
    ...overrides,
  };
}

describe('NotificationService & Cooldown', () => {
  it('formats emergency SMS with Shipment ID, Medicine, Batch, Temperature, IST time, and Google Maps link', () => {
    const shipment = makeTestShipment();
    const alert: AlertRecord = {
      id: 'a1',
      event_code: 'EVT-101',
      shipment_id: 'ship-pt-001',
      source_mode: 'hardware',
      anomaly_type: 'SUSPECTED_THEFT',
      category: 'theft',
      severity: 'critical',
      title: 'Suspected unauthorized container opening and movement',
      reason: 'Hall open + movement detected.',
      sensor_evidence: {
        measured_value: '12.39°C',
        configured_limit: '2.0–8.0°C',
        container_security_status: 'Open (Unauthorized)',
      },
      anomaly_score: 0.95,
      confidence: 0.96,
      latitude: 12.9716,
      longitude: 77.5946,
      location_is_live: true,
      detected_at: '2026-11-27T05:00:00.000Z',
      resolved_at: null,
      acknowledged: false,
      acknowledged_by: null,
      acknowledged_at: null,
      acknowledgment_note: null,
    };

    const sms = formatEmergencySms(alert, shipment, null);
    assert.ok(sms.includes('PHARMA TRECK — CRITICAL ALERT'));
    assert.ok(sms.includes('PT-001'));
    assert.ok(sms.includes('Insulin Glargine'));
    assert.ok(sms.includes('12.39°C'));
    assert.ok(sms.includes('https://maps.google.com/?q=12.971600,77.594600'));
    assert.ok(sms.includes('IST'));
  });

  it('enforces cooldown periods and suppresses external SMS in simulation and hardware debug modes', async () => {
    const db = new PharmaDatabase(':memory:');
    const svc = new NotificationService(db);

    assert.equal(svc.isDuplicateOrCoolingDown('ship-pt-001', 'TEMPERATURE_EXCURSION', 180, 100000), false);
    svc.markNotified('ship-pt-001', 'TEMPERATURE_EXCURSION', 100000);
    assert.equal(svc.isDuplicateOrCoolingDown('ship-pt-001', 'TEMPERATURE_EXCURSION', 180, 150000), true);
    assert.equal(svc.isDuplicateOrCoolingDown('ship-pt-001', 'TEMPERATURE_EXCURSION', 180, 290000), false);

    const shipment = makeTestShipment();

    const simAlert: AlertRecord = {
      id: 'alert-sim-1',
      event_code: 'EVT-SIM-1',
      shipment_id: 'ship-pt-001',
      source_mode: 'simulation',
      anomaly_type: 'UNAUTHORIZED_OPENING',
      category: 'tamper',
      severity: 'critical',
      title: 'Unauthorized opening',
      reason: 'Simulation test',
      sensor_evidence: {},
      anomaly_score: 0.9,
      confidence: 0.95,
      latitude: 12.9716,
      longitude: 77.5946,
      location_is_live: true,
      detected_at: new Date().toISOString(),
      resolved_at: null,
      acknowledged: false,
      acknowledged_by: null,
      acknowledged_at: null,
      acknowledgment_note: null,
    };

    db.db
      .prepare(`
        INSERT INTO alerts (
          id, event_code, shipment_id, source_mode, anomaly_type, category,
          severity, title, reason, sensor_evidence, detected_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        simAlert.id,
        simAlert.event_code,
        simAlert.shipment_id,
        simAlert.source_mode,
        simAlert.anomaly_type,
        simAlert.category,
        simAlert.severity,
        simAlert.title,
        simAlert.reason,
        '{}',
        simAlert.detected_at
      );

    const logs = await svc.processAlertNotifications(simAlert, shipment, null, 180);
    const smsLogs = logs.filter((l) => l.channel === 'sms');
    assert.ok(smsLogs.length > 0);
    assert.ok(smsLogs.every((l) => l.status === 'skipped_simulation'));

    // Hardware debugging mode must also suppress external SMS
    const hwAlert: AlertRecord = {
      ...simAlert,
      id: 'alert-hw-1',
      event_code: 'EVT-HW-1',
      source_mode: 'hardware',
    };
    db.db
      .prepare(`
        INSERT INTO alerts (
          id, event_code, shipment_id, source_mode, anomaly_type, category,
          severity, title, reason, sensor_evidence, detected_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        hwAlert.id,
        hwAlert.event_code,
        hwAlert.shipment_id,
        hwAlert.source_mode,
        hwAlert.anomaly_type,
        hwAlert.category,
        hwAlert.severity,
        hwAlert.title,
        hwAlert.reason,
        '{}',
        hwAlert.detected_at
      );

    const hwLogs = await svc.processAlertNotifications(hwAlert, shipment, null, 180, undefined, true);
    const hwSmsLogs = hwLogs.filter((l) => l.channel === 'sms');
    assert.ok(hwSmsLogs.length > 0);
    assert.ok(hwSmsLogs.every((l) => l.status === 'skipped_settings'));

    db.close();
  });
});
