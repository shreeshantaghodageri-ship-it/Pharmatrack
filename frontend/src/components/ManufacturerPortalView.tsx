import { Building2, Pill, Package, Users, ShieldCheck, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Badge, Button, Card, CardContent, CardHeader } from './ui/primitives.tsx';
import { formatIST } from '../lib/utils.ts';
import type { AlertRecord, AuthUser, Contact, Medicine, NavTab, Shipment } from '../types/index.ts';

interface ManufacturerPortalViewProps {
  user: AuthUser;
  medicines: Medicine[];
  shipments: Shipment[];
  contacts: Contact[];
  alerts: AlertRecord[];
  onNavigate: (tab: NavTab) => void;
  onActivateShipment: (id: string) => Promise<void>;
}

export function ManufacturerPortalView({
  user,
  medicines,
  shipments,
  contacts,
  alerts,
  onNavigate,
  onActivateShipment,
}: ManufacturerPortalViewProps) {
  const ownMedicines = medicines.filter((m) => !m.is_example);
  const exampleMedicines = medicines.filter((m) => m.is_example);
  const activeShipment = shipments.find((s) => s.is_active) || shipments[0] || null;
  const openAlerts = alerts.filter((a) => !a.acknowledged);
  const realContacts = contacts.filter((c) => !c.is_placeholder);

  return (
    <div className="space-y-5">
      {/* Portal Header */}
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
          <div className="flex items-start gap-3">
            <div className="rounded-lg border border-teal-200 bg-teal-50 p-2.5 text-teal-700 dark:border-teal-900/60 dark:bg-teal-950/60 dark:text-teal-300">
              <Building2 className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Manufacturer Portal — {user.company_name || user.name}
                </h1>
                <Badge variant="teal">{user.role.toUpperCase()}</Badge>
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Register validated pharmaceutical profiles, configure product-specific cold-chain thresholds, dispatch shipments, and assign stakeholder contacts.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button variant="primary" size="sm" onClick={() => onNavigate('medicines')}>
              <Pill className="h-3.5 w-3.5" />
              Register / Manage Medicines
            </Button>
            <Button variant="outline" size="sm" onClick={() => onNavigate('shipments')}>
              <Package className="h-3.5 w-3.5" />
              Manage Shipments
            </Button>
            <Button variant="outline" size="sm" onClick={() => onNavigate('contacts')}>
              <Users className="h-3.5 w-3.5" />
              Manage Contacts
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Summary KPIs */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Registered Medicines
            </div>
            <div className="mt-2 text-2xl font-semibold text-slate-900 dark:text-slate-100">
              {ownMedicines.length}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              +{exampleMedicines.length} labelled example profile
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Managed Shipments
            </div>
            <div className="mt-2 text-2xl font-semibold text-slate-900 dark:text-slate-100">
              {shipments.length}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Active on dashboard: {activeShipment ? activeShipment.code : 'None'}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Verified Stakeholder Contacts
            </div>
            <div className="mt-2 text-2xl font-semibold text-slate-900 dark:text-slate-100">
              {realContacts.length}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              {contacts.length - realContacts.length} placeholder contacts excluded from real SMS
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Unacknowledged Alerts
            </div>
            <div className="mt-2 text-2xl font-semibold text-slate-900 dark:text-slate-100">
              {openAlerts.length}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              {openAlerts.filter((a) => a.severity === 'critical').length} critical severity
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Active Shipment Medicine Specification & Threshold Binding */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-teal-700 dark:text-teal-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Active Dashboard Shipment &amp; Threshold Binding
              </h2>
            </div>
            {activeShipment && <Badge variant="teal">{activeShipment.code}</Badge>}
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {!activeShipment ? (
              <p className="text-slate-500">No shipment currently active on the live dashboard.</p>
            ) : (
              <>
                <div className="flex justify-between border-b border-slate-100 pb-2 dark:border-slate-800">
                  <span className="text-slate-500">Medicine</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {activeShipment.medicine?.name || activeShipment.product_name}
                    {activeShipment.medicine?.is_example && (
                      <Badge variant="warning" className="ml-2">Example Data</Badge>
                    )}
                  </span>
                </div>
                <div className="flex justify-between border-b border-slate-100 pb-2 dark:border-slate-800">
                  <span className="text-slate-500">Batch &amp; Quantity</span>
                  <span className="font-mono">
                    {activeShipment.batch_number} · {activeShipment.quantity} {activeShipment.unit}
                  </span>
                </div>
                <div className="flex justify-between border-b border-slate-100 pb-2 dark:border-slate-800">
                  <span className="text-slate-500">Temperature Limits</span>
                  <span className="font-mono font-semibold text-teal-700 dark:text-teal-400">
                    {activeShipment.min_temp.toFixed(1)}°C to {activeShipment.max_temp.toFixed(1)}°C
                  </span>
                </div>
                <div className="flex justify-between border-b border-slate-100 pb-2 dark:border-slate-800">
                  <span className="text-slate-500">Impact / Vibration / Gyro Limits</span>
                  <span className="font-mono">
                    {activeShipment.medicine
                      ? `${activeShipment.medicine.storage.max_impact_g}g · ${activeShipment.medicine.storage.max_vibration_rms_g}g RMS · ${activeShipment.medicine.storage.max_gyro_dps}°/s`
                      : 'Global defaults'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Assigned Device</span>
                  <span className="font-mono font-medium">{activeShipment.device_id}</span>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Quick Shipment Activation
            </h2>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {shipments.length === 0 ? (
              <p className="text-xs text-slate-500">Create a shipment to monitor live telemetry.</p>
            ) : (
              shipments.slice(0, 5).map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-slate-200 p-2.5 text-xs dark:border-slate-800"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                      <span>{s.code}</span>
                      <span className="truncate font-normal text-slate-500">
                        {s.medicine?.name || s.product_name}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {s.min_temp}°C–{s.max_temp}°C · Updated {formatIST(s.updated_at)}
                    </div>
                  </div>
                  {s.is_active ? (
                    <Badge variant="normal">
                      <CheckCircle2 className="h-3 w-3" />
                      Active
                    </Badge>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => onActivateShipment(s.id)}>
                      Activate
                    </Button>
                  )}
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      {openAlerts.length > 0 && (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Recent Unacknowledged Shipment Alerts
              </h2>
            </div>
            <Button size="sm" variant="outline" onClick={() => onNavigate('alerts')}>
              Open Alert History
            </Button>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {openAlerts.slice(0, 4).map((a) => (
              <div
                key={a.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 px-3 py-2 dark:border-slate-800"
              >
                <div className="flex items-center gap-2">
                  <Badge variant={a.severity === 'critical' ? 'critical' : 'warning'}>
                    {a.severity.toUpperCase()}
                  </Badge>
                  <span className="font-semibold">{a.title}</span>
                  <span className="text-slate-500">— {a.reason}</span>
                </div>
                <span className="font-mono text-[11px] text-slate-500">{formatIST(a.detected_at)}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

