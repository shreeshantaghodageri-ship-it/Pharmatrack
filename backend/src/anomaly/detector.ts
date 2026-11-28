import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '../config/env.ts';
import type {
  AlertCategory,
  AlertRecord,
  AlertSeverity,
  AnomalyType,
  DataMode,
  Shipment,
  SystemSettings,
  TelemetryPoint,
} from '../types/index.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

function stdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  const variance = values.reduce((acc, v) => acc + (v - m) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

interface IndicatorStamp {
  type: AnomalyType;
  at: number;
  evidence: Record<string, unknown>;
}

interface DetectionState {
  window: TelemetryPoint[];
  counters: Record<string, number>;
  tempExcursionStartMs: number | null;
  activeIncidents: Map<AnomalyType, AlertRecord>;
  recentIndicators: IndicatorStamp[];
  lastLocation: { lat: number; lng: number; at: string } | null;
}

export interface DetectionResult {
  triggeredAlerts: AlertRecord[];
  resolvedAlertIds: string[];
  activeAnomalies: AnomalyType[];
  statisticalSummary: {
    tempZScore: number | null;
    accelZScore: number | null;
    gyroZScore: number | null;
    vibrationRmsG: number | null;
    isolationForestScore: number | null;
    isolationForestEngine: string | null;
  };
}

export class HybridAnomalyDetector {
  private states = new Map<string, DetectionState>();
  private readonly maxWindowSize = 60;
  private readonly theftCorrelationWindowMs = 120_000;

  private getState(key: string): DetectionState {
    let state = this.states.get(key);
    if (!state) {
      state = {
        window: [],
        counters: {},
        tempExcursionStartMs: null,
        activeIncidents: new Map(),
        recentIndicators: [],
        lastLocation: null,
      };
      this.states.set(key, state);
    }
    return state;
  }

  public resetState(shipmentId?: string, mode?: DataMode): void {
    if (!shipmentId) {
      this.states.clear();
      return;
    }
    if (mode) {
      this.states.delete(`${shipmentId}:${mode}`);
      return;
    }
    this.states.delete(`${shipmentId}:hardware`);
    this.states.delete(`${shipmentId}:simulation`);
  }

  public evaluate(
    point: TelemetryPoint,
    shipment: Shipment,
    settings: SystemSettings
  ): DetectionResult {
    const key = `${shipment.id}:${point.source_mode}`;
    const state = this.getState(key);
    const nowMs = Date.parse(point.recorded_at) || Date.now();

    if (point.gps_valid && point.latitude !== null && point.longitude !== null) {
      state.lastLocation = {
        lat: point.latitude,
        lng: point.longitude,
        at: point.recorded_at,
      };
    }

    const prevWindow = state.window;
    const triggeredAlerts: AlertRecord[] = [];
    const resolvedAlertIds: string[] = [];

    // Compute baseline statistics from rolling window BEFORE appending current point
    const prevTemps = prevWindow
      .map((p) => p.temperature)
      .filter((v): v is number => v !== null);
    const prevAccels = prevWindow
      .map((p) => p.accel_magnitude)
      .filter((v): v is number => v !== null);
    const prevGyros = prevWindow
      .map((p) => p.gyro_magnitude)
      .filter((v): v is number => v !== null);

    const tempZ =
      point.temperature !== null && prevTemps.length >= 8
        ? (point.temperature - mean(prevTemps)) / Math.max(0.15, stdDev(prevTemps))
        : null;
    const accelZ =
      point.accel_magnitude !== null && prevAccels.length >= 8
        ? (point.accel_magnitude - mean(prevAccels)) / Math.max(0.05, stdDev(prevAccels))
        : null;
    const gyroZ =
      point.gyro_magnitude !== null && prevGyros.length >= 8
        ? (point.gyro_magnitude - mean(prevGyros)) / Math.max(2.0, stdDev(prevGyros))
        : null;

    // Vibration RMS of dynamic acceleration (|a| - 1.0g) over last 8 samples
    const recentAccels = [...prevAccels.slice(-7), ...(point.accel_magnitude !== null ? [point.accel_magnitude] : [])];
    const vibrationRmsG =
      recentAccels.length >= 4
        ? Math.sqrt(
            recentAccels.reduce((sum, a) => sum + (a - 1.0) ** 2, 0) / recentAccels.length
          )
        : null;

    // Optional Python Isolation Forest scoring
    let isolationForestScore: number | null = null;
    let isolationForestEngine: string | null = null;
    if (settings.use_isolation_forest && prevWindow.length >= 12) {
      const iso = this.runIsolationForest(prevWindow, point);
      isolationForestScore = iso.score;
      isolationForestEngine = iso.engine;
    }

    // Check if authorized opening mode is active and not expired
    const authorizedOpeningActive =
      shipment.authorized_opening &&
      (!shipment.authorized_opening_until ||
        Date.parse(shipment.authorized_opening_until) > nowMs);

    const locLat = point.gps_valid ? point.latitude : state.lastLocation?.lat ?? null;
    const locLng = point.gps_valid ? point.longitude : state.lastLocation?.lng ?? null;
    const locIsLive = point.gps_valid && point.latitude !== null && point.longitude !== null;

    // Resolve dynamic medicine-specific thresholds (never apply hardcoded example defaults to new medicines)
    const storage = shipment.medicine?.storage;
    const minTemp = storage ? storage.min_temp_c : shipment.min_temp;
    const maxTemp = storage ? storage.max_temp_c : shipment.max_temp;
    const maxExcursionMs = Math.max(1, storage?.max_excursion_minutes ?? 15) * 60_000;
    const impactLimitG = storage ? storage.max_impact_g : settings.impact_threshold_g;
    const vibrationLimitG = storage ? storage.max_vibration_rms_g : settings.vibration_rms_threshold_g;
    const gyroLimitDps = storage ? storage.max_gyro_dps : settings.gyro_threshold_dps;
    const containerSecStatus =
      point.container_open === null
        ? 'Unavailable'
        : point.container_open
          ? authorizedOpeningActive
            ? 'Open (Authorized)'
            : 'Open (Unauthorized)'
          : 'Sealed';
    const medicineName = shipment.medicine?.name || shipment.product_name;
    const batchNumber = shipment.medicine?.batch_number || shipment.batch_number;

    const raiseOrUpdate = (
      type: AnomalyType,
      category: AlertCategory,
      severity: AlertSeverity,
      title: string,
      reason: string,
      evidence: Record<string, unknown>,
      score: number,
      confidence: number
    ) => {
      const enrichedEvidence = {
        medicine_name: medicineName,
        batch_number: batchNumber,
        container_security_status: containerSecStatus,
        ...evidence,
      };
      state.recentIndicators.push({ type, at: nowMs, evidence: enrichedEvidence });
      const existing = state.activeIncidents.get(type);
      if (existing) {
        // Escalate from warning -> critical if condition worsened
        if (existing.severity === 'warning' && severity === 'critical') {
          const escalated: AlertRecord = {
            ...existing,
            id: crypto.randomUUID(),
            event_code: `EVT-${Date.now().toString(36).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`,
            severity,
            title,
            reason,
            sensor_evidence: enrichedEvidence,
            anomaly_score: Number(score.toFixed(3)),
            confidence: Number(confidence.toFixed(2)),
            detected_at: point.recorded_at,
            latitude: locLat,
            longitude: locLng,
            location_is_live: locIsLive,
          };
          state.activeIncidents.set(type, escalated);
          triggeredAlerts.push(escalated);
        }
        return;
      }

      const record: AlertRecord = {
        id: crypto.randomUUID(),
        event_code: `EVT-${Date.now().toString(36).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`,
        shipment_id: shipment.id,
        source_mode: point.source_mode,
        anomaly_type: type,
        category,
        severity,
        title,
        reason,
        sensor_evidence: enrichedEvidence,
        anomaly_score: Number(score.toFixed(3)),
        confidence: Number(confidence.toFixed(2)),
        latitude: locLat,
        longitude: locLng,
        location_is_live: locIsLive,
        detected_at: point.recorded_at,
        resolved_at: null,
        acknowledged: false,
        acknowledged_by: null,
        acknowledged_at: null,
        acknowledgment_note: null,
      };
      state.activeIncidents.set(type, record);
      triggeredAlerts.push(record);
    };

    const resolveCondition = (type: AnomalyType) => {
      const active = state.activeIncidents.get(type);
      if (active) {
        state.activeIncidents.delete(type);
        resolvedAlertIds.push(active.id);
      }
    };

    // 1. Unauthorized container opening (Hall effect sensor)
    if (point.c3_connected && point.container_open !== null) {
      if (point.container_open && !authorizedOpeningActive) {
        state.counters.open = (state.counters.open || 0) + 1;
        if (state.counters.open >= Math.max(1, settings.opening_debounce_samples)) {
          raiseOrUpdate(
            'UNAUTHORIZED_OPENING',
            'tamper',
            'critical',
            'Unauthorized container opening detected',
            `Hall effect sensor reads ${point.hall} (magnet absent / lid open) while authorized opening mode is disabled.`,
            {
              measured_value: `Hall=${point.hall} (Open)`,
              configured_limit: `Hall=${shipment.hall_closed_value} (Sealed)`,
              hall: point.hall,
              hall_closed_value: shipment.hall_closed_value,
              authorized_opening: false,
              consecutive_samples: state.counters.open,
            },
            0.92,
            0.96
          );
        }
      } else {
        state.counters.open = 0;
        resolveCondition('UNAUTHORIZED_OPENING');
      }
    }

    // 2. Temperature excursion (dynamic medicine-specific limits, hysteresis, debounce, and max excursion duration)
    if (point.c3_connected && point.tempOK && point.temperature !== null) {
      const t = point.temperature;
      const hyst = settings.temp_hysteresis_c;

      const isAboveMax = t > maxTemp;
      const isBelowMin = t < minTemp;

      if (isAboveMax || isBelowMin) {
        if (state.tempExcursionStartMs === null) {
          state.tempExcursionStartMs = nowMs;
        }
        const excursionDurationMs = nowMs - state.tempExcursionStartMs;
        state.counters.temp = (state.counters.temp || 0) + 1;
        if (state.counters.temp >= Math.max(1, settings.temp_debounce_samples)) {
          const delta = isAboveMax ? t - maxTemp : minTemp - t;
          const exceededMaxDuration = excursionDurationMs >= maxExcursionMs;
          const severity: AlertSeverity =
            delta >= 1.5 || exceededMaxDuration ? 'critical' : 'warning';
          const score = Math.min(1.0, 0.55 + delta * 0.15 + (tempZ ? Math.min(0.2, Math.abs(tempZ) * 0.04) : 0));
          raiseOrUpdate(
            'TEMPERATURE_EXCURSION',
            'temperature',
            severity,
            severity === 'critical'
              ? isBelowMin
                ? 'Critical cold-chain under-temperature excursion'
                : 'Critical pharmaceutical temperature excursion'
              : isBelowMin
                ? 'Temperature below minimum permitted limit'
                : 'Temperature above maximum permitted limit',
            `Measured ${t.toFixed(2)}°C vs configured ${medicineName} range ${minTemp.toFixed(1)}–${maxTemp.toFixed(1)}°C (deviation ${delta.toFixed(2)}°C, duration ${Math.round(excursionDurationMs / 1000)}s).`,
            {
              measured_value: `${t.toFixed(2)}°C`,
              configured_limit: `${minTemp.toFixed(1)}–${maxTemp.toFixed(1)}°C (max ${Math.round(maxExcursionMs / 60000)}m)`,
              temperature_c: t,
              min_temp_c: minTemp,
              max_temp_c: maxTemp,
              deviation_c: Number(delta.toFixed(2)),
              excursion_duration_sec: Math.round(excursionDurationMs / 1000),
              temp_z_score: tempZ !== null ? Number(tempZ.toFixed(2)) : null,
            },
            score,
            0.94
          );
        }
      } else if (t <= maxTemp - hyst && t >= minTemp + hyst) {
        state.counters.temp = 0;
        state.tempExcursionStartMs = null;
        resolveCondition('TEMPERATURE_EXCURSION');
      }
    }

    // 3. Sudden impact (MPU6500 accelerometer peak or high statistical spike)
    if (point.c3_connected && point.mpuOK && point.accel_magnitude !== null) {
      const mag = point.accel_magnitude;
      const deltaFrom1G = Math.abs(mag - 1.0);
      const isImpact =
        mag >= impactLimitG ||
        (accelZ !== null && Math.abs(accelZ) >= 4.5 && deltaFrom1G >= 0.9);

      if (isImpact) {
        const severity: AlertSeverity = mag >= impactLimitG + 0.8 ? 'critical' : 'warning';
        raiseOrUpdate(
          'SUDDEN_IMPACT',
          'impact',
          severity,
          'Sudden physical impact detected',
          `Resultant acceleration reached ${mag.toFixed(2)} g vs configured limit ${impactLimitG.toFixed(2)} g.`,
          {
            measured_value: `${mag.toFixed(2)} g`,
            configured_limit: `<= ${impactLimitG.toFixed(2)} g`,
            accel_magnitude_g: mag,
            ax: point.ax,
            ay: point.ay,
            az: point.az,
            accel_z_score: accelZ !== null ? Number(accelZ.toFixed(2)) : null,
          },
          Math.min(1.0, mag / (impactLimitG * 1.4)),
          0.91
        );
      } else if (mag < impactLimitG * 0.75) {
        resolveCondition('SUDDEN_IMPACT');
      }
    }

    // 4. Excessive vibration (rolling RMS of dynamic acceleration)
    if (point.c3_connected && point.mpuOK && vibrationRmsG !== null) {
      if (vibrationRmsG >= vibrationLimitG) {
        state.counters.vibration = (state.counters.vibration || 0) + 1;
        if (state.counters.vibration >= 3) {
          raiseOrUpdate(
            'EXCESSIVE_VIBRATION',
            'impact',
            vibrationRmsG >= vibrationLimitG * 1.6 ? 'critical' : 'warning',
            'Excessive sustained vibration detected',
            `Dynamic acceleration RMS ${vibrationRmsG.toFixed(3)} g exceeded limit ${vibrationLimitG.toFixed(3)} g.`,
            {
              measured_value: `${vibrationRmsG.toFixed(3)} g RMS`,
              configured_limit: `<= ${vibrationLimitG.toFixed(3)} g RMS`,
              vibration_rms_g: Number(vibrationRmsG.toFixed(3)),
              threshold_g: vibrationLimitG,
              latest_accel_g: point.accel_magnitude,
            },
            Math.min(1.0, vibrationRmsG / (vibrationLimitG * 1.8)),
            0.86
          );
        }
      } else if (vibrationRmsG < vibrationLimitG * 0.7) {
        state.counters.vibration = 0;
        resolveCondition('EXCESSIVE_VIBRATION');
      }
    }

    // 5. Unusual rotational movement (MPU6500 gyroscope)
    if (point.c3_connected && point.mpuOK && point.gyro_magnitude !== null) {
      const gMag = point.gyro_magnitude;
      const isRotationalAnomaly =
        gMag >= gyroLimitDps ||
        (gyroZ !== null && Math.abs(gyroZ) >= 4.2 && gMag >= gyroLimitDps * 0.75);

      if (isRotationalAnomaly) {
        state.counters.gyro = (state.counters.gyro || 0) + 1;
        if (state.counters.gyro >= 2) {
          raiseOrUpdate(
            'UNUSUAL_ROTATION',
            'movement',
            gMag >= gyroLimitDps * 1.6 ? 'critical' : 'warning',
            'Unusual container rotation or tilt detected',
            `Angular velocity magnitude reached ${gMag.toFixed(1)} °/s vs limit ${gyroLimitDps} °/s.`,
            {
              measured_value: `${gMag.toFixed(1)} °/s`,
              configured_limit: `<= ${gyroLimitDps} °/s`,
              gyro_magnitude_dps: gMag,
              gx: point.gx,
              gy: point.gy,
              gz: point.gz,
              gyro_z_score: gyroZ !== null ? Number(gyroZ.toFixed(2)) : null,
            },
            Math.min(1.0, gMag / (gyroLimitDps * 1.8)),
            0.88
          );
        }
      } else if (gMag < gyroLimitDps * 0.65) {
        state.counters.gyro = 0;
        resolveCondition('UNUSUAL_ROTATION');
      }
    }

    // 6. Unexpected movement while shipment is marked stationary or pre-dispatch
    if (shipment.status === 'stationary' || shipment.status === 'ready_for_dispatch') {
      const gpsMoving =
        point.gps_valid &&
        point.speed !== null &&
        point.speed > settings.stationary_speed_threshold_kmh;
      const imuMoving =
        point.c3_connected &&
        point.mpuOK &&
        ((vibrationRmsG !== null && vibrationRmsG > 0.18) ||
          (point.gyro_magnitude !== null && point.gyro_magnitude > 28));

      if (gpsMoving || imuMoving) {
        state.counters.stationaryMove = (state.counters.stationaryMove || 0) + 1;
        if (state.counters.stationaryMove >= 3) {
          raiseOrUpdate(
            'UNEXPECTED_MOVEMENT',
            'movement',
            'warning',
            'Unexpected movement while shipment marked stationary',
            gpsMoving
              ? `GPS speed ${point.speed?.toFixed(1)} km/h detected while shipment status is stationary.`
              : 'Sustained inertial motion detected while shipment status is stationary.',
            {
              shipment_status: shipment.status,
              speed_kmh: point.speed,
              vibration_rms_g: vibrationRmsG !== null ? Number(vibrationRmsG.toFixed(3)) : null,
              gyro_magnitude_dps: point.gyro_magnitude,
            },
            0.79,
            0.85
          );
        }
      } else {
        state.counters.stationaryMove = 0;
        resolveCondition('UNEXPECTED_MOVEMENT');
      }
    } else {
      state.counters.stationaryMove = 0;
      resolveCondition('UNEXPECTED_MOVEMENT');
    }

    // 7. Geographic deviation outside authorized geofence
    if (
      point.gps_valid &&
      point.latitude !== null &&
      point.longitude !== null &&
      shipment.geofence_center_lat !== null &&
      shipment.geofence_center_lng !== null &&
      shipment.geofence_radius_m > 0
    ) {
      const distanceM = haversineMeters(
        point.latitude,
        point.longitude,
        shipment.geofence_center_lat,
        shipment.geofence_center_lng
      );

      if (distanceM > shipment.geofence_radius_m) {
        state.counters.geofence = (state.counters.geofence || 0) + 1;
        if (state.counters.geofence >= 2) {
          raiseOrUpdate(
            'GEOFENCE_DEVIATION',
            'geofence',
            distanceM > shipment.geofence_radius_m * 1.5 ? 'critical' : 'warning',
            'Shipment exited authorized geofence corridor',
            `Current position is ${Math.round(distanceM)} m from authorized center (radius ${Math.round(shipment.geofence_radius_m)} m).`,
            {
              distance_m: Math.round(distanceM),
              geofence_radius_m: shipment.geofence_radius_m,
              latitude: point.latitude,
              longitude: point.longitude,
            },
            Math.min(1.0, distanceM / (shipment.geofence_radius_m * 1.8)),
            0.95
          );
        }
      } else if (distanceM < shipment.geofence_radius_m * 0.92) {
        state.counters.geofence = 0;
        resolveCondition('GEOFENCE_DEVIATION');
      }
    }

    // 8. Loss of communication between ESP32-C3 and ESP32-S3
    if (!point.c3_connected) {
      state.counters.c3Loss = (state.counters.c3Loss || 0) + 1;
      if (state.counters.c3Loss >= 2) {
        raiseOrUpdate(
          'C3_DISCONNECTION',
          'connectivity',
          'critical',
          'ESP32-C3 sensor transmitter disconnected',
          'ESP32-S3 gateway reported loss of ESP-NOW packets from the ESP32-C3 container node.',
          {
            c3_connected: false,
            consecutive_misses: state.counters.c3Loss,
          },
          0.95,
          0.98
        );
      }
    } else {
      state.counters.c3Loss = 0;
      resolveCondition('C3_DISCONNECTION');
    }

    // 9. GPS signal loss
    if (!point.gps_valid) {
      state.counters.gpsLoss = (state.counters.gpsLoss || 0) + 1;
      if (state.counters.gpsLoss >= Math.max(1, settings.gps_loss_debounce_samples)) {
        raiseOrUpdate(
          'GPS_SIGNAL_LOSS',
          'connectivity',
          'warning',
          'GPS satellite fix lost',
          `NEO-6M GPS has no valid fix (${point.satellites ?? 0} satellites visible) for ${state.counters.gpsLoss} consecutive readings.`,
          {
            gps_valid: false,
            satellites: point.satellites,
            last_known_lat: state.lastLocation?.lat ?? null,
            last_known_lng: state.lastLocation?.lng ?? null,
          },
          0.72,
          0.9
        );
      }
    } else {
      state.counters.gpsLoss = 0;
      resolveCondition('GPS_SIGNAL_LOSS');
    }

    // 10. Composite Suspected Shipment Tampering / Theft
    // NEVER classify movement alone as theft. Require corroborating tamper + movement/geofence/disturbance indicators.
    state.recentIndicators = state.recentIndicators.filter(
      (ind) => nowMs - ind.at <= this.theftCorrelationWindowMs
    );
    const activeTypes = new Set<AnomalyType>([
      ...state.activeIncidents.keys(),
      ...state.recentIndicators.map((i) => i.type),
    ]);

    const hasUnauthorizedOpen = activeTypes.has('UNAUTHORIZED_OPENING');
    const hasUnexpectedMove = activeTypes.has('UNEXPECTED_MOVEMENT');
    const hasGeofenceBreach = activeTypes.has('GEOFENCE_DEVIATION');
    const hasDisturbance =
      activeTypes.has('SUDDEN_IMPACT') || activeTypes.has('UNUSUAL_ROTATION');

    const theftCorroborations: string[] = [];
    if (hasUnauthorizedOpen) theftCorroborations.push('unauthorized container opening');
    if (hasUnexpectedMove) theftCorroborations.push('unexpected stationary movement');
    if (hasGeofenceBreach) theftCorroborations.push('geofence deviation');
    if (hasDisturbance) theftCorroborations.push('abnormal physical disturbance');

    const isSuspectedTheft =
      (hasUnauthorizedOpen && (hasUnexpectedMove || hasGeofenceBreach || hasDisturbance)) ||
      (hasGeofenceBreach && hasUnexpectedMove && hasDisturbance);

    if (isSuspectedTheft && !authorizedOpeningActive) {
      raiseOrUpdate(
        'SUSPECTED_THEFT',
        'theft',
        'critical',
        'Suspected shipment tampering or theft',
        `Multiple correlated indicators detected within ${this.theftCorrelationWindowMs / 1000}s: ${theftCorroborations.join(' + ')}.`,
        {
          corroborated_indicators: theftCorroborations,
          temperature_c: point.temperature,
          hall: point.hall,
          speed_kmh: point.speed,
          isolation_forest_score: isolationForestScore,
        },
        Math.min(1.0, 0.78 + theftCorroborations.length * 0.07),
        Math.min(0.99, 0.8 + theftCorroborations.length * 0.05)
      );
    } else if (!hasUnauthorizedOpen && !hasGeofenceBreach) {
      resolveCondition('SUSPECTED_THEFT');
    }

    // Append current point to rolling window
    state.window.push(point);
    if (state.window.length > this.maxWindowSize) {
      state.window.shift();
    }

    return {
      triggeredAlerts,
      resolvedAlertIds,
      activeAnomalies: Array.from(state.activeIncidents.keys()),
      statisticalSummary: {
        tempZScore: tempZ !== null ? Number(tempZ.toFixed(2)) : null,
        accelZScore: accelZ !== null ? Number(accelZ.toFixed(2)) : null,
        gyroZScore: gyroZ !== null ? Number(gyroZ.toFixed(2)) : null,
        vibrationRmsG: vibrationRmsG !== null ? Number(vibrationRmsG.toFixed(3)) : null,
        isolationForestScore,
        isolationForestEngine,
      },
    };
  }

  public createS3DisconnectionAlert(
    shipment: Shipment,
    lastLocation: { lat: number; lng: number; at: string } | null,
    reasonDetail: string
  ): AlertRecord {
    const now = new Date().toISOString();
    return {
      id: crypto.randomUUID(),
      event_code: `EVT-${Date.now().toString(36).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`,
      shipment_id: shipment.id,
      source_mode: 'hardware',
      anomaly_type: 'S3_DISCONNECTION',
      category: 'connectivity',
      severity: 'critical',
      title: 'ESP32-S3 gateway disconnected',
      reason: reasonDetail,
      sensor_evidence: {
        medicine_name: shipment.medicine?.name || shipment.product_name,
        batch_number: shipment.medicine?.batch_number || shipment.batch_number,
        measured_value: 'USB Serial Disconnected',
        configured_limit: 'Active 115200 baud gateway stream',
        device_id: shipment.device_id,
      },
      anomaly_score: 0.96,
      confidence: 0.99,
      latitude: lastLocation?.lat ?? null,
      longitude: lastLocation?.lng ?? null,
      location_is_live: false,
      detected_at: now,
      resolved_at: null,
      acknowledged: false,
      acknowledged_by: null,
      acknowledged_at: null,
      acknowledgment_note: null,
    };
  }

  private runIsolationForest(
    history: TelemetryPoint[],
    current: TelemetryPoint
  ): { score: number | null; engine: string | null } {
    try {
      const features = history
        .filter(
          (p) =>
            p.temperature !== null &&
            p.accel_magnitude !== null &&
            p.gyro_magnitude !== null
        )
        .map((p) => [
          p.temperature as number,
          p.accel_magnitude as number,
          p.gyro_magnitude as number,
          p.speed ?? 0,
        ]);

      if (
        features.length < 12 ||
        current.temperature === null ||
        current.accel_magnitude === null ||
        current.gyro_magnitude === null
      ) {
        return { score: null, engine: null };
      }

      const scriptPath = path.join(__dirname, 'isolation_forest.py');
      const result = spawnSync(env.pythonBin, [scriptPath], {
        input: JSON.stringify({
          features,
          current: [
            current.temperature,
            current.accel_magnitude,
            current.gyro_magnitude,
            current.speed ?? 0,
          ],
        }),
        encoding: 'utf-8',
        timeout: 1500,
      });

      if (result.status !== 0 || !result.stdout) {
        return { score: null, engine: null };
      }

      const parsed = JSON.parse(result.stdout) as {
        anomaly_score?: number;
        engine?: string;
      };
      return {
        score: typeof parsed.anomaly_score === 'number' ? parsed.anomaly_score : null,
        engine: parsed.engine ?? null,
      };
    } catch {
      return { score: null, engine: null };
    }
  }
}

