import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SerialPacketParser } from '../src/hardware/serialParser.ts';

describe('SerialPacketParser', () => {
  it('parses recommended JSON telemetry accurately', () => {
    const parser = new SerialPacketParser({ hallClosedValue: 0 });
    const line = JSON.stringify({
      device_id: 'PT-001',
      counter: 15,
      temperature: 5.4,
      tempOK: true,
      ax: 0.02,
      ay: 0.01,
      az: 0.98,
      gx: 0.12,
      gy: 0.08,
      gz: 0.03,
      mpuOK: true,
      hall: 0,
      c3_connected: true,
      latitude: 12.9716,
      longitude: 77.5946,
      gps_valid: true,
      satellites: 7,
      altitude: 920.5,
      speed: 0.0,
      gps_age_ms: 500,
    });

    const pkt = parser.parseLine(line);
    assert.ok(pkt);
    assert.equal(pkt.format, 'json');
    assert.equal(pkt.temperature, 5.4);
    assert.equal(pkt.container_open, false);
    assert.equal(pkt.gps_valid, true);
    assert.equal(pkt.latitude, 12.9716);
    assert.ok(pkt.accel_magnitude !== null && pkt.accel_magnitude > 0.97 && pkt.accel_magnitude < 0.99);
  });

  it('rejects 0,0 GPS coordinates and preserves null for unavailable sensors', () => {
    const parser = new SerialPacketParser({ hallClosedValue: 0 });
    const line = JSON.stringify({
      device_id: 'PT-001',
      counter: 16,
      temperature: -127,
      tempOK: false,
      ax: null,
      ay: null,
      az: null,
      gx: null,
      gy: null,
      gz: null,
      mpuOK: false,
      hall: 1,
      c3_connected: true,
      latitude: 0,
      longitude: 0,
      gps_valid: true,
      satellites: 0,
      altitude: 0,
      speed: 0,
    });

    const pkt = parser.parseLine(line);
    assert.ok(pkt);
    assert.equal(pkt.temperature, null);
    assert.equal(pkt.tempOK, false);
    assert.equal(pkt.accel_magnitude, null);
    assert.equal(pkt.gps_valid, false);
    assert.equal(pkt.latitude, null);
    assert.equal(pkt.longitude, null);
    assert.equal(pkt.container_open, true);
  });

  it('parses legacy human-readable serial format and supports inverted Hall mapping', () => {
    const parser = new SerialPacketParser({ hallClosedValue: 1 });
    const pkt = parser.parseLine(
      'Temp: 4.9 C | Hall: 1 | Accel: 0.01, -0.02, 1.00 | Gyro: 0.5, 0.2, -0.1 | GPS: 12.9716, 77.5946 | Sats: 6 | Speed: 22.5'
    );
    assert.ok(pkt);
    assert.equal(pkt.format, 'legacy');
    assert.equal(pkt.temperature, 4.9);
    assert.equal(pkt.hall, 1);
    assert.equal(pkt.container_open, false); // Because hallClosedValue is 1
    assert.equal(pkt.latitude, 12.9716);
    assert.equal(pkt.speed, 22.5);
  });

  it('parses multi-line ESP32-S3 serial blocks and preserves raw payload', () => {
    const parser = new SerialPacketParser({ hallClosedValue: 0 });
    const lines = [
      '=== Packet #42 ===',
      'Temperature: 26.75 C',
      'Hall: Magnet Detected',
      'Accel: X=0.03 Y=-0.01 Z=0.99',
      'Gyro: X=1.20 Y=0.45 Z=-0.30',
      'GPS: 0.000000, 0.000000',
      'Satellites: 0',
      '---',
    ];
    let pkt = null;
    for (const line of lines) {
      const res = parser.parseLine(line);
      if (res) pkt = res;
    }
    assert.ok(pkt);
    assert.equal(pkt.counter, 42);
    assert.equal(pkt.temperature, 26.75);
    assert.equal(pkt.hall, 0);
    assert.equal(pkt.container_open, false);
    assert.equal(pkt.ax, 0.03);
    assert.equal(pkt.gz, -0.3);
    assert.equal(pkt.gps_valid, false);
    assert.equal(pkt.latitude, null);
    assert.ok(pkt.raw_payload && pkt.raw_payload.includes('Temperature: 26.75 C'));
  });

  it('parses exact ESP32-S3 gateway multi-line serial format with Accel/Gyro X/Y/Z lines', () => {
    const parser = new SerialPacketParser({ hallClosedValue: 0 });
    const lines = [
      'C3 Packet: 369',
      'Temperature: 29.38 C',
      'Hall: MAGNET DETECTED',
      'Accel X: 0.00 g',
      'Accel Y: 0.10 g',
      'Accel Z: 1.02 g',
      'Gyro X: -3.04 deg/s',
      'Gyro Y: 7.76 deg/s',
      'Gyro Z: 0.16 deg/s',
      '---------- GPS ----------',
      'Latitude: 12.971255',
      'Longitude: 77.532372',
      'Satellites: 9',
      'Altitude: 804.80 m',
      'Speed: 0.91 km/h',
      'UTC Time: 18:26:49',
      'GPS Characters: 573328',
      '==========================',
    ];
    let pkt = null;
    for (const line of lines) {
      const res = parser.parseLine(line);
      if (res) pkt = res;
    }
    assert.ok(pkt);
    assert.equal(pkt.counter, 369);
    assert.equal(pkt.temperature, 29.38);
    assert.equal(pkt.hall, 0);
    assert.equal(pkt.container_open, false);
    assert.equal(pkt.ax, 0.0);
    assert.equal(pkt.ay, 0.1);
    assert.equal(pkt.az, 1.02);
    assert.equal(pkt.gx, -3.04);
    assert.equal(pkt.gy, 7.76);
    assert.equal(pkt.gz, 0.16);
    assert.equal(pkt.mpuOK, true);
    assert.equal(pkt.gps_valid, true);
    assert.equal(pkt.latitude, 12.971255);
    assert.equal(pkt.longitude, 77.532372);
    assert.equal(pkt.satellites, 9);
    assert.equal(pkt.altitude, 804.8);
    assert.equal(pkt.speed, 0.91);
  });
});

