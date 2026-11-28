import type { ParsedSensorPacket } from '../types/index.ts';

export interface ParserOptions {
  hallClosedValue?: 0 | 1;
  defaultDeviceId?: string;
}

function toFiniteNumber(value: unknown): number | null {
  if (
    value === null ||
    value === undefined ||
    value === '' ||
    value === 'null' ||
    value === 'N/A' ||
    value === 'NaN' ||
    value === 'nan'
  ) {
    return null;
  }
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : null;
}

function toBoolean(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (
      normalized === 'true' ||
      normalized === '1' ||
      normalized === 'ok' ||
      normalized === 'valid' ||
      normalized === 'yes' ||
      normalized === 'connected'
    ) {
      return true;
    }
    if (
      normalized === 'false' ||
      normalized === '0' ||
      normalized === 'fail' ||
      normalized === 'invalid' ||
      normalized === 'no' ||
      normalized === 'disconnected'
    ) {
      return false;
    }
  }
  return fallback;
}

function isValidCoordinatePair(lat: number | null, lng: number | null, gpsValid: boolean): boolean {
  if (!gpsValid || lat === null || lng === null) return false;
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return false; // Never accept (0, 0)
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  return true;
}

function computeMagnitude3D(x: number | null, y: number | null, z: number | null): number | null {
  if (x === null || y === null || z === null) return null;
  return Number(Math.sqrt(x * x + y * y + z * z).toFixed(4));
}

function sanitizeMeasurement(val: number | null, min: number, max: number): number | null {
  if (val === null) return null;
  if (val < min || val > max) return null;
  return val;
}

export function normalizeRawPacket(
  raw: Record<string, unknown>,
  format: 'json' | 'legacy' | 'simulation',
  options: ParserOptions = {},
  rawLine?: string
): ParsedSensorPacket | null {
  const hallClosedValue = options.hallClosedValue ?? 0;
  const deviceId =
    typeof raw.device_id === 'string' && raw.device_id.trim().length > 0
      ? raw.device_id.trim()
      : options.defaultDeviceId || 'PT-001';

  const hasAnyC3Field =
    raw.counter !== undefined ||
    raw.temperature !== undefined ||
    raw.hall !== undefined ||
    raw.ax !== undefined ||
    raw.gx !== undefined;
  const c3Connected =
    raw.c3_connected !== undefined
      ? toBoolean(raw.c3_connected, true)
      : format === 'legacy'
        ? hasAnyC3Field
        : true;

  const tempFlag =
    raw.tempOK !== undefined
      ? toBoolean(raw.tempOK, raw.temperature !== null && raw.temperature !== undefined)
      : raw.temperature !== null && raw.temperature !== undefined;
  const mpuFlag =
    raw.mpuOK !== undefined
      ? toBoolean(raw.mpuOK, raw.ax !== null && raw.ax !== undefined)
      : raw.ax !== null && raw.ax !== undefined;

  const tempOK = c3Connected && tempFlag;
  const mpuOK = c3Connected && mpuFlag;

  // DS18B20 error sentinel (-127C) must never pass as valid
  let temperature = tempOK ? sanitizeMeasurement(toFiniteNumber(raw.temperature), -55, 125) : null;
  if (temperature !== null && Math.abs(temperature - -127) < 0.01) {
    temperature = null;
  }

  const ax = mpuOK ? sanitizeMeasurement(toFiniteNumber(raw.ax), -32, 32) : null;
  const ay = mpuOK ? sanitizeMeasurement(toFiniteNumber(raw.ay), -32, 32) : null;
  const az = mpuOK ? sanitizeMeasurement(toFiniteNumber(raw.az), -32, 32) : null;
  const accelMagnitude = computeMagnitude3D(ax, ay, az);

  const gx = mpuOK ? sanitizeMeasurement(toFiniteNumber(raw.gx), -2500, 2500) : null;
  const gy = mpuOK ? sanitizeMeasurement(toFiniteNumber(raw.gy), -2500, 2500) : null;
  const gz = mpuOK ? sanitizeMeasurement(toFiniteNumber(raw.gz), -2500, 2500) : null;
  const gyroMagnitude = computeMagnitude3D(gx, gy, gz);

  let hall: number | null = c3Connected ? toFiniteNumber(raw.hall) : null;
  if (hall !== null && hall !== 0 && hall !== 1) {
    hall = hall > 0.5 ? 1 : 0;
  }
  const containerOpen = hall === null ? null : hall !== hallClosedValue;

  const rawLat = toFiniteNumber(raw.latitude ?? raw.lat);
  const rawLng = toFiniteNumber(raw.longitude ?? raw.lng ?? raw.lon);
  const rawGpsValid =
    raw.gps_valid !== undefined
      ? toBoolean(raw.gps_valid, false)
      : rawLat !== null && rawLng !== null;
  const gpsValid = isValidCoordinatePair(rawLat, rawLng, rawGpsValid);

  const latitude = gpsValid ? rawLat : null;
  const longitude = gpsValid ? rawLng : null;
  const satellites = toFiniteNumber(raw.satellites ?? raw.sats);
  const altitude = gpsValid ? toFiniteNumber(raw.altitude ?? raw.alt) : null;
  const speed = gpsValid ? sanitizeMeasurement(toFiniteNumber(raw.speed), 0, 400) : null;
  const gpsAgeMs = toFiniteNumber(raw.gps_age_ms);
  const counter = toFiniteNumber(raw.counter);

  return {
    device_id: deviceId,
    counter: counter !== null ? Math.trunc(counter) : null,
    temperature,
    tempOK: tempOK && temperature !== null,
    ax,
    ay,
    az,
    accel_magnitude: accelMagnitude,
    gx,
    gy,
    gz,
    gyro_magnitude: gyroMagnitude,
    mpuOK: mpuOK && ax !== null && ay !== null && az !== null,
    hall,
    container_open: containerOpen,
    c3_connected: c3Connected,
    latitude,
    longitude,
    gps_valid: gpsValid,
    satellites: satellites !== null ? Math.max(0, Math.trunc(satellites)) : null,
    altitude,
    speed,
    gps_age_ms: gpsAgeMs !== null ? Math.max(0, Math.trunc(gpsAgeMs)) : null,
    recorded_at:
      typeof raw.recorded_at === 'string' && !Number.isNaN(Date.parse(raw.recorded_at))
        ? new Date(raw.recorded_at).toISOString()
        : new Date().toISOString(),
    format,
    raw_payload: rawLine,
  };
}

/**
 * Stateful parser supporting both newline-delimited JSON packets
 * and multi-line or single-line human-readable ESP32-S3 serial output.
 */
export class SerialPacketParser {
  private legacyBuffer: Record<string, unknown> = {};
  private legacyRawLines: string[] = [];
  private options: ParserOptions;

  constructor(options: ParserOptions = {}) {
    this.options = options;
  }

  public updateOptions(options: ParserOptions): void {
    this.options = { ...this.options, ...options };
  }

  public hasPendingLegacyBlock(): boolean {
    return Object.keys(this.legacyBuffer).length > 0;
  }

  public flush(): ParsedSensorPacket | null {
    if (Object.keys(this.legacyBuffer).length < 2) {
      this.legacyBuffer = {};
      this.legacyRawLines = [];
      return null;
    }
    const snapshot = { ...this.legacyBuffer };
    const rawBlock = this.legacyRawLines.join('\n');
    this.legacyBuffer = {};
    this.legacyRawLines = [];
    return normalizeRawPacket(snapshot, 'legacy', this.options, rawBlock);
  }

  public parseLine(line: string): ParsedSensorPacket | null {
    const trimmed = line.trim();

    // Blank line terminates an active multi-line block
    if (!trimmed) {
      return this.flush();
    }

    // 1. Recommended newline-delimited JSON format (also accepts JSON preceded by serial log timestamp if any)
    const jsonStart = trimmed.indexOf('{');
    const jsonEnd = trimmed.lastIndexOf('}');
    if (jsonStart === 0 && jsonEnd === trimmed.length - 1) {
      try {
        const parsed = JSON.parse(trimmed) as Record<string, unknown>;
        if (typeof parsed === 'object' && parsed !== null && !('error' in parsed && Object.keys(parsed).length === 1)) {
          this.legacyBuffer = {};
          this.legacyRawLines = [];
          return normalizeRawPacket(parsed, 'json', this.options, trimmed);
        }
      } catch {
        return null;
      }
    }

    // 2. Human-readable single-line or multi-line serial output
    const isFooterSeparator = /^[-=]{3,}$/.test(trimmed);
    if (isFooterSeparator) {
      // If buffer already has fields, flush it; otherwise it's a top header separator
      if (Object.keys(this.legacyBuffer).length >= 2) {
        this.legacyRawLines.push(trimmed);
        return this.flush();
      }
      return null;
    }

    const extracted = this.extractLegacyFields(trimmed);
    const extractedKeys = Object.keys(extracted);

    // Check if a complete packet fits on one single line
    const isSingleLineComplete =
      (extracted.temperature !== undefined || extracted.c3_connected === false) &&
      (extracted.hall !== undefined || extracted.ax !== undefined || extracted.gps_valid !== undefined);

    if (isSingleLineComplete && Object.keys(this.legacyBuffer).length === 0) {
      return normalizeRawPacket(extracted, 'legacy', this.options, trimmed);
    }

    // Detect start of a new multi-line packet (header line or repeated primary field)
    const isPacketHeader = /^[-=*\s]*(?:packet|pkt|frame|esp32)/i.test(trimmed) && extractedKeys.length <= 1;
    const isRepeatedKey =
      (extracted.counter !== undefined && this.legacyBuffer.counter !== undefined) ||
      (extracted.temperature !== undefined && this.legacyBuffer.temperature !== undefined);

    let completedPacket: ParsedSensorPacket | null = null;
    if ((isPacketHeader || isRepeatedKey) && Object.keys(this.legacyBuffer).length >= 2) {
      completedPacket = this.flush();
    }

    if (extractedKeys.length > 0) {
      Object.assign(this.legacyBuffer, extracted);
      this.legacyRawLines.push(trimmed);
    } else if (this.legacyRawLines.length > 0) {
      this.legacyRawLines.push(trimmed);
    }

    return completedPacket;
  }

  private extractLegacyFields(line: string): Record<string, unknown> {
    const out: Record<string, unknown> = {};

    const deviceMatch = line.match(/(?:device(?:_id)?|node_id)\s*[:=]\s*([A-Za-z0-9_-]+)/i);
    if (deviceMatch) out.device_id = deviceMatch[1];

    const counterMatch = line.match(/(?:counter|pkt|packet)\s*(?:number|no\.?|id)?\s*[:=#]\s*(\d+)/i);
    if (counterMatch) out.counter = Number(counterMatch[1]);

    // Temperature & tempOK
    const tempOkMatch = line.match(/\btemp(?:erature)?_?(?:ok|valid|status)\s*[:=]\s*(true|false|ok|fail|valid|invalid|0|1)/i);
    if (tempOkMatch) {
      out.tempOK = toBoolean(tempOkMatch[1], false);
      if (out.tempOK === false) out.temperature = null;
    }

    if (/ds18b20\s*[:=]\s*(?:error|fail|disconnected|n\/a|invalid)/i.test(line) ||
        /temp(?:erature)?\s*[:=]\s*(?:n\/a|null|err(?:or)?|invalid|disconnected|nan|--)/i.test(line)) {
      out.temperature = null;
      out.tempOK = false;
    } else {
      const tempMatch = line.match(/(?:ds18b20\s+)?temp(?:erature)?(?:\s*\([^)]*\))?\s*[:=]\s*(-?\d+(?:\.\d+)?)/i);
      if (tempMatch) {
        const val = Number(tempMatch[1]);
        out.temperature = val;
        if (out.tempOK === undefined) out.tempOK = Math.abs(val - -127) > 0.01;
      }
    }

    // Hall effect sensor
    const hallNumMatch = line.match(/hall(?:\s*sensor)?\s*[:=]\s*(0|1)\b/i);
    if (hallNumMatch) {
      out.hall = Number(hallNumMatch[1]);
    } else if (/hall(?:\s*sensor)?\s*[:=]\s*(?:magnet\s*detected|closed|present|0)\b/i.test(line) ||
               /\bmagnet\s*[:=]\s*(?:detected|present|yes|closed|0)\b/i.test(line)) {
      out.hall = 0;
    } else if (/hall(?:\s*sensor)?\s*[:=]\s*(?:no\s*magnet|not\s*detected|open|absent|none|1)\b/i.test(line) ||
               /\bmagnet\s*[:=]\s*(?:absent|none|no|not\s*detected|open|1)\b/i.test(line)) {
      out.hall = 1;
    } else if (/hall(?:\s*sensor)?\s*[:=]\s*(?:n\/a|null|invalid|disconnected)/i.test(line)) {
      out.hall = null;
    }

    // MPU6500 OK flag
    const mpuOkMatch = line.match(/\bmpu(?:6500)?_?(?:ok|valid|status)?\s*[:=]\s*(true|false|ok|fail|valid|invalid|disconnected|0|1)/i);
    if (mpuOkMatch) {
      out.mpuOK = toBoolean(mpuOkMatch[1], false);
      if (out.mpuOK === false) {
        out.ax = null;
        out.ay = null;
        out.az = null;
        out.gx = null;
        out.gy = null;
        out.gz = null;
      }
    }

    // Accelerometer (supports "Accel X: 0.00 g", "Accel: 0.02, 0.01, 0.98", "Accel: X=0.02 Y=0.01 Z=0.98", or "AX: 0.02")
    const accelSingleAxis = line.match(/\baccel(?:erometer)?[\s_]*([xyz])\s*[:=]\s*(-?\d+(?:\.\d+)?)/i);
    const accelLabeled = line.match(
      /accel(?:erometer)?(?:\s*\([^)]*\))?\s*[:=]\s*x\s*[:=]\s*(-?\d+(?:\.\d+)?)\s*[,;\s]+y\s*[:=]\s*(-?\d+(?:\.\d+)?)\s*[,;\s]+z\s*[:=]\s*(-?\d+(?:\.\d+)?)/i
    );
    const accelTriple = line.match(
      /accel(?:erometer)?(?:\s*\([^)]*\))?\s*[:=]\s*\(?\s*(-?\d+(?:\.\d+)?)\s*[,\s]+(-?\d+(?:\.\d+)?)\s*[,\s]+(-?\d+(?:\.\d+)?)\s*\)?/i
    );
    if (accelSingleAxis) {
      const axis = accelSingleAxis[1].toLowerCase();
      out[`a${axis}`] = Number(accelSingleAxis[2]);
      if (out.mpuOK === undefined) out.mpuOK = true;
    } else if (accelLabeled) {
      out.ax = Number(accelLabeled[1]);
      out.ay = Number(accelLabeled[2]);
      out.az = Number(accelLabeled[3]);
      if (out.mpuOK === undefined) out.mpuOK = true;
    } else if (accelTriple) {
      out.ax = Number(accelTriple[1]);
      out.ay = Number(accelTriple[2]);
      out.az = Number(accelTriple[3]);
      if (out.mpuOK === undefined) out.mpuOK = true;
    } else {
      const axM = line.match(/\bax\s*[:=]\s*(-?\d+(?:\.\d+)?)/i);
      const ayM = line.match(/\bay\s*[:=]\s*(-?\d+(?:\.\d+)?)/i);
      const azM = line.match(/\baz\s*[:=]\s*(-?\d+(?:\.\d+)?)/i);
      if (axM) out.ax = Number(axM[1]);
      if (ayM) out.ay = Number(ayM[1]);
      if (azM) out.az = Number(azM[1]);
      if (axM && ayM && azM && out.mpuOK === undefined) out.mpuOK = true;
    }

    // Gyroscope (supports "Gyro X: -3.04 deg/s", "Gyro: 0.12, 0.08, 0.03", "Gyro: X=.. Y=.. Z=..", or "GX: ..")
    const gyroSingleAxis = line.match(/\bgyro(?:scope)?[\s_]*([xyz])\s*[:=]\s*(-?\d+(?:\.\d+)?)/i);
    const gyroLabeled = line.match(
      /gyro(?:scope)?(?:\s*\([^)]*\))?\s*[:=]\s*x\s*[:=]\s*(-?\d+(?:\.\d+)?)\s*[,;\s]+y\s*[:=]\s*(-?\d+(?:\.\d+)?)\s*[,;\s]+z\s*[:=]\s*(-?\d+(?:\.\d+)?)/i
    );
    const gyroTriple = line.match(
      /gyro(?:scope)?(?:\s*\([^)]*\))?\s*[:=]\s*\(?\s*(-?\d+(?:\.\d+)?)\s*[,\s]+(-?\d+(?:\.\d+)?)\s*[,\s]+(-?\d+(?:\.\d+)?)\s*\)?/i
    );
    if (gyroSingleAxis) {
      const axis = gyroSingleAxis[1].toLowerCase();
      out[`g${axis}`] = Number(gyroSingleAxis[2]);
      if (out.mpuOK === undefined) out.mpuOK = true;
    } else if (gyroLabeled) {
      out.gx = Number(gyroLabeled[1]);
      out.gy = Number(gyroLabeled[2]);
      out.gz = Number(gyroLabeled[3]);
      if (out.mpuOK === undefined) out.mpuOK = true;
    } else if (gyroTriple) {
      out.gx = Number(gyroTriple[1]);
      out.gy = Number(gyroTriple[2]);
      out.gz = Number(gyroTriple[3]);
      if (out.mpuOK === undefined) out.mpuOK = true;
    } else {
      const gxM = line.match(/\bgx\s*[:=]\s*(-?\d+(?:\.\d+)?)/i);
      const gyM = line.match(/\bgy\s*[:=]\s*(-?\d+(?:\.\d+)?)/i);
      const gzM = line.match(/\bgz\s*[:=]\s*(-?\d+(?:\.\d+)?)/i);
      if (gxM) out.gx = Number(gxM[1]);
      if (gyM) out.gy = Number(gyM[1]);
      if (gzM) out.gz = Number(gzM[1]);
      if (gxM && gyM && gzM && out.mpuOK === undefined) out.mpuOK = true;
    }

    // GPS Valid flag
    const gpsValidFlag = line.match(/\bgps_?(?:valid|fix|status)\s*[:=]\s*(true|false|valid|invalid|no\s*fix|yes|no|0|1)/i);
    if (gpsValidFlag) {
      const v = gpsValidFlag[1].toLowerCase().replace(/\s+/g, '');
      out.gps_valid = v === 'true' || v === 'valid' || v === 'yes' || v === '1';
    }

    const gpsPair = line.match(/gps\s*[:=]\s*\(?\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)?/i);
    if (gpsPair) {
      out.latitude = Number(gpsPair[1]);
      out.longitude = Number(gpsPair[2]);
      if (out.gps_valid === undefined) out.gps_valid = true;
    } else {
      const latM = line.match(/\blat(?:itude)?\s*[:=]\s*(-?\d+(?:\.\d+)?)/i);
      const lngM = line.match(/\b(?:lon|lng|longitude)\s*[:=]\s*(-?\d+(?:\.\d+)?)/i);
      if (latM) out.latitude = Number(latM[1]);
      if (lngM) out.longitude = Number(lngM[1]);
      if (latM && lngM && out.gps_valid === undefined) {
        out.gps_valid = true;
      } else if (/gps\s*[:=]\s*(?:invalid|no\s*fix|unavailable|none|n\/a)/i.test(line)) {
        out.gps_valid = false;
      }
    }

    const satsM = line.match(/\b(?:sats|satellites)\s*[:=]\s*(\d+)/i);
    if (satsM) out.satellites = Number(satsM[1]);

    const altM = line.match(/\balt(?:itude)?\s*[:=]\s*(-?\d+(?:\.\d+)?)/i);
    if (altM) out.altitude = Number(altM[1]);

    const speedM = line.match(/\bspeed\s*[:=]\s*(-?\d+(?:\.\d+)?)/i);
    if (speedM) out.speed = Number(speedM[1]);

    const ageM = line.match(/\bgps_?age(?:_ms)?\s*[:=]\s*(\d+)/i);
    if (ageM) out.gps_age_ms = Number(ageM[1]);

    // C3 connectivity
    if (/\b(?:esp32-?)?c3\b.*?(?:timeout|disconnected|lost|offline)/i.test(line) ||
        /no\s+esp-?now\s+packet/i.test(line)) {
      out.c3_connected = false;
    } else {
      const c3M = line.match(/(?:esp32-?)?c3(?:_connected|_status|_link)?\s*[:=]\s*(true|false|ok|connected|disconnected|0|1)/i);
      if (c3M) {
        out.c3_connected = toBoolean(c3M[1], false);
      }
    }

    return out;
  }
}
