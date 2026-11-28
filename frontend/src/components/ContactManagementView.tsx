import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Edit3, Plus, Send, Trash2, Users } from 'lucide-react';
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
import { formatIST } from '../lib/utils.ts';
import type {
  AlertCategory,
  AlertSeverity,
  Contact,
  DataMode,
  NotificationLogRecord,
  Shipment,
  UserRole,
} from '../types/index.ts';

interface ContactManagementViewProps {
  contacts: Contact[];
  shipments: Shipment[];
  notificationLogs: NotificationLogRecord[];
  activeShipmentCode: string;
  mode: DataMode;
  userRole: UserRole;
  onCreateContact: (payload: Partial<Contact>) => Promise<void>;
  onUpdateContact: (id: string, payload: Partial<Contact>) => Promise<void>;
  onDeleteContact: (id: string) => Promise<void>;
  onSendTestNotification: (
    id: string,
    shipmentCode: string,
    channel: 'sms' | 'email'
  ) => Promise<NotificationLogRecord>;
}

const ALL_CATEGORIES: Array<{ id: AlertCategory; label: string }> = [
  { id: 'temperature', label: 'Temperature Excursion' },
  { id: 'tamper', label: 'Unauthorized Opening' },
  { id: 'impact', label: 'Impact & Vibration' },
  { id: 'movement', label: 'Movement / Rotation' },
  { id: 'geofence', label: 'Geofence Deviation' },
  { id: 'connectivity', label: 'Hardware / GPS Loss' },
  { id: 'theft', label: 'Suspected Theft' },
];

const SEVERITIES: Array<{ id: AlertSeverity; label: string }> = [
  { id: 'warning', label: 'Warning Alerts' },
  { id: 'critical', label: 'Critical Alerts' },
];

const COUNTRY_CODES = [
  { code: '+91', label: '+91 (India)' },
  { code: '+1', label: '+1 (US / Canada)' },
  { code: '+44', label: '+44 (UK)' },
  { code: '+65', label: '+65 (Singapore)' },
  { code: '+971', label: '+971 (UAE)' },
  { code: '+49', label: '+49 (Germany)' },
  { code: '+81', label: '+81 (Japan)' },
];

const emptyContact = {
  role: 'manufacturer' as 'manufacturer' | 'retailer',
  name: '',
  company_name: '',
  contact_person: '',
  country_code: '+91',
  phone_number: '',
  email: '',
  notify_sms: true,
  notify_email: false,
  enabled: true,
  consent_given: true,
  is_placeholder: false,
  alert_categories: ALL_CATEGORIES.map((c) => c.id),
  severity_preferences: ['critical'] as AlertSeverity[],
  assigned_shipment_ids: [] as string[],
};

export function ContactManagementView({
  contacts,
  shipments,
  notificationLogs,
  activeShipmentCode,
  mode,
  userRole,
  onCreateContact,
  onUpdateContact,
  onDeleteContact,
  onSendTestNotification,
}: ContactManagementViewProps) {
  const canEdit = userRole === 'admin' || userRole === 'manufacturer';
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyContact);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [testTarget, setTestTarget] = useState<Contact | null>(null);
  const [testChannel, setTestChannel] = useState<'sms' | 'email'>('sms');
  const [testResult, setTestResult] = useState<NotificationLogRecord | null>(null);
  const [sendingTest, setSendingTest] = useState(false);

  const openAdd = (role: 'manufacturer' | 'retailer') => {
    setEditingId(null);
    setForm({ ...emptyContact, role });
    setError(null);
    setModalOpen(true);
  };

  const openEdit = (c: Contact) => {
    setEditingId(c.id);
    setForm({
      role: c.role,
      name: c.name,
      company_name: c.company_name,
      contact_person: c.contact_person,
      country_code: c.country_code,
      phone_number: c.phone_number,
      email: c.email,
      notify_sms: c.notify_sms,
      notify_email: c.notify_email,
      enabled: c.enabled,
      consent_given: c.consent_given,
      is_placeholder: false, // Editing with real info promotes out of placeholder state
      alert_categories: c.alert_categories,
      severity_preferences: c.severity_preferences?.length ? c.severity_preferences : ['critical'],
      assigned_shipment_ids: c.assigned_shipment_ids || [],
    });
    setError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const digitsOnly = form.phone_number.replace(/[\s()-]/g, '');
    const e164 = `${form.country_code}${digitsOnly}`;
    if (!/^\+[1-9]\d{6,14}$/.test(e164)) {
      setError('Phone number must conform to international E.164 format (e.g. +919876543210).');
      return;
    }
    if (form.alert_categories.length === 0) {
      setError('Select at least one alert category.');
      return;
    }
    if (form.severity_preferences.length === 0) {
      setError('Select at least one severity level (Warning or Critical).');
      return;
    }
    setSaving(true);
    try {
      const payload = { ...form, phone_number: digitsOnly };
      if (editingId) {
        await onUpdateContact(editingId, payload);
      } else {
        await onCreateContact(payload);
      }
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save contact');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmTest = async () => {
    if (!testTarget) return;
    setSendingTest(true);
    try {
      const log = await onSendTestNotification(testTarget.id, activeShipmentCode, testChannel);
      setTestResult(log);
    } finally {
      setSendingTest(false);
    }
  };

  const renderGroup = (role: 'manufacturer' | 'retailer', title: string) => {
    const list = contacts.filter((c) => c.role === role);
    return (
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-teal-700 dark:text-teal-400" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {list.length} registered {role} contact{list.length === 1 ? '' : 's'}
              </p>
            </div>
          </div>
          {canEdit && (
            <Button size="sm" variant="primary" onClick={() => openAdd(role)}>
              <Plus className="h-3.5 w-3.5" />
              Add {role === 'manufacturer' ? 'Manufacturer' : 'Retailer'}
            </Button>
          )}
        </CardHeader>
        <CardContent className="space-y-3">
          {list.length === 0 ? (
            <p className="py-4 text-center text-xs text-slate-500">
              No {role} contacts configured yet.
            </p>
          ) : (
            list.map((c) => (
              <div
                key={c.id}
                className="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 p-3.5 dark:border-slate-800 sm:flex-row sm:items-center"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {c.name}
                    </span>
                    {c.is_placeholder && (
                      <Badge variant="warning">
                        <AlertTriangle className="h-3 w-3" />
                        Placeholder (External SMS Blocked)
                      </Badge>
                    )}
                    <Badge variant={c.enabled ? 'normal' : 'unavailable'}>
                      {c.enabled ? 'Enabled' : 'Disabled'}
                    </Badge>
                    <Badge variant={c.consent_given ? 'teal' : 'warning'}>
                      {c.consent_given ? (
                        <>
                          <CheckCircle2 className="h-3 w-3" />
                          Consent Verified
                        </>
                      ) : (
                        'Consent Missing'
                      )}
                    </Badge>
                    {c.notify_sms && <Badge variant="teal">SMS</Badge>}
                    {c.notify_email && <Badge variant="info">Email</Badge>}
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-300">
                    {c.company_name} · Contact: <strong>{c.contact_person}</strong>
                  </div>
                  <div className="font-mono text-xs text-slate-500">
                    {c.full_phone} {c.email ? `· ${c.email}` : ''}
                  </div>
                  <div className="flex flex-wrap items-center gap-1 pt-1">
                    <span className="text-[10px] font-medium text-slate-500">
                      Shipments: {c.assigned_shipment_ids.length} · Severities:{' '}
                      {(c.severity_preferences || ['critical']).join(', ')} · Categories:
                    </span>
                    {c.alert_categories.map((cat) => (
                      <span
                        key={cat}
                        className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400"
                      >
                        {cat}
                      </span>
                    ))}
                  </div>
                </div>

                {canEdit && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setTestTarget(c);
                        setTestChannel(c.notify_sms ? 'sms' : 'email');
                        setTestResult(null);
                      }}
                    >
                      <Send className="h-3.5 w-3.5" />
                      Test Alert
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => openEdit(c)}>
                      <Edit3 className="h-3.5 w-3.5" />
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => onDeleteContact(c.id)}>
                      <Trash2 className="h-3.5 w-3.5 text-red-600" />
                    </Button>
                  </div>
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="space-y-5">
      {renderGroup('manufacturer', 'Manufacturer Contacts')}
      {renderGroup('retailer', 'Retailer Contacts')}

      {/* Recent Delivery Preview */}
      <Card>
        <CardHeader>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Recent Notification Delivery Activity
          </h3>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          {notificationLogs.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No SMS, email, or in-app notifications dispatched yet.
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Timestamp (IST)</th>
                  <th className="px-4 py-2.5 font-medium">Recipient</th>
                  <th className="px-4 py-2.5 font-medium">Channel</th>
                  <th className="px-4 py-2.5 font-medium">Destination</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {notificationLogs.slice(0, 12).map((l) => (
                  <tr key={l.id}>
                    <td className="px-4 py-2 font-mono">{formatIST(l.created_at)}</td>
                    <td className="px-4 py-2">{l.recipient_name}</td>
                    <td className="px-4 py-2 uppercase">{l.channel}</td>
                    <td className="px-4 py-2 font-mono">{l.destination}</td>
                    <td className="px-4 py-2">
                      <Badge
                        variant={
                          l.status === 'delivered' || l.status === 'submitted'
                            ? 'normal'
                            : l.status === 'failed'
                              ? 'critical'
                              : 'warning'
                        }
                      >
                        {l.status}
                      </Badge>
                    </td>
                    <td className="max-w-xs truncate px-4 py-2 text-slate-500">
                      {l.error_message || l.provider_message_id || 'Confirmed'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      {/* Add/Edit Contact Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? 'Edit Stakeholder Contact' : 'Add Stakeholder Contact'}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          {error && (
            <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label>Role</Label>
              <Select
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value as 'manufacturer' | 'retailer' })}
              >
                <option value="manufacturer">Manufacturer</option>
                <option value="retailer">Retailer</option>
              </Select>
            </div>
            <div>
              <Label>{form.role === 'manufacturer' ? 'Manufacturer Label' : 'Retailer Label'}</Label>
              <Input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label>Company Name</Label>
              <Input
                required
                value={form.company_name}
                onChange={(e) => setForm({ ...form, company_name: e.target.value })}
              />
            </div>
            <div>
              <Label>Contact Person</Label>
              <Input
                required
                value={form.contact_person}
                onChange={(e) => setForm({ ...form, contact_person: e.target.value })}
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <Label>Country Code</Label>
              <Select
                value={form.country_code}
                onChange={(e) => setForm({ ...form, country_code: e.target.value })}
              >
                {COUNTRY_CODES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </div>
            <div className="col-span-2">
              <Label>Mobile Number (E.164 validated)</Label>
              <Input
                required
                value={form.phone_number}
                onChange={(e) => setForm({ ...form, phone_number: e.target.value })}
                placeholder="9876543210"
              />
            </div>
          </div>

          <div>
            <Label>Email Address</Label>
            <Input
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="alerts@company.com"
            />
          </div>

          <div className="flex flex-wrap gap-4 text-xs">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.enabled}
                onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
              />
              Enable Notifications
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.notify_sms}
                onChange={(e) => setForm({ ...form, notify_sms: e.target.checked })}
              />
              SMS Alerts
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.notify_email}
                onChange={(e) => setForm({ ...form, notify_email: e.target.checked })}
              />
              Email Alerts
            </label>
            <label className="flex items-center gap-2 font-medium text-teal-800 dark:text-teal-300">
              <input
                type="checkbox"
                checked={form.consent_given}
                onChange={(e) => setForm({ ...form, consent_given: e.target.checked })}
              />
              Recipient Consent Obtained
            </label>
          </div>

          <div>
            <Label>Assigned Shipments</Label>
            <div className="grid max-h-24 grid-cols-1 gap-1.5 overflow-y-auto rounded border border-slate-200 p-2 text-xs dark:border-slate-800 sm:grid-cols-2">
              {shipments.map((s) => {
                const checked = form.assigned_shipment_ids.includes(s.id);
                return (
                  <label key={s.id} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {
                        setForm((prev) => ({
                          ...prev,
                          assigned_shipment_ids: checked
                            ? prev.assigned_shipment_ids.filter((x) => x !== s.id)
                            : [...prev.assigned_shipment_ids, s.id],
                        }));
                      }}
                    />
                    <span className="truncate">
                      {s.code} — {s.medicine?.name || s.product_name}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label>Severity Preferences</Label>
              <div className="space-y-1.5 text-xs">
                {SEVERITIES.map((sev) => {
                  const checked = form.severity_preferences.includes(sev.id);
                  return (
                    <label key={sev.id} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setForm((prev) => ({
                            ...prev,
                            severity_preferences: checked
                              ? prev.severity_preferences.filter((x) => x !== sev.id)
                              : [...prev.severity_preferences, sev.id],
                          }));
                        }}
                      />
                      {sev.label}
                    </label>
                  );
                })}
              </div>
            </div>

            <div>
              <Label>Subscribed Alert Categories</Label>
              <div className="grid grid-cols-1 gap-1 text-xs">
                {ALL_CATEGORIES.map((cat) => {
                  const checked = form.alert_categories.includes(cat.id);
                  return (
                    <label key={cat.id} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setForm((prev) => ({
                            ...prev,
                            alert_categories: checked
                              ? prev.alert_categories.filter((x) => x !== cat.id)
                              : [...prev.alert_categories, cat.id],
                          }));
                        }}
                      />
                      {cat.label}
                    </label>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Saving...' : 'Save Contact'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Explicit Confirmation Modal for Test Notification */}
      <Modal
        open={testTarget !== null}
        onClose={() => setTestTarget(null)}
        title="Confirm Test Notification"
      >
        <div className="space-y-4 text-xs">
          <p className="text-slate-600 dark:text-slate-300">
            Send a manually confirmed test notification to{' '}
            <strong>{testTarget?.contact_person}</strong> ({testTarget?.full_phone}
            {testTarget?.email ? ` / ${testTarget.email}` : ''}).
          </p>

          <div>
            <Label>Channel</Label>
            <Select
              value={testChannel}
              onChange={(e) => setTestChannel(e.target.value as 'sms' | 'email')}
            >
              <option value="sms">SMS ({testTarget?.full_phone})</option>
              <option value="email" disabled={!testTarget?.email}>
                Email ({testTarget?.email || 'No email configured'})
              </option>
            </Select>
          </div>

          {mode === 'simulation' && (
            <div className="rounded border border-amber-200 bg-amber-50 p-2.5 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
              Simulation mode is active: external sending is suppressed and will be logged as{' '}
              <code>skipped_simulation</code>.
            </div>
          )}

          {testResult && (
            <div className="rounded border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
              <div>
                Result Status: <strong>{testResult.status}</strong>
              </div>
              {testResult.provider_message_id && (
                <div className="mt-1 font-mono text-teal-700 dark:text-teal-400">
                  Provider Message ID: {testResult.provider_message_id}
                </div>
              )}
              {testResult.error_message && (
                <div className="mt-1 text-slate-500">{testResult.error_message}</div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setTestTarget(null)}>
              Close
            </Button>
            <Button variant="primary" onClick={handleConfirmTest} disabled={sendingTest}>
              {sendingTest ? 'Dispatching...' : 'Confirm & Send Test'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
