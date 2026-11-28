import React, { useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Edit3,
  Lock,
  LockOpen,
  Package,
  Plus,
  Radio,
  ClipboardCheck,
} from 'lucide-react';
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
import type { Contact, Medicine, Shipment, ShipmentStatus, UserRole } from '../types/index.ts';

interface ShipmentManagementViewProps {
  shipments: Shipment[];
  medicines: Medicine[];
  contacts: Contact[];
  userRole: UserRole;
  selectedShipmentId: string;
  onSelectShipment: (id: string) => void;
  onCreateShipment: (payload: Partial<Shipment>) => Promise<void>;
  onUpdateShipment: (id: string, payload: Partial<Shipment>) => Promise<void>;
  onActivateShipment: (id: string) => Promise<void>;
  onAcknowledgeReceipt: (id: string, note: string, markDelivered: boolean) => Promise<void>;
  onArchiveShipment: (id: string) => Promise<void>;
  onToggleAuthorizedOpening: (id: string, enabled: boolean, durationMinutes?: number) => Promise<void>;
}

const STATUS_OPTIONS: Array<{ value: ShipmentStatus; label: string }> = [
  { value: 'preparing', label: 'Preparing' },
  { value: 'ready_for_dispatch', label: 'Ready for Dispatch' },
  { value: 'in_transit', label: 'In Transit' },
  { value: 'warning', label: 'Warning' },
  { value: 'critical_anomaly', label: 'Critical Anomaly' },
  { value: 'delivered', label: 'Delivered' },
  { value: 'under_inspection', label: 'Under Inspection' },
];

function createEmptyForm() {
  return {
    code: '',
    medicine_id: '',
    product_name: '',
    batch_number: '',
    quantity: '100',
    unit: 'vials',
    manufacturer_id: '',
    retailer_id: '',
    assigned_contact_ids: [] as string[],
    source: '',
    destination: '',
    authorized_route: '',
    special_instructions: '',
    dispatch_time: '',
    expected_delivery_time: '',
    min_temp: '',
    max_temp: '',
    status: 'preparing' as ShipmentStatus,
    device_id: 'PT-001',
    geofence_center_lat: '12.9716',
    geofence_center_lng: '77.5946',
    geofence_radius_m: '6500',
    authorized_opening: false,
    hall_closed_value: 0 as 0 | 1,
    is_active: true,
  };
}

export function ShipmentManagementView({
  shipments,
  medicines,
  contacts,
  userRole,
  selectedShipmentId,
  onSelectShipment,
  onCreateShipment,
  onUpdateShipment,
  onActivateShipment,
  onAcknowledgeReceipt,
  onArchiveShipment,
  onToggleAuthorizedOpening,
}: ShipmentManagementViewProps) {
  const canEdit = userRole === 'admin' || userRole === 'manufacturer';
  const canAckReceipt = userRole === 'admin' || userRole === 'retailer';

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(createEmptyForm);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [receiptTarget, setReceiptTarget] = useState<Shipment | null>(null);
  const [receiptNote, setReceiptNote] = useState('');
  const [receiptMarkDelivered, setReceiptMarkDelivered] = useState(true);

  const manufacturers = contacts.filter((c) => c.role === 'manufacturer');
  const retailers = contacts.filter((c) => c.role === 'retailer');
  const validatedMedicines = medicines.filter((m) => m.storage.validated_by_manufacturer);

  const applyMedicineSelection = (medId: string) => {
    const med = medicines.find((m) => m.id === medId);
    if (!med) {
      setForm((prev) => ({ ...prev, medicine_id: '', min_temp: '', max_temp: '' }));
      return;
    }
    setForm((prev) => ({
      ...prev,
      medicine_id: med.id,
      product_name: med.name,
      batch_number: med.batch_number,
      quantity: String(med.quantity || prev.quantity),
      unit: med.unit || prev.unit,
      min_temp: String(med.storage.min_temp_c),
      max_temp: String(med.storage.max_temp_c),
      special_instructions: prev.special_instructions || med.storage.special_handling,
    }));
  };

  const openCreate = () => {
    setEditingId(null);
    const nonExampleMeds = validatedMedicines.filter((m) => !m.is_example);
    const defaultMed = nonExampleMeds[0] || null;
    const base = createEmptyForm();
    setForm({
      ...base,
      code: `PT-${String(shipments.length + 1).padStart(3, '0')}`,
      medicine_id: defaultMed?.id || '',
      product_name: defaultMed?.name || '',
      batch_number: defaultMed?.batch_number || '',
      quantity: defaultMed ? String(defaultMed.quantity) : '100',
      unit: defaultMed?.unit || 'vials',
      min_temp: defaultMed ? String(defaultMed.storage.min_temp_c) : '',
      max_temp: defaultMed ? String(defaultMed.storage.max_temp_c) : '',
      manufacturer_id: manufacturers.find((m) => !m.is_placeholder)?.id || manufacturers[0]?.id || '',
      retailer_id: retailers.find((r) => !r.is_placeholder)?.id || retailers[0]?.id || '',
    });
    setError(null);
    setModalOpen(true);
  };

  const openEdit = (s: Shipment) => {
    setEditingId(s.id);
    setForm({
      code: s.code,
      medicine_id: s.medicine_id || '',
      product_name: s.product_name,
      batch_number: s.batch_number,
      quantity: String(s.quantity || 100),
      unit: s.unit || 'units',
      manufacturer_id: s.manufacturer_id || '',
      retailer_id: s.retailer_id || '',
      assigned_contact_ids: s.assigned_contact_ids || [],
      source: s.source,
      destination: s.destination,
      authorized_route: s.authorized_route || '',
      special_instructions: s.special_instructions || '',
      dispatch_time: s.dispatch_time ? s.dispatch_time.slice(0, 16) : '',
      expected_delivery_time: s.expected_delivery_time ? s.expected_delivery_time.slice(0, 16) : '',
      min_temp: String(s.min_temp),
      max_temp: String(s.max_temp),
      status: s.status,
      device_id: s.device_id,
      geofence_center_lat: s.geofence_center_lat !== null ? String(s.geofence_center_lat) : '',
      geofence_center_lng: s.geofence_center_lng !== null ? String(s.geofence_center_lng) : '',
      geofence_radius_m: String(s.geofence_radius_m),
      authorized_opening: s.authorized_opening,
      hall_closed_value: s.hall_closed_value,
      is_active: s.is_active,
    });
    setError(null);
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!form.medicine_id && (!form.min_temp || !form.max_temp)) {
      setError('Select a registered medicine or explicitly configure min/max storage temperatures.');
      return;
    }

    setSaving(true);
    try {
      const assignedIds = Array.from(
        new Set(
          [...form.assigned_contact_ids, form.manufacturer_id, form.retailer_id].filter(Boolean)
        )
      );

      const payload: Partial<Shipment> = {
        code: form.code.trim(),
        medicine_id: form.medicine_id || null,
        product_name: form.product_name.trim(),
        batch_number: form.batch_number.trim(),
        quantity: Number(form.quantity || 0),
        unit: form.unit.trim() || 'units',
        manufacturer_id: form.manufacturer_id || null,
        retailer_id: form.retailer_id || null,
        assigned_contact_ids: assignedIds,
        source: form.source.trim(),
        destination: form.destination.trim(),
        authorized_route: form.authorized_route.trim(),
        special_instructions: form.special_instructions.trim(),
        dispatch_time: form.dispatch_time ? new Date(form.dispatch_time).toISOString() : null,
        expected_delivery_time: form.expected_delivery_time
          ? new Date(form.expected_delivery_time).toISOString()
          : null,
        min_temp: form.min_temp ? Number(form.min_temp) : undefined,
        max_temp: form.max_temp ? Number(form.max_temp) : undefined,
        status: form.status,
        device_id: form.device_id.trim(),
        geofence_center_lat: form.geofence_center_lat ? Number(form.geofence_center_lat) : null,
        geofence_center_lng: form.geofence_center_lng ? Number(form.geofence_center_lng) : null,
        geofence_radius_m: Number(form.geofence_radius_m) || 2500,
        authorized_opening: form.authorized_opening,
        hall_closed_value: form.hall_closed_value,
        is_active: form.is_active,
      };

      if (editingId) {
        await onUpdateShipment(editingId, payload);
      } else {
        await onCreateShipment(payload);
      }
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save shipment');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Package className="h-4 w-4 text-teal-700 dark:text-teal-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Pharmaceutical Shipments &amp; Cold-Chain Bindings ({shipments.length})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Bind registered medicines, ESP32 devices, stakeholder contacts, and activate shipments for live anomaly monitoring.
              </p>
            </div>
          </div>
          {canEdit && (
            <Button variant="primary" size="sm" onClick={openCreate}>
              <Plus className="h-3.5 w-3.5" />
              New Shipment
            </Button>
          )}
        </CardHeader>

        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium">Shipment &amp; Dashboard</th>
                  <th className="px-4 py-3 font-medium">Registered Medicine / Batch</th>
                  <th className="px-4 py-3 font-medium">Route &amp; Contacts</th>
                  <th className="px-4 py-3 font-medium">Safe Temp</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Security &amp; Receipt</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {shipments.map((s) => {
                  const isSelected = s.id === selectedShipmentId;
                  return (
                    <tr
                      key={s.id}
                      className={isSelected ? 'bg-teal-50/40 dark:bg-teal-950/20' : undefined}
                    >
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            onClick={() => onSelectShipment(s.id)}
                            className="text-left font-semibold text-teal-700 hover:underline dark:text-teal-400"
                          >
                            {s.code}
                          </button>
                          {s.is_active && (
                            <Badge variant="teal">
                              <Radio className="h-3 w-3" />
                              Live
                            </Badge>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500">Device: {s.device_id}</div>
                        {canEdit && !s.is_active && (
                          <button
                            onClick={() => onActivateShipment(s.id)}
                            className="mt-1 text-[11px] font-medium text-teal-700 hover:underline dark:text-teal-400"
                          >
                            Activate on Live Dashboard
                          </button>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-900 dark:text-slate-100">
                          <span>{s.medicine?.name || s.product_name}</span>
                          {s.medicine?.is_example && <Badge variant="warning">Example</Badge>}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Batch: {s.batch_number} · {s.quantity} {s.unit}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="max-w-xs truncate text-slate-700 dark:text-slate-300">
                          {s.source} → {s.destination}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {s.assigned_contact_ids?.length || 0} assigned contacts
                        </div>
                        {s.dispatch_time && (
                          <div className="text-[10px] text-slate-400">
                            Dispatched: {formatIST(s.dispatch_time)}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono font-medium">
                        {s.min_temp.toFixed(1)}°C to {s.max_temp.toFixed(1)}°C
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          variant={
                            s.status === 'critical_anomaly'
                              ? 'critical'
                              : s.status === 'warning'
                                ? 'warning'
                                : s.status === 'delivered'
                                  ? 'normal'
                                  : s.status === 'in_transit'
                                    ? 'teal'
                                    : 'neutral'
                          }
                        >
                          {s.status.replace(/_/g, ' ')}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 space-y-1.5">
                        {canEdit ? (
                          <Button
                            size="sm"
                            variant={s.authorized_opening ? 'secondary' : 'outline'}
                            onClick={() =>
                              onToggleAuthorizedOpening(
                                s.id,
                                !s.authorized_opening,
                                !s.authorized_opening ? 15 : 0
                              )
                            }
                          >
                            {s.authorized_opening ? (
                              <>
                                <LockOpen className="h-3.5 w-3.5" />
                                Authorized Open
                              </>
                            ) : (
                              <>
                                <Lock className="h-3.5 w-3.5" />
                                Sealed
                              </>
                            )}
                          </Button>
                        ) : (
                          <Badge variant={s.authorized_opening ? 'warning' : 'normal'}>
                            {s.container_security_status}
                          </Badge>
                        )}
                        {s.retailer_acknowledged ? (
                          <div className="flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="h-3 w-3" />
                            <span>Receipt Ack ({s.retailer_acknowledged_by})</span>
                          </div>
                        ) : (
                          canAckReceipt && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setReceiptTarget(s);
                                setReceiptNote('');
                                setReceiptMarkDelivered(true);
                              }}
                            >
                              <ClipboardCheck className="h-3.5 w-3.5" />
                              Acknowledge Receipt
                            </Button>
                          )
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {canEdit && (
                          <div className="inline-flex gap-1.5">
                            <Button size="sm" variant="ghost" onClick={() => openEdit(s)}>
                              <Edit3 className="h-3.5 w-3.5" />
                            </Button>
                            {s.status !== 'archived' && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => onArchiveShipment(s.id)}
                                title="Archive shipment"
                              >
                                <Archive className="h-3.5 w-3.5" />
                              </Button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Create / Edit Shipment Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? 'Edit Shipment Profile' : 'Create Pharmaceutical Shipment'}
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <Label>Shipment ID / Code *</Label>
              <Input
                required
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                placeholder="PT-002"
              />
            </div>
            <div>
              <Label>Assigned ESP32 Device *</Label>
              <Input
                required
                value={form.device_id}
                onChange={(e) => setForm({ ...form, device_id: e.target.value })}
                placeholder="PT-001"
              />
            </div>
            <div>
              <Label>Shipment Status</Label>
              <Select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as ShipmentStatus })}
              >
                {STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label>Select Registered Medicine</Label>
              <Select
                value={form.medicine_id}
                onChange={(e) => applyMedicineSelection(e.target.value)}
              >
                <option value="">— Custom / Manual Thresholds —</option>
                {validatedMedicines.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.medicine_code} — {m.name} ({m.storage.min_temp_c}°C to {m.storage.max_temp_c}°C)
                  </option>
                ))}
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label>Quantity</Label>
                <Input
                  type="number"
                  min="0"
                  value={form.quantity}
                  onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                />
              </div>
              <div>
                <Label>Unit</Label>
                <Input
                  value={form.unit}
                  onChange={(e) => setForm({ ...form, unit: e.target.value })}
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label>Product / Medicine Name *</Label>
              <Input
                required
                value={form.product_name}
                onChange={(e) => setForm({ ...form, product_name: e.target.value })}
              />
            </div>
            <div>
              <Label>Batch Number *</Label>
              <Input
                required
                value={form.batch_number}
                onChange={(e) => setForm({ ...form, batch_number: e.target.value })}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label>Primary Manufacturer Contact</Label>
              <Select
                value={form.manufacturer_id}
                onChange={(e) => setForm({ ...form, manufacturer_id: e.target.value })}
              >
                <option value="">— Select Manufacturer Contact —</option>
                {manufacturers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.company_name} — {m.contact_person} {m.is_placeholder ? '(Placeholder)' : ''}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label>Primary Retailer Contact</Label>
              <Select
                value={form.retailer_id}
                onChange={(e) => setForm({ ...form, retailer_id: e.target.value })}
              >
                <option value="">— Select Retailer Contact —</option>
                {retailers.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.company_name} — {r.contact_person} {r.is_placeholder ? '(Placeholder)' : ''}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          {contacts.length > 0 && (
            <div>
              <Label>Additional Assigned Notification Contacts</Label>
              <div className="grid max-h-28 grid-cols-1 gap-1.5 overflow-y-auto rounded border border-slate-200 p-2 text-xs dark:border-slate-800 sm:grid-cols-2">
                {contacts.map((c) => {
                  const checked =
                    form.assigned_contact_ids.includes(c.id) ||
                    form.manufacturer_id === c.id ||
                    form.retailer_id === c.id;
                  return (
                    <label key={c.id} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setForm((prev) => ({
                            ...prev,
                            assigned_contact_ids: checked
                              ? prev.assigned_contact_ids.filter((x) => x !== c.id)
                              : [...prev.assigned_contact_ids, c.id],
                          }));
                        }}
                      />
                      <span className="truncate">
                        [{c.role.slice(0, 3).toUpperCase()}] {c.contact_person} ({c.full_phone})
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label>Source Facility *</Label>
              <Input
                required
                value={form.source}
                onChange={(e) => setForm({ ...form, source: e.target.value })}
              />
            </div>
            <div>
              <Label>Destination Facility *</Label>
              <Input
                required
                value={form.destination}
                onChange={(e) => setForm({ ...form, destination: e.target.value })}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label>Authorized Transportation Route</Label>
              <Input
                value={form.authorized_route}
                onChange={(e) => setForm({ ...form, authorized_route: e.target.value })}
                placeholder="Highway corridor / hubs"
              />
            </div>
            <div>
              <Label>Special Instructions</Label>
              <Input
                value={form.special_instructions}
                onChange={(e) => setForm({ ...form, special_instructions: e.target.value })}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label>Dispatch Date &amp; Time</Label>
              <Input
                type="datetime-local"
                value={form.dispatch_time}
                onChange={(e) => setForm({ ...form, dispatch_time: e.target.value })}
              />
            </div>
            <div>
              <Label>Estimated Delivery Date &amp; Time</Label>
              <Input
                type="datetime-local"
                value={form.expected_delivery_time}
                onChange={(e) => setForm({ ...form, expected_delivery_time: e.target.value })}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div>
              <Label>Min Temp (°C) *</Label>
              <Input
                type="number"
                step="0.1"
                required
                disabled={Boolean(form.medicine_id)}
                value={form.min_temp}
                onChange={(e) => setForm({ ...form, min_temp: e.target.value })}
              />
            </div>
            <div>
              <Label>Max Temp (°C) *</Label>
              <Input
                type="number"
                step="0.1"
                required
                disabled={Boolean(form.medicine_id)}
                value={form.max_temp}
                onChange={(e) => setForm({ ...form, max_temp: e.target.value })}
              />
            </div>
            <div>
              <Label>Geofence Center Lat</Label>
              <Input
                type="number"
                step="0.000001"
                value={form.geofence_center_lat}
                onChange={(e) => setForm({ ...form, geofence_center_lat: e.target.value })}
              />
            </div>
            <div>
              <Label>Geofence Radius (m)</Label>
              <Input
                type="number"
                value={form.geofence_radius_m}
                onChange={(e) => setForm({ ...form, geofence_radius_m: e.target.value })}
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
            />
            Activate this shipment on the live monitoring dashboard immediately
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Saving...' : editingId ? 'Update Shipment' : 'Create Shipment'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Retailer Receipt Acknowledgment Modal */}
      <Modal
        open={receiptTarget !== null}
        onClose={() => setReceiptTarget(null)}
        title={`Acknowledge Receipt — ${receiptTarget?.code || ''}`}
      >
        <div className="space-y-4 text-xs">
          <p className="text-slate-600 dark:text-slate-300">
            Confirm physical inspection and receipt of{' '}
            <strong>{receiptTarget?.medicine?.name || receiptTarget?.product_name}</strong> (Batch{' '}
            <code>{receiptTarget?.batch_number}</code>).
          </p>
          <div>
            <Label>Inspection &amp; Handover Note</Label>
            <Input
              value={receiptNote}
              onChange={(e) => setReceiptNote(e.target.value)}
              placeholder="e.g. Thermal seal intact; cold box received at 4.6°C"
            />
          </div>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={receiptMarkDelivered}
              onChange={(e) => setReceiptMarkDelivered(e.target.checked)}
            />
            Mark shipment status as Delivered
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setReceiptTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={async () => {
                if (!receiptTarget) return;
                await onAcknowledgeReceipt(receiptTarget.id, receiptNote, receiptMarkDelivered);
                setReceiptTarget(null);
              }}
            >
              Confirm Receipt
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
