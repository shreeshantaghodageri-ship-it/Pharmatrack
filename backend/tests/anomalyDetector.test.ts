import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { HybridAnomalyDetector } from '../src/anomaly/detector.ts';
import { DEFAULT_SETTINGS } from '../src/db/database.ts';
import type { Shipment, TelemetryPoint } from '../src/types/index.ts';

function makeShipment(overrides: Partial<Shipment> = {}): Shipment {
  const now = new Date().toISOString();
  return {
    id: 'ship-test-1',
    code: 'PT-TEST',
    product_name: 'Insulin',
    batch_number: 'B1',
    manufacturer_id: null,
    retailer_id: null,
    source: 'Hub A',
    destination: 'Hospital B',
    dest_lat: 12.9784,
    dest_lng: 77.6408,
    geofence_center_lat: 12.9716,
    geofence_center_lng: 77.5946,
    geofence_radius_m: 2000,
    dispatch_time: now,
    expected_delivery_time: now,
    min_temp: 2.0,
    max_temp: 8.0,
    status: 'in_transit',
    device_id: 'PT-001',
    authorized_opening: false,
    authorized_opening_until: null,
    hall_closed_value: 0,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

function makePoint(overrides: Partial<TelemetryPoint> = {}): TelemetryPoint {
  return {
    shipment_id: 'ship-test-1',
    device_id: 'PT-001',
    source_mode: 'hardware',
    counter: 1,
    recorded_at: new Date().toISOString(),
    temperature: 5.0,
    tempOK: true,
    ax: 0,
    ay: 0,
    az: 1.0,
    accel_magnitude: 1.0,
    gx: 0.2,
    gy: 0.1,
    gz: 0.1,
    gyro_magnitude: 0.24,
    mpuOK: true,
    hall: 0,
    container_open: false,
    c3_connected: true,
    s3_connected: true,
    latitude: 12.9716,
    longitude: 77.5946,
    gps_valid: true,
    satellites: 8,
    altitude: 920,
    speed: 25,
    gps_age_ms: 300,
    format: 'json',
    last_known_latitude: 12.9716,
    last_known_longitude: 77.5946,
    last_known_location_at: new Date().toISOString(),
    ...overrides,
  };
}

describe('HybridAnomalyDetector', () => {
  it('applies debounce to temperature excursions and recovers with hysteresis', () => {
    const detector = new HybridAnomalyDetector();
    const shipment = makeShipment();
    const settings = { ...DEFAULT_SETTINGS, temp_debounce_samples: 3, temp_hysteresis_c: 0.3 };

    // Samples 1 & 2 should not trigger yet
    assert.equal(detector.evaluate(makePoint({ temperature: 9.8 }), shipment, settings).triggeredAlerts.length, 0);
    assert.equal(detector.evaluate(makePoint({ temperature: 9.9 }), shipment, settings).triggeredAlerts.length, 0);

    // Sample 3 confirms excursion
    const res3 = detector.evaluate(makePoint({ temperature: 10.0 }), shipment, settings);
    assert.equal(res3.triggeredAlerts.length, 1);
    assert.equal(res3.triggeredAlerts[0].anomaly_type, 'TEMPERATURE_EXCURSION');
    assert.equal(res3.triggeredAlerts[0].severity, 'critical');

    // Temperature at 7.85C is inside hysteresis band (8.0 - 0.3 = 7.7C) so should NOT resolve yet
    const resHyst = detector.evaluate(makePoint({ temperature: 7.85 }), shipment, settings);
    assert.equal(resHyst.resolvedAlertIds.length, 0);

    // Temperature at 7.5C clears hysteresis
    const resClear = detector.evaluate(makePoint({ temperature: 7.5 }), shipment, settings);
    assert.equal(resClear.resolvedAlertIds.length, 1);
  });

  it('never classifies movement alone as suspected theft, but detects multi-indicator theft', () => {
    const detector = new HybridAnomalyDetector();
    const stationaryShipment = makeShipment({ status: 'stationary', authorized_opening: false });
    const settings = { ...DEFAULT_SETTINGS, opening_debounce_samples: 1 };

    // Movement alone while stationary -> UNEXPECTED_MOVEMENT, NOT SUSPECTED_THEFT
    for (let i = 0; i < 4; i++) {
      const res = detector.evaluate(makePoint({ speed: 18, container_open: false }), stationaryShipment, settings);
      for (const a of res.triggeredAlerts) {
        assert.notEqual(a.anomaly_type, 'SUSPECTED_THEFT');
      }
    }

    // Now container opens unauthorized + geofence breach -> triggers SUSPECTED_THEFT
    const theftRes = detector.evaluate(
      makePoint({
        hall: 1,
        container_open: true,
        speed: 45,
        latitude: 13.05,
        longitude: 77.72,
      }),
      stationaryShipment,
      settings
    );
    const types = theftRes.triggeredAlerts.map((a) => a.anomaly_type);
    assert.ok(types.includes('UNAUTHORIZED_OPENING'));
    assert.ok(types.includes('SUSPECTED_THEFT'));
  });

  it('suppresses unauthorized opening alert when authorized opening mode is active', () => {
    const detector = new HybridAnomalyDetector();
    const shipment = makeShipment({ authorized_opening: true });
    const settings = { ...DEFAULT_SETTINGS, opening_debounce_samples: 1 };

    const res = detector.evaluate(makePoint({ hall: 1, container_open: true }), shipment, settings);
    assert.equal(res.triggeredAlerts.length, 0);
  });
});

