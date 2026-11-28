import type { Server as SocketIOServer } from 'socket.io';
import type { PharmaDatabase } from '../db/database.ts';
import { HybridAnomalyDetector } from '../anomaly/detector.ts';
import type { NotificationService } from '../notifications/smsService.ts';
import type {
  AlertRecord,
  DataMode,
  Medicine,
  ParsedSensorPacket,
  Shipment,
  TelemetryPoint,
} from '../types/index.ts';

export class TelemetryPipeline {
  private lastKnownByKey = new Map<
    string,
    { lat: number; lng: number; at: string }
  >();
  private latestTelemetryByKey = new Map<string, TelemetryPoint>();
  private db: PharmaDatabase;
  private detector: HybridAnomalyDetector;
  private notifications: NotificationService;
  private io: SocketIOServer;
  private isSerialConnected: () => boolean;

  constructor(
    db: PharmaDatabase,
    detector: HybridAnomalyDetector,
    notifications: NotificationService,
    io: SocketIOServer,
    isSerialConnected: () => boolean
  ) {
    this.db = db;
    this.detector = detector;
    this.notifications = notifications;
    this.io = io;
    this.isSerialConnected = isSerialConnected;
  }

  public getLatest(shipmentId: string, mode: DataMode): TelemetryPoint | null {
    const cached = this.latestTelemetryByKey.get(`${shipmentId}:${mode}`);
    if (cached) return cached;

    const row = this.db.db
      .prepare(
        'SELECT * FROM sensor_readings WHERE shipment_id = ? AND source_mode = ? ORDER BY id DESC LIMIT 1'
      )
      .get(shipmentId, mode) as Record<string, unknown> | undefined;

    if (!row) return null;
    const lastKnown = this.getLastKnownLocation(shipmentId, mode);
    return this.mapRowToTelemetry(row, lastKnown);
  }

  public getLastKnownLocation(
    shipmentId: string,
    mode: DataMode
  ): { lat: number; lng: number; at: string } | null {
    const key = `${shipmentId}:${mode}`;
    const mem = this.lastKnownByKey.get(key);
    if (mem) return mem;

    const row = this.db.db
      .prepare(
        'SELECT latitude, longitude, recorded_at FROM sensor_readings WHERE shipment_id = ? AND source_mode = ? AND gps_valid = 1 AND latitude IS NOT NULL AND longitude IS NOT NULL ORDER BY id DESC LIMIT 1'
      )
      .get(shipmentId, mode) as
      | { latitude: number; longitude: number; recorded_at: string }
      | undefined;

    if (!row) return null;
    const val = { lat: row.latitude, lng: row.longitude, at: row.recorded_at };
    this.lastKnownByKey.set(key, val);
    return val;
  }

  public clearSimulationData(shipmentId?: string): void {
    if (shipmentId) {
      this.db.db
        .prepare("DELETE FROM sensor_readings WHERE source_mode = 'simulation' AND shipment_id = ?")
        .run(shipmentId);
      this.db.db
        .prepare("DELETE FROM notification_logs WHERE source_mode = 'simulation' AND shipment_id = ?")
        .run(shipmentId);
      this.db.db
        .prepare("DELETE FROM alerts WHERE source_mode = 'simulation' AND shipment_id = ?")
        .run(shipmentId);
      this.latestTelemetryByKey.delete(`${shipmentId}:simulation`);
      this.lastKnownByKey.delete(`${shipmentId}:simulation`);
      this.detector.resetState(shipmentId, 'simulation');
    } else {
      this.db.db.prepare("DELETE FROM sensor_readings WHERE source_mode = 'simulation'").run();
      this.db.db.prepare("DELETE FROM notification_logs WHERE source_mode = 'simulation'").run();
      this.db.db.prepare("DELETE FROM alerts WHERE source_mode = 'simulation'").run();
      for (const k of Array.from(this.latestTelemetryByKey.keys())) {
        if (k.endsWith(':simulation')) this.latestTelemetryByKey.delete(k);
      }
      for (const k of Array.from(this.lastKnownByKey.keys())) {
        if (k.endsWith(':simulation')) this.lastKnownByKey.delete(k);
      }
      this.detector.resetState();
    }
  }

  public async handleUnexpectedS3Disconnect(reason: string): Promise<void> {
    const shipment = this.resolveShipment('PT-001');
    if (!shipment) return;
    const settings = this.db.getSettings();
    const lastLoc = this.getLastKnownLocation(shipment.id, 'hardware');
    const alert = this.detector.createS3DisconnectionAlert(shipment, lastLoc, reason);

    this.persistAlert(alert);
    this.io.emit('alert:new', alert);

    const notifLogs = await this.notifications.processAlertNotifications(
      alert,
      shipment,
      null,
      settings,
      (payload) => {
        this.io.emit('notification:in_app', payload);
      }
    );
    if (notifLogs.length > 0) {
      this.io.emit('notification:logs_updated', notifLogs);
    }
  }

  public async ingestPacket(
    packet: ParsedSensorPacket,
    mode: DataMode,
    overrideShipmentId?: string
  ): Promise<TelemetryPoint | null> {
    const shipment = this.resolveShipment(packet.device_id, overrideShipmentId);
    if (!shipment) return null;

    const settings = this.db.getSettings();
    const key = `${shipment.id}:${mode}`;

    const containerOpen =
      packet.hall === null ? null : packet.hall !== shipment.hall_closed_value;

    if (packet.gps_valid && packet.latitude !== null && packet.longitude !== null) {
      this.lastKnownByKey.set(key, {
        lat: packet.latitude,
        lng: packet.longitude,
        at: packet.recorded_at,
      });
    }

    const lastKnown = this.getLastKnownLocation(shipment.id, mode);

    const point: TelemetryPoint = {
      ...packet,
      container_open: containerOpen,
      shipment_id: shipment.id,
      source_mode: mode,
      s3_connected: mode === 'simulation' ? true : this.isSerialConnected(),
      last_known_latitude: lastKnown?.lat ?? null,
      last_known_longitude: lastKnown?.lng ?? null,
      last_known_location_at: lastKnown?.at ?? null,
    };

    const insertResult = this.db.db
      .prepare(`
        INSERT INTO sensor_readings (
          shipment_id, device_id, source_mode, counter, recorded_at,
          temperature, temp_ok, ax, ay, az, accel_magnitude,
          gx, gy, gz, gyro_magnitude, mpu_ok, hall, container_open,
          c3_connected, latitude, longitude, gps_valid, satellites,
          altitude, speed, gps_age_ms, raw_payload
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        point.shipment_id,
        point.device_id,
        point.source_mode,
        point.counter,
        point.recorded_at,
        point.temperature,
        point.tempOK ? 1 : 0,
        point.ax,
        point.ay,
        point.az,
        point.accel_magnitude,
        point.gx,
        point.gy,
        point.gz,
        point.gyro_magnitude,
        point.mpuOK ? 1 : 0,
        point.hall,
        point.container_open === null ? null : point.container_open ? 1 : 0,
        point.c3_connected ? 1 : 0,
        point.latitude,
        point.longitude,
        point.gps_valid ? 1 : 0,
        point.satellites,
        point.altitude,
        point.speed,
        point.gps_age_ms,
        point.raw_payload ?? null
      );

    point.id = Number(insertResult.lastInsertRowid);
    this.latestTelemetryByKey.set(key, point);

    // Update container security status in DB when live
    const secLabel =
      point.container_open === null
        ? 'Sensor Unavailable'
        : point.container_open
          ? shipment.authorized_opening
            ? 'Open (Authorized)'
            : 'Open (Unauthorized)'
          : 'Sealed';
    if (mode === 'hardware') {
      this.db.db
        .prepare('UPDATE shipments SET container_security_status = ? WHERE id = ?')
        .run(secLabel, shipment.id);
    }

    // Run hybrid anomaly detection with dynamic medicine-specific thresholds
    const detection = this.detector.evaluate(point, shipment, settings);

    for (const resolvedId of detection.resolvedAlertIds) {
      this.db.db
        .prepare('UPDATE alerts SET resolved_at = ? WHERE id = ? AND resolved_at IS NULL')
        .run(point.recorded_at, resolvedId);
    }

    for (const alert of detection.triggeredAlerts) {
      this.persistAlert(alert);
      this.io.emit('alert:new', alert);

      const notifLogs = await this.notifications.processAlertNotifications(
        alert,
        shipment,
        point,
        settings,
        (payload) => {
          this.io.emit('notification:in_app', payload);
        }
      );
      if (notifLogs.length > 0) {
        this.io.emit('notification:logs_updated', notifLogs);
      }
    }

    this.io.emit('telemetry:update', {
      telemetry: point,
      detection: {
        activeAnomalies: detection.activeAnomalies,
        statisticalSummary: detection.statisticalSummary,
      },
    });

    return point;
  }

  private persistAlert(alert: AlertRecord): void {
    this.db.db
      .prepare(`
        INSERT INTO alerts (
          id, event_code, shipment_id, source_mode, anomaly_type, category,
          severity, title, reason, sensor_evidence, anomaly_score, confidence,
          latitude, longitude, location_is_live, detected_at, resolved_at,
          acknowledged, acknowledged_by, acknowledged_at, acknowledgment_note
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        alert.anomaly_score,
        alert.confidence,
        alert.latitude,
        alert.longitude,
        alert.location_is_live ? 1 : 0,
        alert.detected_at,
        alert.resolved_at,
        alert.acknowledged ? 1 : 0,
        alert.acknowledged_by,
        alert.acknowledged_at,
        alert.acknowledgment_note
      );
  }

  public resolveShipment(deviceId: string, overrideShipmentId?: string): Shipment | null {
    let row: Record<string, unknown> | undefined;
    if (overrideShipmentId) {
      row = this.db.db
        .prepare('SELECT * FROM shipments WHERE id = ? LIMIT 1')
        .get(overrideShipmentId) as Record<string, unknown> | undefined;
    } else {
      // Prefer explicitly activated shipment matching device_id, then any active shipment, then latest matching device_id
      row = this.db.db
        .prepare(
          "SELECT * FROM shipments WHERE device_id = ? AND is_active = 1 AND status != 'archived' ORDER BY updated_at DESC LIMIT 1"
        )
        .get(deviceId) as Record<string, unknown> | undefined;

      if (!row) {
        row = this.db.db
          .prepare(
            "SELECT * FROM shipments WHERE is_active = 1 AND status != 'archived' ORDER BY updated_at DESC LIMIT 1"
          )
          .get() as Record<string, unknown> | undefined;
      }

      if (!row) {
        row = this.db.db
          .prepare(
            "SELECT * FROM shipments WHERE device_id = ? AND status != 'archived' ORDER BY updated_at DESC LIMIT 1"
          )
          .get(deviceId) as Record<string, unknown> | undefined;
      }

      if (!row) {
        row = this.db.db
          .prepare("SELECT * FROM shipments WHERE status != 'archived' ORDER BY updated_at DESC LIMIT 1")
          .get() as Record<string, unknown> | undefined;
      }
    }

    if (!row) return null;

    let medicine: Medicine | null = null;
    if (row.medicine_id) {
      const medRow = this.db.db
        .prepare(`
          SELECT m.*, r.min_temp_c, r.max_temp_c, r.max_excursion_minutes, r.max_impact_g,
                 r.max_vibration_rms_g, r.max_gyro_dps, r.special_handling, r.cold_chain_required,
                 r.authorized_opening_req, r.transport_restrictions, r.unmonitored_requirements,
                 r.reference_doc_name, r.validated_by_manufacturer, r.validated_at, r.updated_at AS req_updated_at
          FROM medicines m
          INNER JOIN medicine_storage_requirements r ON r.medicine_id = m.id
          WHERE m.id = ?
        `)
        .get(String(row.medicine_id)) as Record<string, unknown> | undefined;

      if (medRow) {
        medicine = {
          id: String(medRow.id),
          medicine_code: String(medRow.medicine_code),
          name: String(medRow.name),
          generic_name: String(medRow.generic_name || ''),
          brand_name: String(medRow.brand_name || ''),
          manufacturer_user_id: medRow.manufacturer_user_id ? String(medRow.manufacturer_user_id) : null,
          manufacturer_name: String(medRow.manufacturer_name),
          category: String(medRow.category || ''),
          dosage_form: String(medRow.dosage_form || ''),
          strength: String(medRow.strength || ''),
          batch_number: String(medRow.batch_number),
          manufacturing_date: String(medRow.manufacturing_date || ''),
          expiry_date: String(medRow.expiry_date || ''),
          quantity: Number(medRow.quantity || 0),
          unit: String(medRow.unit || 'units'),
          description: String(medRow.description || ''),
          packaging_info: String(medRow.packaging_info || ''),
          photo_data_url: medRow.photo_data_url ? String(medRow.photo_data_url) : null,
          document_name: medRow.document_name ? String(medRow.document_name) : null,
          document_mime: medRow.document_mime ? String(medRow.document_mime) : null,
          has_document: Boolean(medRow.document_path),
          is_example: Boolean(medRow.is_example),
          storage: {
            medicine_id: String(medRow.id),
            min_temp_c: Number(medRow.min_temp_c),
            max_temp_c: Number(medRow.max_temp_c),
            max_excursion_minutes: Number(medRow.max_excursion_minutes),
            max_impact_g: Number(medRow.max_impact_g),
            max_vibration_rms_g: Number(medRow.max_vibration_rms_g),
            max_gyro_dps: Number(medRow.max_gyro_dps),
            special_handling: String(medRow.special_handling || ''),
            cold_chain_required: Boolean(medRow.cold_chain_required),
            authorized_opening_req: String(medRow.authorized_opening_req || ''),
            transport_restrictions: String(medRow.transport_restrictions || ''),
            unmonitored_requirements: String(medRow.unmonitored_requirements || ''),
            reference_doc_name: String(medRow.reference_doc_name || ''),
            validated_by_manufacturer: Boolean(medRow.validated_by_manufacturer),
            validated_at: medRow.validated_at ? String(medRow.validated_at) : null,
            updated_at: String(medRow.req_updated_at),
          },
          created_at: String(medRow.created_at),
          updated_at: String(medRow.updated_at),
        };
      }
    }

    return {
      id: String(row.id),
      code: String(row.code),
      medicine_id: row.medicine_id ? String(row.medicine_id) : null,
      medicine,
      product_name: medicine?.name || String(row.product_name),
      batch_number: medicine?.batch_number || String(row.batch_number),
      quantity: Number(row.quantity || 0),
      unit: String(row.unit || 'units'),
      manufacturer_id: row.manufacturer_id ? String(row.manufacturer_id) : null,
      retailer_id: row.retailer_id ? String(row.retailer_id) : null,
      manufacturer_user_id: row.manufacturer_user_id ? String(row.manufacturer_user_id) : null,
      retailer_user_id: row.retailer_user_id ? String(row.retailer_user_id) : null,
      source: String(row.source),
      destination: String(row.destination),
      dest_lat: row.dest_lat !== null ? Number(row.dest_lat) : null,
      dest_lng: row.dest_lng !== null ? Number(row.dest_lng) : null,
      geofence_center_lat: row.geofence_center_lat !== null ? Number(row.geofence_center_lat) : null,
      geofence_center_lng: row.geofence_center_lng !== null ? Number(row.geofence_center_lng) : null,
      geofence_radius_m: Number(row.geofence_radius_m),
      authorized_route: String(row.authorized_route || ''),
      special_instructions: String(row.special_instructions || ''),
      container_security_status: String(row.container_security_status || 'Sealed'),
      is_active: Boolean(row.is_active),
      dispatch_time: row.dispatch_time ? String(row.dispatch_time) : null,
      expected_delivery_time: row.expected_delivery_time ? String(row.expected_delivery_time) : null,
      min_temp: medicine ? medicine.storage.min_temp_c : Number(row.min_temp),
      max_temp: medicine ? medicine.storage.max_temp_c : Number(row.max_temp),
      status: row.status as Shipment['status'],
      device_id: String(row.device_id),
      authorized_opening: Boolean(row.authorized_opening),
      authorized_opening_until: row.authorized_opening_until ? String(row.authorized_opening_until) : null,
      hall_closed_value: Number(row.hall_closed_value) === 1 ? 1 : 0,
      retailer_acknowledged: Boolean(row.retailer_acknowledged),
      retailer_acknowledged_at: row.retailer_acknowledged_at ? String(row.retailer_acknowledged_at) : null,
      retailer_acknowledged_by: row.retailer_acknowledged_by ? String(row.retailer_acknowledged_by) : null,
      retailer_receipt_note: row.retailer_receipt_note ? String(row.retailer_receipt_note) : null,
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    };
  }

  private mapRowToTelemetry(
    row: Record<string, unknown>,
    lastKnown: { lat: number; lng: number; at: string } | null
  ): TelemetryPoint {
    const mode = row.source_mode as DataMode;
    return {
      id: Number(row.id),
      shipment_id: String(row.shipment_id),
      device_id: String(row.device_id),
      source_mode: mode,
      counter: row.counter !== null ? Number(row.counter) : null,
      recorded_at: String(row.recorded_at),
      temperature: row.temperature !== null ? Number(row.temperature) : null,
      tempOK: Boolean(row.temp_ok),
      ax: row.ax !== null ? Number(row.ax) : null,
      ay: row.ay !== null ? Number(row.ay) : null,
      az: row.az !== null ? Number(row.az) : null,
      accel_magnitude: row.accel_magnitude !== null ? Number(row.accel_magnitude) : null,
      gx: row.gx !== null ? Number(row.gx) : null,
      gy: row.gy !== null ? Number(row.gy) : null,
      gz: row.gz !== null ? Number(row.gz) : null,
      gyro_magnitude: row.gyro_magnitude !== null ? Number(row.gyro_magnitude) : null,
      mpuOK: Boolean(row.mpu_ok),
      hall: row.hall !== null ? Number(row.hall) : null,
      container_open: row.container_open === null ? null : Boolean(row.container_open),
      c3_connected: Boolean(row.c3_connected),
      s3_connected: mode === 'simulation' ? true : this.isSerialConnected(),
      latitude: row.latitude !== null ? Number(row.latitude) : null,
      longitude: row.longitude !== null ? Number(row.longitude) : null,
      gps_valid: Boolean(row.gps_valid),
      satellites: row.satellites !== null ? Number(row.satellites) : null,
      altitude: row.altitude !== null ? Number(row.altitude) : null,
      speed: row.speed !== null ? Number(row.speed) : null,
      gps_age_ms: row.gps_age_ms !== null ? Number(row.gps_age_ms) : null,
      last_known_latitude: lastKnown?.lat ?? null,
      last_known_longitude: lastKnown?.lng ?? null,
      last_known_location_at: lastKnown?.at ?? null,
      raw_payload: row.raw_payload ? String(row.raw_payload) : null,
      format: mode === 'simulation' ? 'simulation' : 'json',
    };
  }
}
