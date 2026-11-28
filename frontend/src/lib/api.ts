import { io, type Socket } from 'socket.io-client';
import type {
  AlertRecord,
  AuditLogRecord,
  AuthUser,
  Contact,
  DataMode,
  Medicine,
  NotificationLogRecord,
  SerialPortInfo,
  SerialRawLog,
  SerialStatus,
  Shipment,
  SimulationScenario,
  SimulationState,
  SystemSettings,
  TelemetryPoint,
  UserAccount,
  UserRole,
} from '../types/index.ts';

const TOKEN_STORAGE_KEY = 'pharma_treck_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    ...(init.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(path, { ...init, headers });
  if (res.status === 401) {
    setStoredToken(null);
    window.dispatchEvent(new Event('pharma-auth-expired'));
  }

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

export function createRealtimeSocket(token: string): Socket {
  return io({
    auth: { token },
    transports: ['websocket', 'polling'],
  });
}

export const api = {
  health: () =>
    request<{
      ok: boolean;
      mode: DataMode;
      serialConnected: boolean;
      simulationActive: boolean;
      smsProvider: string;
    }>('/api/health'),

  login: (email: string, password: string) =>
    request<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  me: () => request<{ user: AuthUser }>('/api/auth/me'),

  getUsers: () => request<{ users: UserAccount[] }>('/api/auth/users'),

  createUser: (payload: {
    email: string;
    name: string;
    role: UserRole;
    company_name: string;
    linked_contact_id?: string | null;
    password: string;
  }) =>
    request<{ user: UserAccount }>('/api/auth/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateUser: (id: string, payload: Partial<UserAccount>) =>
    request<{ updated: boolean }>(`/api/auth/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  getMedicines: () => request<{ medicines: Medicine[] }>('/api/medicines'),

  createMedicine: (payload: Record<string, unknown>) =>
    request<{ medicine: Medicine }>('/api/medicines', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateMedicine: (id: string, payload: Record<string, unknown>) =>
    request<{ medicine: Medicine }>(`/api/medicines/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteMedicine: (id: string) =>
    request<{ deleted: boolean }>(`/api/medicines/${id}`, { method: 'DELETE' }),

  getMedicineDocumentUrl: (id: string) => {
    const token = getStoredToken();
    return `/api/medicines/${id}/document${token ? `?token=${encodeURIComponent(token)}` : ''}`;
  },

  getLatestTelemetry: (shipmentId: string, mode: DataMode) =>
    request<{
      telemetry: TelemetryPoint | null;
      lastKnown: { lat: number; lng: number; at: string } | null;
      mode: DataMode;
    }>(`/api/telemetry/latest?shipmentId=${encodeURIComponent(shipmentId)}&mode=${mode}`),

  getTelemetryHistory: (shipmentId: string, mode: DataMode, minutes: number) =>
    request<{ points: TelemetryPoint[]; minutes: number; mode: DataMode }>(
      `/api/telemetry/history?shipmentId=${encodeURIComponent(shipmentId)}&mode=${mode}&minutes=${minutes}`
    ),

  getShipments: (includeArchived = false) =>
    request<{ shipments: Shipment[] }>(`/api/shipments?includeArchived=${includeArchived}`),

  createShipment: (payload: Partial<Shipment>) =>
    request<{ shipment: Shipment }>('/api/shipments', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateShipment: (id: string, payload: Partial<Shipment>) =>
    request<{ shipment: Shipment }>(`/api/shipments/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  activateShipment: (id: string) =>
    request<{ shipment: Shipment }>(`/api/shipments/${id}/activate`, {
      method: 'POST',
    }),

  acknowledgeShipmentReceipt: (id: string, note: string, mark_delivered = true) =>
    request<{ shipment: Shipment }>(`/api/shipments/${id}/acknowledge-receipt`, {
      method: 'POST',
      body: JSON.stringify({ note, mark_delivered }),
    }),

  toggleAuthorizedOpening: (id: string, authorized_opening: boolean, duration_minutes = 0) =>
    request<{ shipment: Shipment }>(`/api/shipments/${id}/authorized-opening`, {
      method: 'PATCH',
      body: JSON.stringify({ authorized_opening, duration_minutes }),
    }),

  archiveShipment: (id: string) =>
    request<{ shipment: Shipment }>(`/api/shipments/${id}/archive`, {
      method: 'PATCH',
    }),

  getAlerts: (mode: DataMode, shipmentId?: string) =>
    request<{ alerts: AlertRecord[] }>(
      `/api/alerts?mode=${mode}${shipmentId ? `&shipmentId=${encodeURIComponent(shipmentId)}` : ''}`
    ),

  acknowledgeAlert: (id: string, note: string) =>
    request<{ acknowledged: boolean }>(`/api/alerts/${id}/acknowledge`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    }),

  getNotificationLogs: (mode?: DataMode) =>
    request<{ logs: NotificationLogRecord[] }>(
      `/api/alerts/notifications/logs${mode ? `?mode=${mode}` : ''}`
    ),

  getContacts: () => request<{ contacts: Contact[] }>('/api/contacts'),

  createContact: (payload: Partial<Contact>) =>
    request<{ contact: Contact }>('/api/contacts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateContact: (id: string, payload: Partial<Contact>) =>
    request<{ contact: Contact }>(`/api/contacts/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteContact: (id: string) =>
    request<{ deleted: boolean }>(`/api/contacts/${id}`, { method: 'DELETE' }),

  sendTestNotification: (
    id: string,
    shipmentCode: string,
    channel: 'sms' | 'email' = 'sms'
  ) =>
    request<{ log: NotificationLogRecord }>(`/api/contacts/${id}/test-notification`, {
      method: 'POST',
      body: JSON.stringify({ confirmed: true, shipment_code: shipmentCode, channel }),
    }),

  listSerialPorts: () =>
    request<{ ports: SerialPortInfo[]; status: SerialStatus }>('/api/serial/ports'),

  getSerialStatus: () =>
    request<{ status: SerialStatus; logs: SerialRawLog[] }>('/api/serial/status'),

  connectSerial: (port: string, baudRate: number) =>
    request<{ status: SerialStatus; mode: DataMode }>('/api/serial/connect', {
      method: 'POST',
      body: JSON.stringify({ port, baudRate }),
    }),

  disconnectSerial: () =>
    request<{ status: SerialStatus }>('/api/serial/disconnect', { method: 'POST' }),

  clearSerialLogs: () =>
    request<{ cleared: boolean }>('/api/serial/clear-logs', { method: 'POST' }),

  getSettings: () =>
    request<{
      settings: SystemSettings;
      smsProviderConfigured: boolean;
      smsProvider: string;
      emailProvider: string;
      emailProviderConfigured: boolean;
    }>('/api/settings'),

  updateSettings: (partial: Partial<SystemSettings>) =>
    request<{ settings: SystemSettings }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(partial),
    }),

  getAuditLogs: () => request<{ logs: AuditLogRecord[] }>('/api/audit-logs'),

  getSimulationStatus: () =>
    request<{ simulation: SimulationState; mode: DataMode }>('/api/simulation/status'),

  startSimulation: (shipmentId: string, deviceId: string, scenario: SimulationScenario = 'normal') =>
    request<{ simulation: SimulationState; mode: DataMode }>('/api/simulation/start', {
      method: 'POST',
      body: JSON.stringify({ shipmentId, deviceId, scenario }),
    }),

  stopSimulation: () =>
    request<{ simulation: SimulationState; mode: DataMode }>('/api/simulation/stop', {
      method: 'POST',
    }),

  triggerScenario: (scenario: SimulationScenario, shipmentId?: string, deviceId?: string) =>
    request<{ simulation: SimulationState; mode: DataMode }>('/api/simulation/scenario', {
      method: 'POST',
      body: JSON.stringify({ scenario, shipmentId, deviceId }),
    }),

  resetSimulation: (shipmentId?: string) =>
    request<{ reset: boolean }>('/api/simulation/reset', {
      method: 'POST',
      body: JSON.stringify({ shipmentId }),
    }),
};
