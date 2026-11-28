import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootEnvPath = path.resolve(__dirname, '../../../.env');
const localEnvPath = path.resolve(__dirname, '../../.env');

dotenv.config({ path: rootEnvPath });
dotenv.config({ path: localEnvPath, override: false });

export const env = {
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || 'development',
  frontendOrigin: process.env.FRONTEND_ORIGIN || 'http://localhost:5173',
  jwtSecret: process.env.JWT_SECRET || 'pharma-treck-local-dev-secret-key-2026',
  adminEmail: process.env.ADMIN_EMAIL || 'admin@pharmatreck.local',
  adminPassword: process.env.ADMIN_PASSWORD || 'PharmaTreck@2026',
  adminName: process.env.ADMIN_NAME || 'Cold Chain Operations Lead',
  manufacturerDemoEmail: process.env.MANUFACTURER_EMAIL || 'mfg@pharmatreck.local',
  manufacturerDemoPassword: process.env.MANUFACTURER_PASSWORD || 'PharmaMfg@2026',
  retailerDemoEmail: process.env.RETAILER_EMAIL || 'retailer@pharmatreck.local',
  retailerDemoPassword: process.env.RETAILER_PASSWORD || 'PharmaRet@2026',
  dbPath: path.resolve(__dirname, '../../', process.env.DB_PATH || './data/pharma-treck.sqlite'),
  uploadsDir: path.resolve(__dirname, '../../data/uploads'),
  defaultBaudRate: Number(process.env.DEFAULT_BAUD_RATE || 115200),
  serialAutoReconnect: process.env.SERIAL_AUTO_RECONNECT !== 'false',
  serialReconnectIntervalMs: Number(process.env.SERIAL_RECONNECT_INTERVAL_MS || 3000),
  enablePythonIsolationForest: process.env.ENABLE_PYTHON_ISOLATION_FOREST === 'true',
  pythonBin: process.env.PYTHON_BIN || 'python',
  smsProvider: (process.env.SMS_PROVIDER || 'disabled') as 'disabled' | 'twilio' | 'webhook' | 'mock',
  autoNotificationsEnabled: process.env.AUTO_NOTIFICATIONS_ENABLED === 'true',
  smsNotificationsEnabled: process.env.SMS_NOTIFICATIONS_ENABLED !== 'false',
  emailNotificationsEnabled: process.env.EMAIL_NOTIFICATIONS_ENABLED !== 'false',
  hardwareDebugDisableNotifications: process.env.HARDWARE_DEBUG_DISABLE_NOTIFICATIONS !== 'false',
  twilioAccountSid: process.env.TWILIO_ACCOUNT_SID || '',
  twilioAuthToken: process.env.TWILIO_AUTH_TOKEN || '',
  twilioFromNumber: process.env.TWILIO_FROM_NUMBER || '',
  smsWebhookUrl: process.env.SMS_WEBHOOK_URL || '',
  smsWebhookToken: process.env.SMS_WEBHOOK_TOKEN || '',
  emailProvider: (process.env.EMAIL_PROVIDER || 'disabled') as 'disabled' | 'smtp' | 'mock',
  smtpHost: process.env.SMTP_HOST || '',
  smtpPort: Number(process.env.SMTP_PORT || 587),
  smtpSecure: process.env.SMTP_SECURE === 'true',
  smtpUser: process.env.SMTP_USER || '',
  smtpPass: process.env.SMTP_PASS || '',
  smtpFrom: process.env.SMTP_FROM || 'alerts@pharmatreck.local',
};

export function formatIST(isoTimestamp: string | Date = new Date()): string {
  const date = typeof isoTimestamp === 'string' ? new Date(isoTimestamp) : isoTimestamp;
  return (
    new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).format(date) + ' IST'
  );
}

export function formatShortTimeIST(isoTimestamp: string | Date = new Date()): string {
  const date = typeof isoTimestamp === 'string' ? new Date(isoTimestamp) : isoTimestamp;
  return (
    new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    })
      .format(date)
      .toUpperCase() + ' IST'
  );
}
