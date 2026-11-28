import crypto from 'node:crypto';
import twilio from 'twilio';
import nodemailer from 'nodemailer';
import { env, formatIST } from '../config/env.ts';
import type { PharmaDatabase } from '../db/database.ts';
import type {
  AlertRecord,
  AlertSeverity,
  Contact,
  DataMode,
  NotificationDeliveryStatus,
  NotificationLogRecord,
  Shipment,
  SystemSettings,
  TelemetryPoint,
} from '../types/index.ts';

export interface ProviderDispatchResult {
  status: 'submitted' | 'delivered' | 'failed';
  attempts: number;
  retryCount: number;
  providerMessageId: string | null;
  errorMessage: string | null;
}

export interface NotificationProviderStatus {
  smsProvider: string;
  smsConfigured: boolean;
  emailProvider: string;
  emailConfigured: boolean;
}

export function getProviderStatus(): NotificationProviderStatus {
  const smsConfigured =
    (env.smsProvider === 'twilio' &&
      Boolean(env.twilioAccountSid && env.twilioAuthToken && env.twilioFromNumber)) ||
    (env.smsProvider === 'webhook' && Boolean(env.smsWebhookUrl)) ||
    env.smsProvider === 'mock';

  const emailConfigured =
    (env.emailProvider === 'smtp' && Boolean(env.smtpHost)) || env.emailProvider === 'mock';

  return {
    smsProvider: env.smsProvider,
    smsConfigured,
    emailProvider: env.emailProvider,
    emailConfigured,
  };
}

export function formatEmergencySms(
  alert: AlertRecord,
  shipment: Shipment,
  telemetry: TelemetryPoint | null
): string {
  const severityLabel =
    alert.severity === 'critical'
      ? 'CRITICAL ALERT'
      : alert.severity === 'warning'
        ? 'WARNING'
        : 'NOTICE';

  const medicineName = shipment.medicine?.name || shipment.product_name;
  const batchNumber = shipment.medicine?.batch_number || shipment.batch_number;

  const evidence = alert.sensor_evidence || {};
  const measuredVal =
    typeof evidence.measured_value === 'string'
      ? evidence.measured_value
      : telemetry?.temperature !== null && telemetry?.temperature !== undefined
        ? `${telemetry.temperature.toFixed(2)}°C`
        : 'Unavailable';

  const configuredLimit =
    typeof evidence.configured_limit === 'string'
      ? evidence.configured_limit
      : `${shipment.min_temp.toFixed(1)}–${shipment.max_temp.toFixed(1)}°C`;

  const containerStatus =
    typeof evidence.container_security_status === 'string'
      ? evidence.container_security_status
      : shipment.container_security_status || 'Unknown';

  const hasCoords = alert.latitude !== null && alert.longitude !== null;
  const locationLine = hasCoords
    ? `Location (${alert.location_is_live ? 'Live' : 'Last Known'}): https://maps.google.com/?q=${alert.latitude!.toFixed(6)},${alert.longitude!.toFixed(6)}`
    : 'Location: GPS Unavailable';

  const recommendation =
    alert.severity === 'critical'
      ? 'Please inspect shipment conditions immediately.'
      : 'Please verify shipment telemetry and handling status.';

  return [
    `PHARMA TRECK — ${severityLabel}`,
    `Shipment: ${shipment.code}\nMedicine: ${medicineName}\nBatch: ${batchNumber}`,
    `Event: ${alert.title} (${alert.anomaly_type})\nMeasured value: ${measuredVal}\nConfigured limit: ${configuredLimit}\nContainer status: ${containerStatus}`,
    `${locationLine}\nTime: ${formatIST(alert.detected_at)}`,
    recommendation,
  ].join('\n\n');
}

export class NotificationService {
  private db: PharmaDatabase;
  private cooldownMap = new Map<string, number>();

  constructor(db: PharmaDatabase) {
    this.db = db;
  }

  public resetCooldowns(): void {
    this.cooldownMap.clear();
  }

  public isDuplicateOrCoolingDown(
    shipmentId: string,
    anomalyType: string,
    cooldownSec: number,
    nowMs = Date.now()
  ): boolean {
    const key = `${shipmentId}:${anomalyType}`;
    const lastSent = this.cooldownMap.get(key);
    if (lastSent && nowMs - lastSent < cooldownSec * 1000) {
      return true;
    }
    return false;
  }

  public markNotified(shipmentId: string, anomalyType: string, nowMs = Date.now()): void {
    this.cooldownMap.set(`${shipmentId}:${anomalyType}`, nowMs);
  }

  public async processAlertNotifications(
    alert: AlertRecord,
    shipment: Shipment,
    telemetry: TelemetryPoint | null,
    settingsInput?: SystemSettings | number,
    onInApp?: (payload: { alert: AlertRecord; log: NotificationLogRecord }) => void,
    overrideSuppressExternal?: boolean
  ): Promise<NotificationLogRecord[]> {
    const settings: SystemSettings =
      typeof settingsInput === 'number'
        ? { ...this.db.getSettings(), notification_cooldown_sec: settingsInput }
        : settingsInput || this.db.getSettings();

    const suppressExternal =
      overrideSuppressExternal !== undefined
        ? overrideSuppressExternal
        : settings.suppress_external_notifications;

    const logs: NotificationLogRecord[] = [];
    const medicineName = shipment.medicine?.name || shipment.product_name;
    const batchNumber = shipment.medicine?.batch_number || shipment.batch_number;
    const messageBody = formatEmergencySms(alert, shipment, telemetry);

    // Always create an in-app notification record
    const inAppLog = this.insertLog({
      alert_id: alert.id,
      shipment_id: shipment.id,
      medicine_name: medicineName,
      batch_number: batchNumber,
      anomaly_type: alert.anomaly_type,
      severity: alert.severity,
      source_mode: alert.source_mode,
      contact_id: null,
      recipient_name: 'Operations Console',
      recipient_role: 'operator',
      channel: 'in_app',
      destination: 'dashboard',
      message_body: messageBody,
      status: 'delivered',
      attempts: 1,
      retry_count: 0,
      provider_message_id: null,
      error_message: null,
    });
    logs.push(inAppLog);
    if (onInApp) {
      onInApp({ alert, log: inAppLog });
    }

    // Severity notification policy
    const severityAllowed =
      (alert.severity === 'critical' && settings.notify_on_critical) ||
      (alert.severity === 'warning' && settings.notify_on_warning);

    if (!severityAllowed) {
      return logs;
    }

    const contacts = this.getEligibleShipmentContacts(shipment, alert);
    if (contacts.length === 0) {
      return logs;
    }

    const nowMs = Date.now();
    const isCoolingDown = this.isDuplicateOrCoolingDown(
      shipment.id,
      alert.anomaly_type,
      settings.notification_cooldown_sec,
      nowMs
    );

    const canSendLiveExternal =
      alert.source_mode === 'hardware' &&
      settings.auto_notifications_enabled &&
      !suppressExternal &&
      !isCoolingDown;

    if (canSendLiveExternal) {
      this.markNotified(shipment.id, alert.anomaly_type, nowMs);
    }

    for (const contact of contacts) {
      const skipReason = this.getExternalSkipReason(
        alert,
        contact,
        settings,
        suppressExternal,
        isCoolingDown
      );

      // SMS channel
      if (contact.notify_sms) {
        if (skipReason) {
          logs.push(
            this.insertLog({
              alert_id: alert.id,
              shipment_id: shipment.id,
              medicine_name: medicineName,
              batch_number: batchNumber,
              anomaly_type: alert.anomaly_type,
              severity: alert.severity,
              source_mode: alert.source_mode,
              contact_id: contact.id,
              recipient_name: `${contact.contact_person} (${contact.company_name})`,
              recipient_role: contact.role,
              channel: 'sms',
              destination: contact.full_phone,
              message_body: messageBody,
              status: skipReason.status,
              attempts: 0,
              retry_count: 0,
              provider_message_id: null,
              error_message: skipReason.reason,
            })
          );
        } else if (!settings.sms_notifications_enabled) {
          logs.push(
            this.insertLog({
              alert_id: alert.id,
              shipment_id: shipment.id,
              medicine_name: medicineName,
              batch_number: batchNumber,
              anomaly_type: alert.anomaly_type,
              severity: alert.severity,
              source_mode: alert.source_mode,
              contact_id: contact.id,
              recipient_name: `${contact.contact_person} (${contact.company_name})`,
              recipient_role: contact.role,
              channel: 'sms',
              destination: contact.full_phone,
              message_body: messageBody,
              status: 'skipped_settings',
              attempts: 0,
              retry_count: 0,
              provider_message_id: null,
              error_message: 'SMS channel disabled in global notification settings.',
            })
          );
        } else {
          const smsRes = await this.sendSmsWithRetry(contact.full_phone, messageBody, 2);
          logs.push(
            this.insertLog({
              alert_id: alert.id,
              shipment_id: shipment.id,
              medicine_name: medicineName,
              batch_number: batchNumber,
              anomaly_type: alert.anomaly_type,
              severity: alert.severity,
              source_mode: alert.source_mode,
              contact_id: contact.id,
              recipient_name: `${contact.contact_person} (${contact.company_name})`,
              recipient_role: contact.role,
              channel: 'sms',
              destination: contact.full_phone,
              message_body: messageBody,
              status: smsRes.status,
              attempts: smsRes.attempts,
              retry_count: smsRes.retryCount,
              provider_message_id: smsRes.providerMessageId,
              error_message: smsRes.errorMessage,
            })
          );
        }
      }

      // Email channel
      if (contact.notify_email && contact.email) {
        if (skipReason) {
          logs.push(
            this.insertLog({
              alert_id: alert.id,
              shipment_id: shipment.id,
              medicine_name: medicineName,
              batch_number: batchNumber,
              anomaly_type: alert.anomaly_type,
              severity: alert.severity,
              source_mode: alert.source_mode,
              contact_id: contact.id,
              recipient_name: `${contact.contact_person} (${contact.company_name})`,
              recipient_role: contact.role,
              channel: 'email',
              destination: contact.email,
              message_body: messageBody,
              status: skipReason.status,
              attempts: 0,
              retry_count: 0,
              provider_message_id: null,
              error_message: skipReason.reason,
            })
          );
        } else if (!settings.email_notifications_enabled) {
          logs.push(
            this.insertLog({
              alert_id: alert.id,
              shipment_id: shipment.id,
              medicine_name: medicineName,
              batch_number: batchNumber,
              anomaly_type: alert.anomaly_type,
              severity: alert.severity,
              source_mode: alert.source_mode,
              contact_id: contact.id,
              recipient_name: `${contact.contact_person} (${contact.company_name})`,
              recipient_role: contact.role,
              channel: 'email',
              destination: contact.email,
              message_body: messageBody,
              status: 'skipped_settings',
              attempts: 0,
              retry_count: 0,
              provider_message_id: null,
              error_message: 'Email channel disabled in global notification settings.',
            })
          );
        } else {
          const emailRes = await this.sendEmailWithRetry(
            contact.email,
            `PHARMA TRECK ${alert.severity.toUpperCase()}: ${shipment.code} (${medicineName}) — ${alert.title}`,
            messageBody,
            1
          );
          logs.push(
            this.insertLog({
              alert_id: alert.id,
              shipment_id: shipment.id,
              medicine_name: medicineName,
              batch_number: batchNumber,
              anomaly_type: alert.anomaly_type,
              severity: alert.severity,
              source_mode: alert.source_mode,
              contact_id: contact.id,
              recipient_name: `${contact.contact_person} (${contact.company_name})`,
              recipient_role: contact.role,
              channel: 'email',
              destination: contact.email,
              message_body: messageBody,
              status: emailRes.status,
              attempts: emailRes.attempts,
              retry_count: emailRes.retryCount,
              provider_message_id: emailRes.providerMessageId,
              error_message: emailRes.errorMessage,
            })
          );
        }
      }
    }

    return logs;
  }

  private getExternalSkipReason(
    alert: AlertRecord,
    contact: Contact,
    settings: SystemSettings,
    suppressExternal: boolean,
    isCoolingDown: boolean
  ): { status: NotificationDeliveryStatus; reason: string } | null {
    if (alert.source_mode === 'simulation') {
      return {
        status: 'skipped_simulation',
        reason: 'External notifications are always disabled in Simulation mode.',
      };
    }
    if (contact.is_placeholder) {
      return {
        status: 'skipped_settings',
        reason: 'Placeholder contact is disabled for real external notification delivery.',
      };
    }
    if (!contact.consent_given) {
      return {
        status: 'skipped_settings',
        reason: 'Recipient consent is required before external alert delivery.',
      };
    }
    if (!settings.auto_notifications_enabled) {
      return {
        status: 'skipped_settings',
        reason: 'Global automatic notifications are disabled in Settings.',
      };
    }
    if (suppressExternal) {
      return {
        status: 'skipped_settings',
        reason: 'Hardware debugging mode active: external notifications are disabled in Settings.',
      };
    }
    if (isCoolingDown) {
      return {
        status: 'skipped_cooldown',
        reason: `Notification suppressed by ${settings.notification_cooldown_sec}s cooldown period.`,
      };
    }
    return null;
  }

  public async sendTestNotification(
    contact: Contact,
    shipmentCode: string,
    isSimulationMode: boolean,
    channel: 'sms' | 'email' = 'sms',
    settingsInput?: SystemSettings
  ): Promise<NotificationLogRecord> {
    const settings = settingsInput || this.db.getSettings();
    const body = [
      'PHARMA TRECK — TEST NOTIFICATION',
      `Shipment: ${shipmentCode}`,
      `Recipient: ${contact.contact_person} (${contact.role.toUpperCase()})`,
      'Status: Manually confirmed notification channel verification.',
      `Time: ${formatIST(new Date())}`,
    ].join('\n\n');

    const dest = channel === 'email' ? contact.email : contact.full_phone;

    if (isSimulationMode) {
      return this.insertLog({
        alert_id: null,
        shipment_id: shipmentCode,
        medicine_name: '',
        batch_number: '',
        anomaly_type: 'TEST_NOTIFICATION',
        severity: 'info',
        source_mode: 'simulation',
        contact_id: contact.id,
        recipient_name: `${contact.contact_person} (${contact.company_name})`,
        recipient_role: contact.role,
        channel,
        destination: dest,
        message_body: body,
        status: 'skipped_simulation',
        attempts: 0,
        retry_count: 0,
        provider_message_id: null,
        error_message: 'Simulation mode active: external notification sending is disabled.',
      });
    }

    if (contact.is_placeholder) {
      return this.insertLog({
        alert_id: null,
        shipment_id: shipmentCode,
        medicine_name: '',
        batch_number: '',
        anomaly_type: 'TEST_NOTIFICATION',
        severity: 'info',
        source_mode: 'hardware',
        contact_id: contact.id,
        recipient_name: `${contact.contact_person} (${contact.company_name})`,
        recipient_role: contact.role,
        channel,
        destination: dest,
        message_body: body,
        status: 'skipped_settings',
        attempts: 0,
        retry_count: 0,
        provider_message_id: null,
        error_message: 'Placeholder contact cannot receive real external notifications. Update with a real contact.',
      });
    }

    if (!contact.consent_given) {
      return this.insertLog({
        alert_id: null,
        shipment_id: shipmentCode,
        medicine_name: '',
        batch_number: '',
        anomaly_type: 'TEST_NOTIFICATION',
        severity: 'info',
        source_mode: 'hardware',
        contact_id: contact.id,
        recipient_name: `${contact.contact_person} (${contact.company_name})`,
        recipient_role: contact.role,
        channel,
        destination: dest,
        message_body: body,
        status: 'skipped_settings',
        attempts: 0,
        retry_count: 0,
        provider_message_id: null,
        error_message: 'Recipient consent is required before sending external notifications.',
      });
    }

    if (settings.suppress_external_notifications) {
      return this.insertLog({
        alert_id: null,
        shipment_id: shipmentCode,
        medicine_name: '',
        batch_number: '',
        anomaly_type: 'TEST_NOTIFICATION',
        severity: 'info',
        source_mode: 'hardware',
        contact_id: contact.id,
        recipient_name: `${contact.contact_person} (${contact.company_name})`,
        recipient_role: contact.role,
        channel,
        destination: dest,
        message_body: body,
        status: 'skipped_settings',
        attempts: 0,
        retry_count: 0,
        provider_message_id: null,
        error_message: 'Hardware debugging mode active: external notifications are disabled in Settings.',
      });
    }

    if (channel === 'email') {
      if (!settings.email_notifications_enabled) {
        return this.insertLog({
          alert_id: null,
          shipment_id: shipmentCode,
          medicine_name: '',
          batch_number: '',
          anomaly_type: 'TEST_NOTIFICATION',
          severity: 'info',
          source_mode: 'hardware',
          contact_id: contact.id,
          recipient_name: `${contact.contact_person} (${contact.company_name})`,
          recipient_role: contact.role,
          channel: 'email',
          destination: dest,
          message_body: body,
          status: 'skipped_settings',
          attempts: 0,
          retry_count: 0,
          provider_message_id: null,
          error_message: 'Email notifications are disabled in Settings.',
        });
      }
      const res = await this.sendEmailWithRetry(
        dest,
        `PHARMA TRECK — Test Notification (${shipmentCode})`,
        body,
        1
      );
      return this.insertLog({
        alert_id: null,
        shipment_id: shipmentCode,
        medicine_name: '',
        batch_number: '',
        anomaly_type: 'TEST_NOTIFICATION',
        severity: 'info',
        source_mode: 'hardware',
        contact_id: contact.id,
        recipient_name: `${contact.contact_person} (${contact.company_name})`,
        recipient_role: contact.role,
        channel: 'email',
        destination: dest,
        message_body: body,
        status: res.status,
        attempts: res.attempts,
        retry_count: res.retryCount,
        provider_message_id: res.providerMessageId,
        error_message: res.errorMessage,
      });
    }

    if (!settings.sms_notifications_enabled) {
      return this.insertLog({
        alert_id: null,
        shipment_id: shipmentCode,
        medicine_name: '',
        batch_number: '',
        anomaly_type: 'TEST_NOTIFICATION',
        severity: 'info',
        source_mode: 'hardware',
        contact_id: contact.id,
        recipient_name: `${contact.contact_person} (${contact.company_name})`,
        recipient_role: contact.role,
        channel: 'sms',
        destination: dest,
        message_body: body,
        status: 'skipped_settings',
        attempts: 0,
        retry_count: 0,
        provider_message_id: null,
        error_message: 'SMS notifications are disabled in Settings.',
      });
    }

    const res = await this.sendSmsWithRetry(contact.full_phone, body, 1);
    return this.insertLog({
      alert_id: null,
      shipment_id: shipmentCode,
      medicine_name: '',
      batch_number: '',
      anomaly_type: 'TEST_NOTIFICATION',
      severity: 'info',
      source_mode: 'hardware',
      contact_id: contact.id,
      recipient_name: `${contact.contact_person} (${contact.company_name})`,
      recipient_role: contact.role,
      channel: 'sms',
      destination: contact.full_phone,
      message_body: body,
      status: res.status,
      attempts: res.attempts,
      retry_count: res.retryCount,
      provider_message_id: res.providerMessageId,
      error_message: res.errorMessage,
    });
  }

  public async sendSmsWithRetry(
    toPhone: string,
    body: string,
    maxRetries = 2,
    providerOverride?: 'disabled' | 'twilio' | 'webhook' | 'mock'
  ): Promise<ProviderDispatchResult> {
    const provider = providerOverride || env.smsProvider;

    if (provider === 'disabled') {
      return {
        status: 'failed',
        attempts: 0,
        retryCount: 0,
        providerMessageId: null,
        errorMessage: 'SMS_PROVIDER is set to disabled in backend .env configuration.',
      };
    }

    if (provider === 'mock') {
      return {
        status: 'submitted',
        attempts: 1,
        retryCount: 0,
        providerMessageId: `mock-sms-${Date.now()}`,
        errorMessage: null,
      };
    }

    let attempts = 0;
    let lastError = 'Unknown SMS delivery error';

    while (attempts <= maxRetries) {
      attempts += 1;
      try {
        if (provider === 'twilio') {
          if (!env.twilioAccountSid || !env.twilioAuthToken || !env.twilioFromNumber) {
            return {
              status: 'failed',
              attempts,
              retryCount: attempts - 1,
              providerMessageId: null,
              errorMessage:
                'Twilio credentials missing in backend .env (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER).',
            };
          }
          const client = twilio(env.twilioAccountSid, env.twilioAuthToken);
          const msg = await client.messages.create({
            to: toPhone,
            from: env.twilioFromNumber,
            body,
          });
          const delivered = msg.status === 'delivered';
          return {
            status: delivered ? 'delivered' : 'submitted',
            attempts,
            retryCount: attempts - 1,
            providerMessageId: msg.sid,
            errorMessage: null,
          };
        }

        if (provider === 'webhook') {
          if (!env.smsWebhookUrl) {
            return {
              status: 'failed',
              attempts,
              retryCount: attempts - 1,
              providerMessageId: null,
              errorMessage: 'SMS_WEBHOOK_URL missing in backend .env.',
            };
          }
          const resp = await fetch(env.smsWebhookUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(env.smsWebhookToken ? { Authorization: `Bearer ${env.smsWebhookToken}` } : {}),
            },
            body: JSON.stringify({ to: toPhone, message: body }),
          });
          if (!resp.ok) {
            throw new Error(`SMS webhook returned HTTP ${resp.status}`);
          }
          const data = (await resp.json().catch(() => ({}))) as { id?: string; status?: string };
          return {
            status: data.status === 'delivered' ? 'delivered' : 'submitted',
            attempts,
            retryCount: attempts - 1,
            providerMessageId: data.id || `wh-${Date.now()}`,
            errorMessage: null,
          };
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        if (attempts <= maxRetries) {
          await new Promise((r) => setTimeout(r, 350 * attempts));
        }
      }
    }

    return {
      status: 'failed',
      attempts,
      retryCount: Math.max(0, attempts - 1),
      providerMessageId: null,
      errorMessage: lastError,
    };
  }

  public async sendEmailWithRetry(
    to: string,
    subject: string,
    text: string,
    maxRetries = 1,
    providerOverride?: 'disabled' | 'smtp' | 'mock'
  ): Promise<ProviderDispatchResult> {
    const provider = providerOverride || env.emailProvider;

    if (provider === 'disabled') {
      return {
        status: 'failed',
        attempts: 0,
        retryCount: 0,
        providerMessageId: null,
        errorMessage: 'EMAIL_PROVIDER is disabled in backend .env configuration.',
      };
    }

    if (provider === 'mock') {
      return {
        status: 'submitted',
        attempts: 1,
        retryCount: 0,
        providerMessageId: `mock-email-${Date.now()}`,
        errorMessage: null,
      };
    }

    if (!env.smtpHost) {
      return {
        status: 'failed',
        attempts: 0,
        retryCount: 0,
        providerMessageId: null,
        errorMessage: 'SMTP_HOST is missing in backend .env configuration.',
      };
    }

    let attempts = 0;
    let lastError = 'Unknown SMTP delivery error';

    while (attempts <= maxRetries) {
      attempts += 1;
      try {
        const transporter = nodemailer.createTransport({
          host: env.smtpHost,
          port: env.smtpPort,
          secure: env.smtpSecure || env.smtpPort === 465,
          auth: env.smtpUser ? { user: env.smtpUser, pass: env.smtpPass } : undefined,
        });
        const info = await transporter.sendMail({
          from: env.smtpFrom,
          to,
          subject,
          text,
        });
        const accepted = Array.isArray(info.accepted) && info.accepted.length > 0;
        return {
          status: accepted ? 'submitted' : 'failed',
          attempts,
          retryCount: attempts - 1,
          providerMessageId: info.messageId || null,
          errorMessage: accepted ? null : 'SMTP server did not accept recipient address.',
        };
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        if (attempts <= maxRetries) {
          await new Promise((r) => setTimeout(r, 350 * attempts));
        }
      }
    }

    return {
      status: 'failed',
      attempts,
      retryCount: Math.max(0, attempts - 1),
      providerMessageId: null,
      errorMessage: lastError,
    };
  }

  private getEligibleShipmentContacts(shipment: Shipment, alert: AlertRecord): Contact[] {
    const assignedRows = this.db.db
      .prepare('SELECT contact_id FROM shipment_contacts WHERE shipment_id = ?')
      .all(shipment.id) as Array<{ contact_id: string }>;

    const assignedSet = new Set(assignedRows.map((r) => r.contact_id));
    if (shipment.manufacturer_id) assignedSet.add(shipment.manufacturer_id);
    if (shipment.retailer_id) assignedSet.add(shipment.retailer_id);
    if (assignedSet.size === 0) return [];

    const rows = this.db.db
      .prepare('SELECT * FROM contacts WHERE enabled = 1')
      .all() as Array<Record<string, unknown>>;

    return rows
      .map((r) => ({
        id: String(r.id),
        role: r.role as 'manufacturer' | 'retailer',
        name: String(r.name),
        company_name: String(r.company_name),
        contact_person: String(r.contact_person),
        country_code: String(r.country_code),
        phone_number: String(r.phone_number),
        full_phone: String(r.full_phone),
        email: String(r.email || ''),
        notify_sms: Boolean(r.notify_sms),
        notify_email: Boolean(r.notify_email),
        enabled: Boolean(r.enabled),
        consent_given: Boolean(r.consent_given),
        consent_at: r.consent_at ? String(r.consent_at) : null,
        is_placeholder: Boolean(r.is_placeholder),
        alert_categories: JSON.parse(String(r.alert_categories || '[]')),
        severity_preferences: JSON.parse(String(r.severity_preferences || '["critical"]')),
        assigned_shipment_ids: [],
        created_by_user_id: r.created_by_user_id ? String(r.created_by_user_id) : null,
        created_at: String(r.created_at),
        updated_at: String(r.updated_at),
      }))
      .filter((c) => {
        if (!assignedSet.has(c.id)) return false;
        if (!c.alert_categories.includes(alert.category)) return false;
        if (!c.severity_preferences.includes(alert.severity)) return false;
        return true;
      });
  }

  private insertLog(input: Omit<NotificationLogRecord, 'id' | 'created_at'>): NotificationLogRecord {
    const record: NotificationLogRecord = {
      ...input,
      id: crypto.randomUUID(),
      created_at: new Date().toISOString(),
    };
    this.db.db
      .prepare(`
        INSERT INTO notification_logs (
          id, alert_id, shipment_id, medicine_name, batch_number, anomaly_type, severity,
          source_mode, contact_id, recipient_name, recipient_role, channel, destination,
          message_body, status, attempts, retry_count, provider_message_id, error_message, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        record.id,
        record.alert_id,
        record.shipment_id,
        record.medicine_name,
        record.batch_number,
        record.anomaly_type,
        record.severity,
        record.source_mode,
        record.contact_id,
        record.recipient_name,
        record.recipient_role,
        record.channel,
        record.destination,
        record.message_body,
        record.status,
        record.attempts,
        record.retry_count,
        record.provider_message_id,
        record.error_message,
        record.created_at
      );
    return record;
  }
}
