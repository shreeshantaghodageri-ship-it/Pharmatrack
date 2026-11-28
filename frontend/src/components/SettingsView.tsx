import React, { useEffect, useState } from 'react';
import { Bell, Plus, Save, Settings as SettingsIcon, ShieldCheck, Users } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Input,
  Label,
  Modal,
  Select,
} from './ui/primitives.tsx';
import type { Contact, SystemSettings, UserAccount, UserRole } from '../types/index.ts';

interface SettingsViewProps {
  settings: SystemSettings | null;
  smsProvider: string;
  smsProviderConfigured: boolean;
  emailProvider: string;
  emailProviderConfigured: boolean;
  users: UserAccount[];
  contacts: Contact[];
  onSaveSettings: (partial: Partial<SystemSettings>) => Promise<void>;
  onCreateUser: (payload: {
    email: string;
    name: string;
    role: UserRole;
    company_name: string;
    linked_contact_id?: string | null;
    password: string;
  }) => Promise<void>;
  onToggleUserActive: (id: string, active: boolean) => Promise<void>;
}

export function SettingsView({
  settings,
  smsProvider,
  smsProviderConfigured,
  emailProvider,
  emailProviderConfigured,
  users,
  contacts,
  onSaveSettings,
  onCreateUser,
  onToggleUserActive,
}: SettingsViewProps) {
  const [form, setForm] = useState<SystemSettings | null>(settings);
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState(false);

  const [userModalOpen, setUserModalOpen] = useState(false);
  const [userError, setUserError] = useState<string | null>(null);
  const [newUser, setNewUser] = useState({
    email: '',
    name: '',
    role: 'manufacturer' as UserRole,
    company_name: '',
    linked_contact_id: '',
    password: '',
  });

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  if (!form) {
    return <div className="text-xs text-slate-500">Loading settings...</div>;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedBanner(false);
    try {
      await onSaveSettings(form);
      setSavedBanner(true);
    } finally {
      setSaving(false);
    }
  };

  const handleCreateUserSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUserError(null);
    try {
      await onCreateUser({
        ...newUser,
        linked_contact_id: newUser.linked_contact_id || null,
      });
      setUserModalOpen(false);
      setNewUser({
        email: '',
        name: '',
        role: 'manufacturer',
        company_name: '',
        linked_contact_id: '',
        password: '',
      });
    } catch (err) {
      setUserError(err instanceof Error ? err.message : 'Failed to create user');
    }
  };

  return (
    <div className="space-y-5">
      <form onSubmit={handleSubmit} className="space-y-5">
        {/* Global Automatic Notification Controls */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-teal-700 dark:text-teal-400" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Automatic Notification &amp; Debugging Controls
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Control automatic SMS/Email dispatch on qualifying anomalies. External notifications remain disabled during Simulation Mode.
                </p>
              </div>
            </div>
            <Button type="submit" variant="primary" size="sm" disabled={saving}>
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : 'Save Configuration'}
            </Button>
          </CardHeader>

          <CardContent className="space-y-4 text-xs">
            {savedBanner && (
              <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
                System configuration saved and applied to live anomaly &amp; notification pipelines.
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <label className="flex items-start gap-2.5 rounded-md border border-slate-200 p-3 dark:border-slate-800">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={form.auto_notifications_enabled}
                  onChange={(e) =>
                    setForm({ ...form, auto_notifications_enabled: e.target.checked })
                  }
                />
                <div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Global Automatic Notifications
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Automatically notify assigned contacts without per-alert confirmation.
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-2.5 rounded-md border border-slate-200 p-3 dark:border-slate-800">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={form.sms_notifications_enabled}
                  onChange={(e) =>
                    setForm({ ...form, sms_notifications_enabled: e.target.checked })
                  }
                />
                <div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Enable SMS Channel
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Dispatch SMS alerts via configured backend provider.
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-2.5 rounded-md border border-slate-200 p-3 dark:border-slate-800">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={form.email_notifications_enabled}
                  onChange={(e) =>
                    setForm({ ...form, email_notifications_enabled: e.target.checked })
                  }
                />
                <div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Enable Email Channel
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Dispatch SMTP email alerts to opted-in contacts.
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50/40 p-3 dark:border-amber-900/50 dark:bg-amber-950/20">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={form.suppress_external_notifications}
                  onChange={(e) =>
                    setForm({ ...form, suppress_external_notifications: e.target.checked })
                  }
                />
                <div>
                  <div className="font-semibold text-amber-900 dark:text-amber-300">
                    Hardware Debugging Mode
                  </div>
                  <div className="text-[11px] text-amber-800/80 dark:text-amber-400">
                    When checked, external SMS/Email delivery is suppressed during hardware bench testing.
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-2.5 rounded-md border border-slate-200 p-3 dark:border-slate-800">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={form.notify_on_critical}
                  onChange={(e) => setForm({ ...form, notify_on_critical: e.target.checked })}
                />
                <div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Notify on Critical Anomalies
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Immediate alert escalation for critical events.
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-2.5 rounded-md border border-slate-200 p-3 dark:border-slate-800">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={form.notify_on_warning}
                  onChange={(e) => setForm({ ...form, notify_on_warning: e.target.checked })}
                />
                <div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Notify on Warning Anomalies
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Also notify contacts subscribed to Warning severity.
                  </div>
                </div>
              </label>
            </div>
          </CardContent>
        </Card>

        {/* Sensor & Anomaly Fallback Thresholds */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <SettingsIcon className="h-4 w-4 text-teal-700 dark:text-teal-400" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Sensor Mapping, Fallback Thresholds &amp; Cooldowns
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Medicine-specific limits override these defaults whenever a validated medicine profile is attached to a shipment.
                </p>
              </div>
            </div>
          </CardHeader>

          <CardContent className="space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <Label>Hall Sensor Closed Mapping</Label>
                <Select
                  value={String(form.hall_closed_value)}
                  onChange={(e) =>
                    setForm({ ...form, hall_closed_value: Number(e.target.value) as 0 | 1 })
                  }
                >
                  <option value="0">0 = Magnet Detected (Closed), 1 = Open (Default)</option>
                  <option value="1">1 = Magnet Detected (Closed), 0 = Open (Inverted)</option>
                </Select>
              </div>

              <div>
                <Label>Temperature Hysteresis (°C)</Label>
                <Input
                  type="number"
                  step="0.05"
                  value={form.temp_hysteresis_c}
                  onChange={(e) => setForm({ ...form, temp_hysteresis_c: Number(e.target.value) })}
                />
              </div>

              <div>
                <Label>Temperature Debounce (samples)</Label>
                <Input
                  type="number"
                  value={form.temp_debounce_samples}
                  onChange={(e) =>
                    setForm({ ...form, temp_debounce_samples: Number(e.target.value) })
                  }
                />
              </div>

              <div>
                <Label>Default Sudden Impact Threshold (g)</Label>
                <Input
                  type="number"
                  step="0.1"
                  value={form.impact_threshold_g}
                  onChange={(e) => setForm({ ...form, impact_threshold_g: Number(e.target.value) })}
                />
              </div>

              <div>
                <Label>Default Vibration RMS Threshold (g)</Label>
                <Input
                  type="number"
                  step="0.05"
                  value={form.vibration_rms_threshold_g}
                  onChange={(e) =>
                    setForm({ ...form, vibration_rms_threshold_g: Number(e.target.value) })
                  }
                />
              </div>

              <div>
                <Label>Default Gyroscope Limit (°/s)</Label>
                <Input
                  type="number"
                  step="1"
                  value={form.gyro_threshold_dps}
                  onChange={(e) => setForm({ ...form, gyro_threshold_dps: Number(e.target.value) })}
                />
              </div>

              <div>
                <Label>Stationary Speed Threshold (km/h)</Label>
                <Input
                  type="number"
                  step="0.5"
                  value={form.stationary_speed_threshold_kmh}
                  onChange={(e) =>
                    setForm({ ...form, stationary_speed_threshold_kmh: Number(e.target.value) })
                  }
                />
              </div>

              <div>
                <Label>Notification Cooldown Period (seconds)</Label>
                <Input
                  type="number"
                  min="10"
                  value={form.notification_cooldown_sec}
                  onChange={(e) =>
                    setForm({ ...form, notification_cooldown_sec: Number(e.target.value) })
                  }
                />
              </div>

              <div>
                <Label>GPS Signal Loss Debounce (samples)</Label>
                <Input
                  type="number"
                  min="1"
                  value={form.gps_loss_debounce_samples}
                  onChange={(e) =>
                    setForm({ ...form, gps_loss_debounce_samples: Number(e.target.value) })
                  }
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-6 border-t border-slate-100 pt-4 text-xs dark:border-slate-800">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.serial_auto_reconnect}
                  onChange={(e) => setForm({ ...form, serial_auto_reconnect: e.target.checked })}
                />
                Enable Serial Auto-Reconnect
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.use_isolation_forest}
                  onChange={(e) => setForm({ ...form, use_isolation_forest: e.target.checked })}
                />
                Enable Python Isolation Forest Anomaly Scoring
              </label>
            </div>
          </CardContent>
        </Card>
      </form>

      {/* Provider Configuration Status */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-teal-700 dark:text-teal-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Server-Side Notification Provider Configuration
            </h3>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge variant={smsProviderConfigured ? 'normal' : 'warning'}>
              SMS: {smsProvider.toUpperCase()} ({smsProviderConfigured ? 'Configured' : 'Not Configured'})
            </Badge>
            <Badge variant={emailProviderConfigured ? 'normal' : 'warning'}>
              Email: {emailProvider.toUpperCase()} ({emailProviderConfigured ? 'Configured' : 'Not Configured'})
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="text-xs text-slate-600 dark:text-slate-300">
          API keys and SMTP passwords remain strictly in the backend <code>.env</code> file and are never sent to the browser. Configure <code>SMS_PROVIDER=twilio</code> (<code>TWILIO_ACCOUNT_SID</code>, <code>TWILIO_AUTH_TOKEN</code>, <code>TWILIO_FROM_NUMBER</code>) and <code>EMAIL_PROVIDER=smtp</code> (<code>SMTP_HOST</code>, <code>SMTP_PORT</code>, <code>SMTP_USER</code>, <code>SMTP_PASS</code>) on the backend server.
        </CardContent>
      </Card>

      {/* Admin User & Role Management */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-teal-700 dark:text-teal-400" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                User Accounts &amp; Role-Based Access Control ({users.length})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Manage Administrator, Manufacturer, and Retailer portal accounts.
              </p>
            </div>
          </div>
          <Button size="sm" variant="primary" onClick={() => setUserModalOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Add User Account
          </Button>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-medium">Name / Company</th>
                <th className="px-4 py-2.5 font-medium">Email</th>
                <th className="px-4 py-2.5 font-medium">Role</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-2.5">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{u.name}</div>
                    <div className="text-[11px] text-slate-500">{u.company_name || '—'}</div>
                  </td>
                  <td className="px-4 py-2.5 font-mono">{u.email}</td>
                  <td className="px-4 py-2.5">
                    <Badge variant={u.role === 'admin' ? 'teal' : u.role === 'manufacturer' ? 'info' : 'neutral'}>
                      {u.role.toUpperCase()}
                    </Badge>
                  </td>
                  <td className="px-4 py-2.5">
                    <Badge variant={u.active ? 'normal' : 'unavailable'}>
                      {u.active ? 'Active' : 'Disabled'}
                    </Badge>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {u.id !== 'user-admin-1' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => onToggleUserActive(u.id, !u.active)}
                      >
                        {u.active ? 'Disable' : 'Enable'}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Modal
        open={userModalOpen}
        onClose={() => setUserModalOpen(false)}
        title="Create Portal User Account"
      >
        <form onSubmit={handleCreateUserSubmit} className="space-y-3 text-xs">
          {userError && (
            <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-red-700">
              {userError}
            </div>
          )}
          <div>
            <Label>Full Name</Label>
            <Input
              required
              value={newUser.name}
              onChange={(e) => setNewUser({ ...newUser, name: e.target.value })}
            />
          </div>
          <div>
            <Label>Email Address</Label>
            <Input
              type="email"
              required
              value={newUser.email}
              onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Role</Label>
              <Select
                value={newUser.role}
                onChange={(e) => setNewUser({ ...newUser, role: e.target.value as UserRole })}
              >
                <option value="manufacturer">Manufacturer</option>
                <option value="retailer">Retailer</option>
                <option value="admin">Administrator</option>
              </Select>
            </div>
            <div>
              <Label>Company Name</Label>
              <Input
                value={newUser.company_name}
                onChange={(e) => setNewUser({ ...newUser, company_name: e.target.value })}
              />
            </div>
          </div>
          <div>
            <Label>Linked Contact (Optional — scopes Retailer shipment access)</Label>
            <Select
              value={newUser.linked_contact_id}
              onChange={(e) => setNewUser({ ...newUser, linked_contact_id: e.target.value })}
            >
              <option value="">— None —</option>
              {contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  [{c.role}] {c.company_name} ({c.contact_person})
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label>Initial Password (min 8 characters)</Label>
            <Input
              type="password"
              required
              minLength={8}
              value={newUser.password}
              onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setUserModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Create Account
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
