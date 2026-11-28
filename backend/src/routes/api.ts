import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.ts';
import type { PharmaDatabase } from '../db/database.ts';
import type { SerialManager } from '../hardware/serialManager.ts';
import type { TelemetryPipeline } from '../services/telemetryPipeline.ts';
import type { SimulationEngine, SimulationScenario } from '../simulation/simulator.ts';
import { getProviderStatus } from '../notifications/smsService.ts';
import {
  getAccessibleShipmentIds,
  requireAuth,
  requireRole,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import type { DataMode, SystemSettings } from '../types/index.ts';

const settingsSchema = z.object({
  hall_closed_value: z.union([z.literal(0), z.literal(1)]).optional(),
  temp_hysteresis_c: z.number().min(0.05).max(5).optional(),
  temp_debounce_samples: z.number().int().min(1).max(30).optional(),
  impact_threshold_g: z.number().min(1.2).max(16).optional(),
  vibration_rms_threshold_g: z.number().min(0.05).max(5).optional(),
  gyro_threshold_dps: z.number().min(5).max(1000).optional(),
  stationary_speed_threshold_kmh: z.number().min(0.5).max(30).optional(),
  c3_timeout_ms: z.number().int().min(1000).max(60000).optional(),
  gps_loss_debounce_samples: z.number().int().min(1).max(30).optional(),
  opening_debounce_samples: z.number().int().min(1).max(10).optional(),
  notification_cooldown_sec: z.number().int().min(10).max(86400).optional(),
  serial_auto_reconnect: z.boolean().optional(),
  use_isolation_forest: z.boolean().optional(),
  default_geofence_radius_m: z.number().min(100).max(500000).optional(),
  auto_notifications_enabled: z.boolean().optional(),
  sms_notifications_enabled: z.boolean().optional(),
  email_notifications_enabled: z.boolean().optional(),
  suppress_external_notifications: z.boolean().optional(),
  notify_on_warning: z.boolean().optional(),
  notify_on_critical: z.boolean().optional(),
});

export interface ApiDeps {
  db: PharmaDatabase;
  serial: SerialManager;
  pipeline: TelemetryPipeline;
  simulator: SimulationEngine;
  getActiveMode: () => DataMode;
  setActiveMode: (mode: DataMode) => void;
}

export function createApiRouter(deps: ApiDeps): Router {
  const router = Router();
  const { db, serial, pipeline, simulator } = deps;

  router.use(requireAuth);

  function ensureShipmentAccess(req: AuthenticatedRequest, shipmentId: string): boolean {
    const accessible = getAccessibleShipmentIds(db.db, req.user!);
    if (!accessible) return true;
    return accessible.has(shipmentId);
  }

  // ---------------- Telemetry ----------------
  router.get('/telemetry/latest', (req: AuthenticatedRequest, res) => {
    const shipmentId = typeof req.query.shipmentId === 'string' ? req.query.shipmentId : 'ship-pt-001';
    if (!ensureShipmentAccess(req, shipmentId)) {
      res.status(403).json({ error: 'Access denied for this shipment telemetry.' });
      return;
    }
    const mode = (req.query.mode === 'simulation' || req.query.mode === 'hardware'
      ? req.query.mode
      : deps.getActiveMode()) as DataMode;
    const latest = pipeline.getLatest(shipmentId, mode);
    const lastKnown = pipeline.getLastKnownLocation(shipmentId, mode);
    res.json({ telemetry: latest, lastKnown, mode });
  });

  router.get('/telemetry/history', (req: AuthenticatedRequest, res) => {
    const shipmentId = typeof req.query.shipmentId === 'string' ? req.query.shipmentId : 'ship-pt-001';
    if (!ensureShipmentAccess(req, shipmentId)) {
      res.status(403).json({ error: 'Access denied for this shipment telemetry history.' });
      return;
    }
    const mode = (req.query.mode === 'simulation' || req.query.mode === 'hardware'
      ? req.query.mode
      : deps.getActiveMode()) as DataMode;
    const minutes = Math.min(240, Math.max(1, Number(req.query.minutes || 60)));
    const cutoff = new Date(Date.now() - minutes * 60_000).toISOString();

    const rows = db.db
      .prepare(`
        SELECT id, shipment_id, device_id, source_mode, counter, recorded_at,
               temperature, temp_ok, ax, ay, az, accel_magnitude,
               gx, gy, gz, gyro_magnitude, mpu_ok, hall, container_open,
               c3_connected, latitude, longitude, gps_valid, satellites,
               altitude, speed, gps_age_ms
        FROM sensor_readings
        WHERE shipment_id = ? AND source_mode = ? AND recorded_at >= ?
        ORDER BY recorded_at ASC
        LIMIT 3600
      `)
      .all(shipmentId, mode, cutoff) as Array<Record<string, unknown>>;

    const points = rows.map((r) => ({
      id: Number(r.id),
      shipment_id: String(r.shipment_id),
      device_id: String(r.device_id),
      source_mode: String(r.source_mode),
      counter: r.counter !== null ? Number(r.counter) : null,
      recorded_at: String(r.recorded_at),
      temperature: r.temperature !== null ? Number(r.temperature) : null,
      tempOK: Boolean(r.temp_ok),
      ax: r.ax !== null ? Number(r.ax) : null,
      ay: r.ay !== null ? Number(r.ay) : null,
      az: r.az !== null ? Number(r.az) : null,
      accel_magnitude: r.accel_magnitude !== null ? Number(r.accel_magnitude) : null,
      gx: r.gx !== null ? Number(r.gx) : null,
      gy: r.gy !== null ? Number(r.gy) : null,
      gz: r.gz !== null ? Number(r.gz) : null,
      gyro_magnitude: r.gyro_magnitude !== null ? Number(r.gyro_magnitude) : null,
      mpuOK: Boolean(r.mpu_ok),
      hall: r.hall !== null ? Number(r.hall) : null,
      container_open: r.container_open === null ? null : Boolean(r.container_open),
      c3_connected: Boolean(r.c3_connected),
      latitude: r.latitude !== null ? Number(r.latitude) : null,
      longitude: r.longitude !== null ? Number(r.longitude) : null,
      gps_valid: Boolean(r.gps_valid),
      satellites: r.satellites !== null ? Number(r.satellites) : null,
      altitude: r.altitude !== null ? Number(r.altitude) : null,
      speed: r.speed !== null ? Number(r.speed) : null,
      gps_age_ms: r.gps_age_ms !== null ? Number(r.gps_age_ms) : null,
    }));

    res.json({ points, minutes, mode });
  });

  router.get('/telemetry/export', (req: AuthenticatedRequest, res) => {
    const shipmentId = typeof req.query.shipmentId === 'string' ? req.query.shipmentId : 'ship-pt-001';
    if (!ensureShipmentAccess(req, shipmentId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const mode = (req.query.mode === 'simulation' ? 'simulation' : deps.getActiveMode()) as DataMode;
    const minutes = Math.min(1440, Math.max(1, Number(req.query.minutes || 60)));
    const cutoff = new Date(Date.now() - minutes * 60_000).toISOString();

    const rows = db.db
      .prepare(`
        SELECT recorded_at, device_id, temperature, ax, ay, az, accel_magnitude,
               gx, gy, gz, gyro_magnitude, hall, container_open, c3_connected,
               latitude, longitude, gps_valid, satellites, altitude, speed
        FROM sensor_readings
        WHERE shipment_id = ? AND source_mode = ? AND recorded_at >= ?
        ORDER BY recorded_at ASC
      `)
      .all(shipmentId, mode, cutoff) as Array<Record<string, unknown>>;

    const header = [
      'Timestamp (UTC)',
      'Device',
      'Temperature (C)',
      'AX (g)',
      'AY (g)',
      'AZ (g)',
      'Accel Magnitude (g)',
      'GX (dps)',
      'GY (dps)',
      'GZ (dps)',
      'Gyro Magnitude (dps)',
      'Hall',
      'Container Open',
      'C3 Connected',
      'Latitude',
      'Longitude',
      'GPS Valid',
      'Satellites',
      'Altitude (m)',
      'Speed (km/h)',
    ].join(',');

    const lines = rows.map((r) =>
      [
        r.recorded_at,
        r.device_id,
        r.temperature ?? '',
        r.ax ?? '',
        r.ay ?? '',
        r.az ?? '',
        r.accel_magnitude ?? '',
        r.gx ?? '',
        r.gy ?? '',
        r.gz ?? '',
        r.gyro_magnitude ?? '',
        r.hall ?? '',
        r.container_open ?? '',
        r.c3_connected,
        r.latitude ?? '',
        r.longitude ?? '',
        r.gps_valid,
        r.satellites ?? '',
        r.altitude ?? '',
        r.speed ?? '',
      ].join(',')
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="pharma-treck-telemetry-${mode}.csv"`);
    res.send([header, ...lines].join('\n'));
  });

  // ---------------- Serial Port Management ----------------
  router.get('/serial/ports', async (_req, res) => {
    const ports = await serial.listPorts();
    res.json({ ports, status: serial.getStatus() });
  });

  router.get('/serial/status', (_req, res) => {
    res.json({
      status: serial.getStatus(),
      logs: serial.getRawLogs(120),
    });
  });

  router.post('/serial/connect', requireRole('admin'), async (req, res) => {
    const port = typeof req.body?.port === 'string' ? req.body.port.trim() : '';
    const baudRate = Number(req.body?.baudRate || 115200);
    if (!port) {
      res.status(400).json({ error: 'COM port path is required (e.g. COM3).' });
      return;
    }
    try {
      if (simulator.getState().active) {
        simulator.stop();
      }
      deps.setActiveMode('hardware');
      const status = await serial.connect(port, baudRate);
      res.json({ status, mode: 'hardware' });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to connect serial port',
        status: serial.getStatus(),
      });
    }
  });

  router.post('/serial/disconnect', requireRole('admin'), async (_req, res) => {
    const status = await serial.disconnect();
    res.json({ status });
  });

  router.post('/serial/clear-logs', requireRole('admin'), (_req, res) => {
    serial.clearRawLogs();
    res.json({ cleared: true });
  });

  // ---------------- Settings & Provider Status ----------------
  router.get('/settings', (_req, res) => {
    const provider = getProviderStatus();
    res.json({
      settings: db.getSettings(),
      smsProviderConfigured: provider.smsConfigured,
      smsProvider: provider.smsProvider,
      emailProvider: provider.emailProvider,
      emailProviderConfigured: provider.emailConfigured,
    });
  });

  router.put('/settings', requireRole('admin'), (req: AuthenticatedRequest, res) => {
    const parsed = settingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid settings' });
      return;
    }
    const updated: SystemSettings = db.updateSettings(parsed.data);
    serial.setHallClosedValue(updated.hall_closed_value);
    serial.setAutoReconnect(updated.serial_auto_reconnect);
    db.recordAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'UPDATE_SETTINGS',
      entityType: 'settings',
      entityId: 'global',
      details: parsed.data,
    });
    res.json({ settings: updated });
  });

  // ---------------- Audit Logs ----------------
  router.get('/audit-logs', requireRole('admin'), (_req, res) => {
    const rows = db.db
      .prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 200')
      .all() as Array<Record<string, unknown>>;
    res.json({
      logs: rows.map((r) => ({
        id: String(r.id),
        actor_user_id: r.actor_user_id ? String(r.actor_user_id) : null,
        actor_email: String(r.actor_email),
        actor_role: String(r.actor_role),
        action: String(r.action),
        entity_type: String(r.entity_type),
        entity_id: String(r.entity_id),
        details: JSON.parse(String(r.details || '{}')),
        created_at: String(r.created_at),
      })),
    });
  });

  // ---------------- Simulation / Demonstration Mode ----------------
  router.get('/simulation/status', (_req, res) => {
    res.json({
      simulation: simulator.getState(),
      mode: deps.getActiveMode(),
    });
  });

  router.post('/simulation/start', requireRole('admin', 'manufacturer'), (req, res) => {
    const shipmentId = typeof req.body?.shipmentId === 'string' ? req.body.shipmentId : 'ship-pt-001';
    const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId : 'PT-001';
    const scenario = (req.body?.scenario || 'normal') as SimulationScenario;
    deps.setActiveMode('simulation');
    const state = simulator.start(shipmentId, deviceId, scenario);
    res.json({ simulation: state, mode: 'simulation' });
  });

  router.post('/simulation/stop', requireRole('admin', 'manufacturer'), (_req, res) => {
    const state = simulator.stop();
    deps.setActiveMode('hardware');
    res.json({ simulation: state, mode: 'hardware' });
  });

  router.post('/simulation/scenario', requireRole('admin', 'manufacturer'), (req, res) => {
    const scenario = req.body?.scenario as SimulationScenario;
    const validScenarios: SimulationScenario[] = [
      'normal',
      'temp_excursion',
      'container_open',
      'sudden_impact',
      'excessive_vibration',
      'gps_loss',
      'sensor_disconnect',
      'suspected_theft',
    ];
    if (!validScenarios.includes(scenario)) {
      res.status(400).json({ error: 'Unknown simulation scenario.' });
      return;
    }
    const shipmentId = typeof req.body?.shipmentId === 'string' ? req.body.shipmentId : undefined;
    const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId : undefined;
    if (shipmentId || deviceId) {
      const cur = simulator.getState();
      simulator.start(shipmentId || cur.shipmentId, deviceId || cur.deviceId, scenario);
    }
    deps.setActiveMode('simulation');
    const state = simulator.triggerOnce(scenario);
    res.json({ simulation: state, mode: 'simulation' });
  });

  router.post('/simulation/reset', requireRole('admin', 'manufacturer'), (req, res) => {
    const shipmentId = typeof req.body?.shipmentId === 'string' ? req.body.shipmentId : undefined;
    pipeline.clearSimulationData(shipmentId);
    res.json({ reset: true });
  });

  return router;
}
