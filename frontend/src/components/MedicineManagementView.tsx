import React, { useState } from 'react';
import { Download, Edit3, FileText, Info, Pill, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  EmptyState,
  Input,
  Label,
  Modal,
  Select,
} from './ui/primitives.tsx';
import { api } from '../lib/api.ts';
import { formatIST } from '../lib/utils.ts';
import type { Medicine, UserRole } from '../types/index.ts';

interface MedicineManagementViewProps {
  medicines: Medicine[];
  userRole: UserRole;
  defaultManufacturerName: string;
  onCreateMedicine: (payload: Record<string, unknown>) => Promise<void>;
  onUpdateMedicine: (id: string, payload: Record<string, unknown>) => Promise<void>;
  onDeleteMedicine: (id: string) => Promise<void>;
}

const CATEGORIES = [
  'Biologics / Refrigerated Peptide',
  'Vaccines (2–8°C)',
  'Ultra-Cold / Frozen Biologics',
  'Controlled Room Temperature (CRT)',
  'Monoclonal Antibodies',
  'Blood / Plasma Derivatives',
  'Small Molecule Oral / Parenteral',
  'Other Specialty Pharmaceutical',
];

function createBlankMedicineForm(manufacturerName: string) {
  return {
    name: '',
    generic_name: '',
    brand_name: '',
    manufacturer_name: manufacturerName,
    category: CATEGORIES[0],
    dosage_form: '',
    strength: '',
    batch_number: '',
    manufacturing_date: '',
    expiry_date: '',
    quantity: '',
    unit: 'vials',
    description: '',
    packaging_info: '',
    photo_data_url: null as string | null,
    document_name: null as string | null,
    document_mime: null as string | null,
    document_base64: null as string | null,
    min_temp_c: '',
    max_temp_c: '',
    max_excursion_minutes: '',
    max_impact_g: '',
    max_vibration_rms_g: '',
    max_gyro_dps: '',
    special_handling: '',
    cold_chain_required: true,
    authorized_opening_req: '',
    transport_restrictions: '',
    unmonitored_requirements: '',
    reference_doc_name: '',
    validated_by_manufacturer: false,
  };
}

export function MedicineManagementView({
  medicines,
  userRole,
  defaultManufacturerName,
  onCreateMedicine,
  onUpdateMedicine,
  onDeleteMedicine,
}: MedicineManagementViewProps) {
  const canEdit = userRole === 'admin' || userRole === 'manufacturer';
  const [modalOpen, setModalOpen] = useState(false);
  const [editingMed, setEditingMed] = useState<Medicine | null>(null);
  const [form, setForm] = useState(() => createBlankMedicineForm(defaultManufacturerName));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const openCreate = () => {
    setEditingMed(null);
    setForm(createBlankMedicineForm(defaultManufacturerName));
    setError(null);
    setModalOpen(true);
  };

  const openEdit = (m: Medicine) => {
    setEditingMed(m);
    setForm({
      name: m.name,
      generic_name: m.generic_name,
      brand_name: m.brand_name,
      manufacturer_name: m.manufacturer_name,
      category: m.category,
      dosage_form: m.dosage_form,
      strength: m.strength,
      batch_number: m.batch_number,
      manufacturing_date: m.manufacturing_date,
      expiry_date: m.expiry_date,
      quantity: String(m.quantity),
      unit: m.unit,
      description: m.description,
      packaging_info: m.packaging_info,
      photo_data_url: m.photo_data_url,
      document_name: m.document_name,
      document_mime: m.document_mime,
      document_base64: null,
      min_temp_c: String(m.storage.min_temp_c),
      max_temp_c: String(m.storage.max_temp_c),
      max_excursion_minutes: String(m.storage.max_excursion_minutes),
      max_impact_g: String(m.storage.max_impact_g),
      max_vibration_rms_g: String(m.storage.max_vibration_rms_g),
      max_gyro_dps: String(m.storage.max_gyro_dps),
      special_handling: m.storage.special_handling,
      cold_chain_required: m.storage.cold_chain_required,
      authorized_opening_req: m.storage.authorized_opening_req,
      transport_restrictions: m.storage.transport_restrictions,
      unmonitored_requirements: m.storage.unmonitored_requirements,
      reference_doc_name: m.storage.reference_doc_name,
      validated_by_manufacturer: m.storage.validated_by_manufacturer,
    });
    setError(null);
    setModalOpen(true);
  };

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1.8 * 1024 * 1024) {
      setError('Product photograph must be smaller than 1.8 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setForm((prev) => ({ ...prev, photo_data_url: String(reader.result || '') }));
    };
    reader.readAsDataURL(file);
  };

  const handleDocumentUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setError('Supporting document must be smaller than 5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setForm((prev) => ({
        ...prev,
        document_name: file.name,
        document_mime: file.type || 'application/pdf',
        document_base64: String(reader.result || ''),
        reference_doc_name: prev.reference_doc_name || file.name,
      }));
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const minT = Number(form.min_temp_c);
    const maxT = Number(form.max_temp_c);
    if (!Number.isFinite(minT) || !Number.isFinite(maxT) || minT >= maxT) {
      setError('Please enter valid product-specific minimum and maximum temperature limits (min < max).');
      return;
    }
    if (!form.validated_by_manufacturer) {
      setError('You must explicitly validate and approve these product-specific storage thresholds before saving.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        generic_name: form.generic_name.trim(),
        brand_name: form.brand_name.trim(),
        manufacturer_name: form.manufacturer_name.trim(),
        category: form.category,
        dosage_form: form.dosage_form.trim(),
        strength: form.strength.trim(),
        batch_number: form.batch_number.trim(),
        manufacturing_date: form.manufacturing_date,
        expiry_date: form.expiry_date,
        quantity: Number(form.quantity || 0),
        unit: form.unit.trim() || 'vials',
        description: form.description.trim(),
        packaging_info: form.packaging_info.trim(),
        photo_data_url: form.photo_data_url,
        document_name: form.document_name,
        document_mime: form.document_mime,
        document_base64: form.document_base64,
        storage: {
          min_temp_c: minT,
          max_temp_c: maxT,
          max_excursion_minutes: Number(form.max_excursion_minutes),
          max_impact_g: Number(form.max_impact_g),
          max_vibration_rms_g: Number(form.max_vibration_rms_g),
          max_gyro_dps: Number(form.max_gyro_dps),
          special_handling: form.special_handling.trim(),
          cold_chain_required: form.cold_chain_required,
          authorized_opening_req: form.authorized_opening_req.trim(),
          transport_restrictions: form.transport_restrictions.trim(),
          unmonitored_requirements: form.unmonitored_requirements.trim(),
          reference_doc_name: form.reference_doc_name.trim(),
          validated_by_manufacturer: form.validated_by_manufacturer,
        },
      };

      if (editingMed) {
        await onUpdateMedicine(editingMed.id, payload);
      } else {
        await onCreateMedicine(payload);
      }
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save medicine.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Pill className="h-4 w-4 text-teal-700 dark:text-teal-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Registered Pharmaceutical Products &amp; Validated Thresholds ({medicines.length})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Every medicine maintains its own validated cold-chain, impact, vibration, and rotation limits. Thresholds load dynamically when assigned to a shipment.
              </p>
            </div>
          </div>
          {canEdit && (
            <Button variant="primary" size="sm" onClick={openCreate}>
              <Plus className="h-3.5 w-3.5" />
              Register Medicine
            </Button>
          )}
        </CardHeader>

        <CardContent className="p-0">
          {medicines.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Pill className="h-6 w-6" />}
                title="No registered medicines available"
                description="Register a pharmaceutical product with validated storage limits to bind it to shipments."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3 font-medium">Medicine ID &amp; Product</th>
                    <th className="px-4 py-3 font-medium">Batch / Expiry</th>
                    <th className="px-4 py-3 font-medium">Temp Limits</th>
                    <th className="px-4 py-3 font-medium">Motion Limits</th>
                    <th className="px-4 py-3 font-medium">Validation / Docs</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {medicines.map((m) => (
                    <tr key={m.id}>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          {m.photo_data_url && (
                            <img
                              src={m.photo_data_url}
                              alt={m.name}
                              className="h-9 w-9 rounded border border-slate-200 object-cover dark:border-slate-700"
                            />
                          )}
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                              <span>{m.name}</span>
                              {m.is_example && <Badge variant="warning">Example Data</Badge>}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500">
                              {m.medicine_code} · {m.brand_name || m.generic_name || m.category}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {m.manufacturer_name} · {m.dosage_form} {m.strength}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-mono font-medium">{m.batch_number}</div>
                        <div className="text-[11px] text-slate-500">
                          Qty: {m.quantity} {m.unit}
                        </div>
                        {m.expiry_date && (
                          <div className="text-[11px] text-slate-400">Exp: {m.expiry_date}</div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-mono font-semibold text-teal-700 dark:text-teal-400">
                          {m.storage.min_temp_c.toFixed(1)}°C to {m.storage.max_temp_c.toFixed(1)}°C
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Max excursion: {m.storage.max_excursion_minutes} min
                        </div>
                        {m.storage.unmonitored_requirements && (
                          <div className="mt-0.5 max-w-xs text-[10px] text-amber-700 dark:text-amber-400">
                            Unmonitored by hardware: {m.storage.unmonitored_requirements}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px]">
                        <div>Impact: &le; {m.storage.max_impact_g} g</div>
                        <div>Vibration: &le; {m.storage.max_vibration_rms_g} g RMS</div>
                        <div>Rotation: &le; {m.storage.max_gyro_dps} °/s</div>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={m.storage.validated_by_manufacturer ? 'normal' : 'warning'}>
                          <ShieldCheck className="h-3 w-3" />
                          {m.storage.validated_by_manufacturer ? 'Validated' : 'Unvalidated'}
                        </Badge>
                        {m.storage.validated_at && (
                          <div className="mt-1 text-[10px] text-slate-400">
                            {formatIST(m.storage.validated_at)}
                          </div>
                        )}
                        {m.has_document && (
                          <a
                            href={api.getMedicineDocumentUrl(m.id)}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:underline dark:text-teal-400"
                          >
                            <Download className="h-3 w-3" />
                            {m.document_name || 'Spec Doc'}
                          </a>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {canEdit && (
                          <div className="inline-flex gap-1">
                            <Button size="sm" variant="ghost" onClick={() => openEdit(m)} title="Edit medicine">
                              <Edit3 className="h-3.5 w-3.5" />
                            </Button>
                            {(!m.is_example || userRole === 'admin') && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => onDeleteMedicine(m.id)}
                                title="Delete medicine"
                              >
                                <Trash2 className="h-3.5 w-3.5 text-red-600" />
                              </Button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Registration / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          editingMed
            ? `Edit Medicine (${editingMed.medicine_code})`
            : 'Register New Pharmaceutical Product'
        }
        maxWidth="max-w-4xl"
      >
        <form onSubmit={handleSubmit} className="space-y-5">
          {error && (
            <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
              {error}
            </div>
          )}

          {/* Product Information */}
          <div className="space-y-3">
            <h4 className="border-b border-slate-200 pb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-600 dark:border-slate-800 dark:text-slate-300">
              1. Product Information {editingMed ? `(${editingMed.medicine_code})` : '(Medicine ID auto-generated)'}
            </h4>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <Label>Medicine Name *</Label>
                <Input
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. Adalimumab 40mg/0.4mL"
                />
              </div>
              <div>
                <Label>Generic Name</Label>
                <Input
                  value={form.generic_name}
                  onChange={(e) => setForm({ ...form, generic_name: e.target.value })}
                />
              </div>
              <div>
                <Label>Brand Name</Label>
                <Input
                  value={form.brand_name}
                  onChange={(e) => setForm({ ...form, brand_name: e.target.value })}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <Label>Manufacturer Name *</Label>
                <Input
                  required
                  value={form.manufacturer_name}
                  onChange={(e) => setForm({ ...form, manufacturer_name: e.target.value })}
                />
              </div>
              <div>
                <Label>Medicine Category *</Label>
                <Select
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label>Dosage Form &amp; Strength</Label>
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    value={form.dosage_form}
                    onChange={(e) => setForm({ ...form, dosage_form: e.target.value })}
                    placeholder="Injection"
                  />
                  <Input
                    value={form.strength}
                    onChange={(e) => setForm({ ...form, strength: e.target.value })}
                    placeholder="40 mg/mL"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div>
                <Label>Batch Number *</Label>
                <Input
                  required
                  value={form.batch_number}
                  onChange={(e) => setForm({ ...form, batch_number: e.target.value })}
                />
              </div>
              <div>
                <Label>Manufacturing Date</Label>
                <Input
                  type="date"
                  value={form.manufacturing_date}
                  onChange={(e) => setForm({ ...form, manufacturing_date: e.target.value })}
                />
              </div>
              <div>
                <Label>Expiry Date</Label>
                <Input
                  type="date"
                  value={form.expiry_date}
                  onChange={(e) => setForm({ ...form, expiry_date: e.target.value })}
                />
              </div>
              <div>
                <Label>Quantity &amp; Unit</Label>
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    type="number"
                    min="0"
                    value={form.quantity}
                    onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                    placeholder="100"
                  />
                  <Input
                    value={form.unit}
                    onChange={(e) => setForm({ ...form, unit: e.target.value })}
                    placeholder="vials"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <Label>Product Description</Label>
                <Input
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="Biologic therapeutic details"
                />
              </div>
              <div>
                <Label>Packaging Information</Label>
                <Input
                  value={form.packaging_info}
                  onChange={(e) => setForm({ ...form, packaging_info: e.target.value })}
                  placeholder="Insulated EPS box with PCM packs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <Label>Optional Product Photograph</Label>
                <Input type="file" accept="image/*" onChange={handlePhotoUpload} />
              </div>
              <div>
                <Label>Optional Supporting Specification Document</Label>
                <Input
                  type="file"
                  accept=".pdf,.txt,.doc,.docx,.png,.jpg,.jpeg"
                  onChange={handleDocumentUpload}
                />
                {form.document_name && (
                  <div className="mt-1 flex items-center gap-1 text-[11px] text-teal-700 dark:text-teal-400">
                    <FileText className="h-3 w-3" />
                    <span>Attached: {form.document_name}</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Storage and Handling Requirements */}
          <div className="space-y-3">
            <h4 className="border-b border-slate-200 pb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-600 dark:border-slate-800 dark:text-slate-300">
              2. Validated Storage &amp; Handling Requirements (Product-Specific — No Universal Defaults)
            </h4>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <Label>Min Permissible Temp (°C) *</Label>
                <Input
                  type="number"
                  step="0.1"
                  required
                  value={form.min_temp_c}
                  onChange={(e) => setForm({ ...form, min_temp_c: e.target.value })}
                  placeholder="Enter validated min °C"
                />
              </div>
              <div>
                <Label>Max Permissible Temp (°C) *</Label>
                <Input
                  type="number"
                  step="0.1"
                  required
                  value={form.max_temp_c}
                  onChange={(e) => setForm({ ...form, max_temp_c: e.target.value })}
                  placeholder="Enter validated max °C"
                />
              </div>
              <div>
                <Label>Max Excursion Duration (minutes) *</Label>
                <Input
                  type="number"
                  step="1"
                  min="1"
                  required
                  value={form.max_excursion_minutes}
                  onChange={(e) => setForm({ ...form, max_excursion_minutes: e.target.value })}
                  placeholder="e.g. 15"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <Label>Max Allowable Impact (g) *</Label>
                <Input
                  type="number"
                  step="0.1"
                  min="1.1"
                  required
                  value={form.max_impact_g}
                  onChange={(e) => setForm({ ...form, max_impact_g: e.target.value })}
                  placeholder="e.g. 2.4"
                />
              </div>
              <div>
                <Label>Max Allowable Vibration RMS (g) *</Label>
                <Input
                  type="number"
                  step="0.05"
                  min="0.05"
                  required
                  value={form.max_vibration_rms_g}
                  onChange={(e) => setForm({ ...form, max_vibration_rms_g: e.target.value })}
                  placeholder="e.g. 0.35"
                />
                <p className="mt-0.5 text-[10px] text-slate-400">
                  Evaluated at ESP32 serial packet rate (~1 Hz RMS); not high-frequency modal vibration.
                </p>
              </div>
              <div>
                <Label>Max Rotational Velocity (°/s) *</Label>
                <Input
                  type="number"
                  step="1"
                  min="5"
                  required
                  value={form.max_gyro_dps}
                  onChange={(e) => setForm({ ...form, max_gyro_dps: e.target.value })}
                  placeholder="e.g. 60"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <Label>Special Handling Instructions</Label>
                <Input
                  value={form.special_handling}
                  onChange={(e) => setForm({ ...form, special_handling: e.target.value })}
                  placeholder="Keep upright; avoid freezing"
                />
              </div>
              <div>
                <Label>Authorized Container Opening Requirements</Label>
                <Input
                  value={form.authorized_opening_req}
                  onChange={(e) => setForm({ ...form, authorized_opening_req: e.target.value })}
                  placeholder="Seal check only at receiving pharmacy"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <Label>Transportation Restrictions</Label>
                <Input
                  value={form.transport_restrictions}
                  onChange={(e) => setForm({ ...form, transport_restrictions: e.target.value })}
                  placeholder="No non-insulated cargo holds"
                />
              </div>
              <div>
                <Label>Reference / Specification Document Name</Label>
                <Input
                  value={form.reference_doc_name}
                  onChange={(e) => setForm({ ...form, reference_doc_name: e.target.value })}
                  placeholder="SOP-COLD-2026.pdf"
                />
              </div>
            </div>

            <div>
              <Label>Additional Unmonitored Environmental Requirements (Humidity / Light / Pressure)</Label>
              <Input
                value={form.unmonitored_requirements}
                onChange={(e) => setForm({ ...form, unmonitored_requirements: e.target.value })}
                placeholder="e.g. Relative humidity < 65% RH, protect from UV light"
              />
              <div className="mt-1 flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-400">
                <Info className="h-3.5 w-3.5 shrink-0" />
                <span>
                  Note: Parameters recorded here (such as humidity or light exposure) are documented for compliance only and are not currently monitored by the existing ESP32 hardware.
                </span>
              </div>
            </div>

            <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950">
              <label className="flex items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={form.cold_chain_required}
                  onChange={(e) => setForm({ ...form, cold_chain_required: e.target.checked })}
                />
                Cold-chain temperature control required for this medicine
              </label>
              <label className="flex items-center gap-2 font-semibold text-teal-800 dark:text-teal-300">
                <input
                  type="checkbox"
                  checked={form.validated_by_manufacturer}
                  onChange={(e) =>
                    setForm({ ...form, validated_by_manufacturer: e.target.checked })
                  }
                />
                I confirm these product-specific thresholds have been explicitly validated against manufacturer stability specifications.
              </label>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Saving...' : editingMed ? 'Save Medicine Profile' : 'Register Medicine'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

