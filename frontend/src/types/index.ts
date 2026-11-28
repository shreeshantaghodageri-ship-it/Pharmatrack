export type DataMode = 'hardware' | 'simulation';

export type UserRole = 'admin' | 'manufacturer' | 'retailer';

export type NavTab =
  | 'dashboard'
  | 'manufacturer'
  | 'medicines'
  | 'shipments'
  | 'analytics'
  | 'gps'
  | 'security'
  | 'alerts'
  | 'notifications'
  | 'contacts'
  | 'device'
  | 'settings';

export type ShipmentStatus =
  | 'preparing'
  | 'ready_for_dispatch'
  | 'in_transit'
  | 'warning'
  | 'critical_anomaly'
  | 'delivered'
  | 'under_inspection'
  | 'planned'
  | 'stationary'
  | 'archived';

export type AlertSeverity = 'info' | 'warning' | 'critical';

export type AlertCategory =
  | 'temperature'
  | 'tamper'
  | 'impact'
  | 'movement'
  | 'geofence'
  | 'connectivity'
  | 'theft';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  company_name: string;
  linked_contact_id: string | null;
}

export interface UserAccount extends AuthUser {
  active: boolean;
  created_at: string;
}

export interface TelemetryPoint {
  id?: number;
  shipment_id: string;
  device_id: string;
  source_mode: DataMode;
  counter: number | null;
  recorded_at: string;
  temperature: number | null;
  tempOK: boolean;
  ax: number | null;
  ay: number | null;
  az: number | null;
  accel_magnitude: number | null;
  gx: number | null;
  gy: number | null;
  gz: number | null;
  gyro_magnitude: number | null;
  mpuOK: boolean;
  hall: number | null;
  container_open: boolean | null;
  c3_connected: boolean;
  s3_connected?: boolean;
  latitude: number | null;
  longitude: number | null;
  gps_valid: boolean;
  satellites: number | null;
  altitude: number | null;
  speed: number | null;
  gps_age_ms: number | null;
  last_known_latitude?: number | null;
  last_known_longitude?: number | null;
  last_known_location_at?: string | null;
  raw_payload?: string | null;
}

export interface DetectionSummary {
  activeAnomalies: string[];
  statisticalSummary: {
    tempZScore: number | null;
    accelZScore: number | null;
    gyroZScore: number | null;
    vibrationRmsG: number | null;
    isolationForestScore: number | null;
    isolationForestEngine: string | null;
  };
}

export interface MedicineStorageRequirements {
  medicine_id: string;
  min_temp_c: number;
  max_temp_c: number;
  max_excursion_minutes: number;
  max_impact_g: number;
  max_vibration_rms_g: number;
  max_gyro_dps: number;
  special_handling: string;
  cold_chain_required: boolean;
  authorized_opening_req: string;
  transport_restrictions: string;
  unmonitored_requirements: string;
  reference_doc_name: string;
  validated_by_manufacturer: boolean;
  validated_at: string | null;
  updated_at: string;
}

export interface Medicine {
  id: string;
  medicine_code: string;
  name: string;
  generic_name: string;
  brand_name: string;
  manufacturer_user_id: string | null;
  manufacturer_name: string;
  category: string;
  dosage_form: string;
  strength: string;
  batch_number: string;
  manufacturing_date: string;
  expiry_date: string;
  quantity: number;
  unit: string;
  description: string;
  packaging_info: string;
  photo_data_url: string | null;
  document_name: string | null;
  document_mime: string | null;
  has_document: boolean;
  is_example: boolean;
  storage: MedicineStorageRequirements;
  created_at: string;
  updated_at: string;
}

export interface Shipment {
  id: string;
  code: string;
  medicine_id: string | null;
  medicine?: Medicine | null;
  product_name: string;
  batch_number: string;
  quantity: number;
  unit: string;
  manufacturer_id: string | null;
  retailer_id: string | null;
  manufacturer_user_id: string | null;
  retailer_user_id: string | null;
  manufacturer_name?: string;
  retailer_name?: string;
  assigned_contact_ids?: string[];
  source: string;
  destination: string;
  dest_lat: number | null;
  dest_lng: number | null;
  geofence_center_lat: number | null;
  geofence_center_lng: number | null;
  geofence_radius_m: number;
  authorized_route: string;
  special_instructions: string;
  container_security_status: string;
  is_active: boolean;
  dispatch_time: string | null;
  expected_delivery_time: string | null;
  min_temp: number;
  max_temp: number;
  status: ShipmentStatus;
  device_id: string;
  authorized_opening: boolean;
  authorized_opening_until: string | null;
  hall_closed_value: 0 | 1;
  retailer_acknowledged: boolean;
  retailer_acknowledged_at: string | null;
  retailer_acknowledged_by: string | null;
  retailer_receipt_note: string | null;
  created_at: string;
  updated_at: string;
}

export interface Contact {
  id: string;
  role: 'manufacturer' | 'retailer';
  name: string;
  company_name: string;
  contact_person: string;
  country_code: string;
  phone_number: string;
  full_phone: string;
  email: string;
  notify_sms: boolean;
  notify_email: boolean;
  enabled: boolean;
  consent_given: boolean;
  consent_at: string | null;
  is_placeholder: boolean;
  alert_categories: AlertCategory[];
  severity_preferences: AlertSeverity[];
  assigned_shipment_ids: string[];
  created_by_user_id: string | null;
  created_at: string;
  updated_at: string;
}

export type NotificationDeliveryStatus =
  | 'pending'
  | 'submitted'
  | 'delivered'
  | 'failed'
  | 'skipped_settings'
  | 'skipped_cooldown'
  | 'skipped_simulation';

export interface NotificationLogRecord {
  id: string;
  alert_id: string | null;
  shipment_id: string;
  shipment_code?: string;
  medicine_name: string;
  batch_number: string;
  anomaly_type: string;
  severity: AlertSeverity | '';
  source_mode?: DataMode;
  contact_id: string | null;
  recipient_name: string;
  recipient_role: string;
  channel: 'sms' | 'email' | 'in_app';
  destination: string;
  message_body: string;
  status: NotificationDeliveryStatus;
  attempts: number;
  retry_count: number;
  provider_message_id: string | null;
  error_message: string | null;
  created_at: string;
}

export interface AlertRecord {
  id: string;
  event_code: string;
  shipment_id: string;
  shipment_code?: string;
  source_mode: DataMode;
  anomaly_type: string;
  category: AlertCategory;
  severity: AlertSeverity;
  title: string;
  reason: string;
  sensor_evidence: Record<string, unknown>;
  anomaly_score: number | null;
  confidence: number | null;
  latitude: number | null;
  longitude: number | null;
  location_is_live: boolean;
  detected_at: string;
  resolved_at: string | null;
  acknowledged: boolean;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  acknowledgment_note: string | null;
  notifications?: NotificationLogRecord[];
}

export interface SerialPortInfo {
  path: string;
  manufacturer?: string;
  serialNumber?: string;
  friendlyName?: string;
}

export interface SerialStatus {
  connected: boolean;
  port: string | null;
  baudRate: number;
  autoReconnect: boolean;
  reconnecting: boolean;
  lastError: string | null;
  lastPacketAt: string | null;
  validPackets: number;
  invalidLines: number;
  detectedFormat: 'json' | 'legacy' | 'none';
}

export interface SerialRawLog {
  id: number;
  timestamp: string;
  line: string;
  parsed: boolean;
  format?: string;
}

export interface SystemSettings {
  hall_closed_value: 0 | 1;
  temp_hysteresis_c: number;
  temp_debounce_samples: number;
  impact_threshold_g: number;
  vibration_rms_threshold_g: number;
  gyro_threshold_dps: number;
  stationary_speed_threshold_kmh: number;
  c3_timeout_ms: number;
  gps_loss_debounce_samples: number;
  opening_debounce_samples: number;
  notification_cooldown_sec: number;
  serial_auto_reconnect: boolean;
  use_isolation_forest: boolean;
  default_geofence_radius_m: number;
  auto_notifications_enabled: boolean;
  sms_notifications_enabled: boolean;
  email_notifications_enabled: boolean;
  suppress_external_notifications: boolean;
  notify_on_warning: boolean;
  notify_on_critical: boolean;
}

export interface AuditLogRecord {
  id: string;
  actor_user_id: string | null;
  actor_email: string;
  actor_role: string;
  action: string;
  entity_type: string;
  entity_id: string;
  details: Record<string, unknown>;
  created_at: string;
}

export type SimulationScenario =
  | 'normal'
  | 'temp_excursion'
  | 'container_open'
  | 'sudden_impact'
  | 'excessive_vibration'
  | 'gps_loss'
  | 'sensor_disconnect'
  | 'suspected_theft';

export interface SimulationState {
  active: boolean;
  scenario: SimulationScenario;
  ticksInScenario: number;
  deviceId: string;
  shipmentId: string;
  counter: number;
}
