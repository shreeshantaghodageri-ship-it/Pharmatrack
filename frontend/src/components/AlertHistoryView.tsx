import { useMemo, useState } from 'react';
import { BellRing, Check, Download, Search } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  EmptyState,
  Input,
  Modal,
  Select,
} from './ui/primitives.tsx';
import { formatIST } from '../lib/utils.ts';
import type { AlertRecord, DataMode } from '../types/index.ts';

interface AlertHistoryViewProps {
  alerts: AlertRecord[];
  mode: DataMode;
  onAcknowledge: (id: string, note: string) => Promise<void>;
}

export function AlertHistoryView({ alerts, mode, onAcknowledge }: AlertHistoryViewProps) {
  const [search, setSearch] = useState('');
  const [severityFilter, setSeverityFilter] = useState('all');
  const [ackFilter, setAckFilter] = useState('all');
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest' | 'severity'>('newest');
  const [ackTarget, setAckTarget] = useState<AlertRecord | null>(null);
  const [ackNote, setAckNote] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = alerts.filter((a) => {
      if (severityFilter !== 'all' && a.severity !== severityFilter) return false;
      if (ackFilter === 'unacknowledged' && a.acknowledged) return false;
      if (ackFilter === 'acknowledged' && !a.acknowledged) return false;
      if (!q) return true;
      return (
        a.event_code.toLowerCase().includes(q) ||
        a.title.toLowerCase().includes(q) ||
        a.reason.toLowerCase().includes(q) ||
        a.anomaly_type.toLowerCase().includes(q) ||
        (a.shipment_code || a.shipment_id).toLowerCase().includes(q)
      );
    });

    const rank = { critical: 3, warning: 2, info: 1 };
    return [...list].sort((a, b) => {
      if (sortOrder === 'oldest') {
        return Date.parse(a.detected_at) - Date.parse(b.detected_at);
      }
      if (sortOrder === 'severity') {
        return rank[b.severity] - rank[a.severity] || Date.parse(b.detected_at) - Date.parse(a.detected_at);
      }
      return Date.parse(b.detected_at) - Date.parse(a.detected_at);
    });
  }, [alerts, search, severityFilter, ackFilter, sortOrder]);

  const handleExport = () => {
    const token = localStorage.getItem('pharma_treck_token');
    const url = `/api/alerts/export/csv?mode=${mode}${token ? `&token=${encodeURIComponent(token)}` : ''}`;
    window.open(url, '_blank');
  };

  const handleConfirmAck = async () => {
    if (!ackTarget) return;
    await onAcknowledge(ackTarget.id, ackNote);
    setAckTarget(null);
    setAckNote('');
  };

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <BellRing className="h-4 w-4 text-teal-700 dark:text-teal-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Security &amp; Alert Timeline ({filtered.length})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Audit trail of detected excursions, tampering incidents, notification delivery status, and acknowledgments.
              </p>
            </div>
          </div>
          <Button size="sm" variant="outline" onClick={handleExport}>
            <Download className="h-3.5 w-3.5" />
            Export Alerts CSV
          </Button>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div className="relative sm:col-span-2">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search event ID, shipment, reason, type..."
                className="pl-9"
              />
            </div>
            <Select value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value)}>
              <option value="all">All Severities</option>
              <option value="critical">Critical</option>
              <option value="warning">Warning</option>
              <option value="info">Information</option>
            </Select>
            <div className="flex gap-2">
              <Select value={ackFilter} onChange={(e) => setAckFilter(e.target.value)}>
                <option value="all">All Status</option>
                <option value="unacknowledged">Unacknowledged</option>
                <option value="acknowledged">Acknowledged</option>
              </Select>
              <Select
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as 'newest' | 'oldest' | 'severity')}
              >
                <option value="newest">Newest</option>
                <option value="oldest">Oldest</option>
                <option value="severity">Severity</option>
              </Select>
            </div>
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              icon={<BellRing className="h-6 w-6" />}
              title="No matching alert events"
              description="Events appear here automatically when anomaly detection thresholds or multi-indicator security rules trigger."
            />
          ) : (
            <div className="space-y-3">
              {filtered.map((a) => {
                const smsLogs = (a.notifications || []).filter((n) => n.channel === 'sms');
                return (
                  <div
                    key={a.id}
                    className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          variant={
                            a.severity === 'critical'
                              ? 'critical'
                              : a.severity === 'warning'
                                ? 'warning'
                                : 'info'
                          }
                        >
                          {a.severity.toUpperCase()}
                        </Badge>
                        <span className="font-mono text-xs text-slate-500">{a.event_code}</span>
                        <Badge variant="neutral">{a.shipment_code || a.shipment_id}</Badge>
                        <Badge variant="neutral">{a.category}</Badge>
                        <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {a.title}
                        </span>
                      </div>
                      <span className="font-mono text-xs text-slate-500">
                        {formatIST(a.detected_at)}
                      </span>
                    </div>

                    <p className="mt-2 text-xs text-slate-700 dark:text-slate-300">{a.reason}</p>

                    <div className="mt-3 grid grid-cols-1 gap-2 rounded-md border border-slate-100 bg-slate-50 p-2.5 text-[11px] dark:border-slate-800 dark:bg-slate-950 md:grid-cols-3">
                      <div>
                        <span className="font-medium text-slate-500">Sensor Evidence: </span>
                        <span className="font-mono text-slate-800 dark:text-slate-200">
                          {JSON.stringify(a.sensor_evidence)}
                        </span>
                      </div>
                      <div>
                        <span className="font-medium text-slate-500">Location: </span>
                        <span className="font-mono">
                          {a.latitude !== null && a.longitude !== null
                            ? `${a.latitude.toFixed(5)}, ${a.longitude.toFixed(5)} (${a.location_is_live ? 'Live' : 'Last Known'})`
                            : 'GPS Unavailable'}
                        </span>
                      </div>
                      <div>
                        <span className="font-medium text-slate-500">SMS Delivery: </span>
                        {smsLogs.length === 0 ? (
                          <span>Not triggered (non-critical or no SMS recipients)</span>
                        ) : (
                          smsLogs.map((l) => (
                            <span key={l.id} className="mr-2 inline-block">
                              {l.recipient_name}: <strong>{l.status}</strong>
                            </span>
                          ))
                        )}
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      {a.acknowledged ? (
                        <div className="text-xs text-emerald-700 dark:text-emerald-400">
                          Acknowledged by <strong>{a.acknowledged_by}</strong> on{' '}
                          {formatIST(a.acknowledged_at)}
                          {a.acknowledgment_note ? ` — "${a.acknowledgment_note}"` : ''}
                        </div>
                      ) : (
                        <span className="text-xs text-amber-700 dark:text-amber-400">
                          Pending operator acknowledgment
                        </span>
                      )}

                      {!a.acknowledged && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setAckTarget(a);
                            setAckNote('');
                          }}
                        >
                          <Check className="h-3.5 w-3.5" />
                          Acknowledge Alert
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Modal
        open={ackTarget !== null}
        onClose={() => setAckTarget(null)}
        title={`Acknowledge ${ackTarget?.event_code || ''}`}
      >
        <div className="space-y-4">
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Confirm review of <strong>{ackTarget?.title}</strong>. Add an optional inspection or resolution note:
          </p>
          <Input
            value={ackNote}
            onChange={(e) => setAckNote(e.target.value)}
            placeholder="e.g. Verified cold pack seal with driver"
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setAckTarget(null)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={handleConfirmAck}>
              Confirm Acknowledgment
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

