import { useMemo, useState } from 'react';
import { Download, MailCheck, Search } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  EmptyState,
  Input,
  Select,
  type BadgeVariant,
} from './ui/primitives.tsx';
import { formatIST } from '../lib/utils.ts';
import type { DataMode, NotificationDeliveryStatus, NotificationLogRecord } from '../types/index.ts';

interface NotificationHistoryViewProps {
  logs: NotificationLogRecord[];
  mode: DataMode;
}

const STATUS_BADGE: Record<NotificationDeliveryStatus, { label: string; variant: BadgeVariant }> = {
  pending: { label: 'Pending', variant: 'info' },
  submitted: { label: 'Submitted', variant: 'teal' },
  delivered: { label: 'Delivered', variant: 'normal' },
  failed: { label: 'Failed', variant: 'critical' },
  skipped_settings: { label: 'Skipped by Settings', variant: 'warning' },
  skipped_cooldown: { label: 'Skipped by Cooldown', variant: 'neutral' },
  skipped_simulation: { label: 'Skipped in Simulation', variant: 'warning' },
};

export function NotificationHistoryView({ logs, mode }: NotificationHistoryViewProps) {
  const [search, setSearch] = useState('');
  const [channelFilter, setChannelFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (channelFilter !== 'all' && l.channel !== channelFilter) return false;
      if (statusFilter !== 'all' && l.status !== statusFilter) return false;
      if (!q) return true;
      return (
        l.id.toLowerCase().includes(q) ||
        (l.alert_id || '').toLowerCase().includes(q) ||
        (l.shipment_code || l.shipment_id).toLowerCase().includes(q) ||
        (l.medicine_name || '').toLowerCase().includes(q) ||
        l.recipient_name.toLowerCase().includes(q) ||
        l.destination.toLowerCase().includes(q)
      );
    });
  }, [logs, search, channelFilter, statusFilter]);

  const handleExportCsv = () => {
    const token = localStorage.getItem('pharma_treck_token');
    const url = `/api/alerts/notifications/export?mode=${mode}${
      token ? `&token=${encodeURIComponent(token)}` : ''
    }`;
    window.open(url, '_blank');
  };

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <MailCheck className="h-4 w-4 text-teal-700 dark:text-teal-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Notification History &amp; Delivery Audit Trail ({filtered.length})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Complete dispatch log across SMS, Email, and Operations Console channels in {mode.toUpperCase()} mode.
              </p>
            </div>
          </div>
          <Button size="sm" variant="outline" onClick={handleExportCsv}>
            <Download className="h-3.5 w-3.5" />
            Export Notifications CSV
          </Button>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div className="relative sm:col-span-2">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search notification ID, shipment, medicine, recipient..."
                className="pl-9"
              />
            </div>
            <Select value={channelFilter} onChange={(e) => setChannelFilter(e.target.value)}>
              <option value="all">All Channels</option>
              <option value="sms">SMS</option>
              <option value="email">Email</option>
              <option value="in_app">In-App Console</option>
            </Select>
            <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">All Delivery Statuses</option>
              <option value="pending">Pending</option>
              <option value="submitted">Submitted</option>
              <option value="delivered">Delivered</option>
              <option value="failed">Failed</option>
              <option value="skipped_settings">Skipped by Settings</option>
              <option value="skipped_cooldown">Skipped by Cooldown</option>
              <option value="skipped_simulation">Skipped in Simulation</option>
            </Select>
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              icon={<MailCheck className="h-6 w-6" />}
              title="No notification records found"
              description="Triggered anomaly notifications and manually confirmed test alerts appear here with provider status and failure reasons."
            />
          ) : (
            <div className="overflow-x-auto rounded-md border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                  <tr>
                    <th className="px-3 py-2.5 font-medium">Notification / Anomaly ID</th>
                    <th className="px-3 py-2.5 font-medium">Shipment &amp; Medicine</th>
                    <th className="px-3 py-2.5 font-medium">Recipient</th>
                    <th className="px-3 py-2.5 font-medium">Channel &amp; Timestamp</th>
                    <th className="px-3 py-2.5 font-medium">Status &amp; Retries</th>
                    <th className="px-3 py-2.5 font-medium">Provider ID / Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filtered.map((l) => {
                    const badge = STATUS_BADGE[l.status] || {
                      label: l.status,
                      variant: 'neutral' as BadgeVariant,
                    };
                    return (
                      <tr key={l.id}>
                        <td className="px-3 py-2.5 font-mono text-[11px]">
                          <div className="text-slate-800 dark:text-slate-200">{l.id.slice(0, 8)}</div>
                          <div className="text-slate-400">
                            {l.alert_id ? `Alert: ${l.alert_id.slice(0, 8)}` : l.anomaly_type || 'Manual Test'}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {l.shipment_code || l.shipment_id}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {l.medicine_name || '—'} {l.batch_number ? `(${l.batch_number})` : ''}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {l.recipient_name}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {l.recipient_role.toUpperCase()} · <span className="font-mono">{l.destination}</span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <Badge variant="neutral" className="uppercase">
                            {l.channel}
                          </Badge>
                          <div className="mt-1 font-mono text-[11px] text-slate-500">
                            {formatIST(l.created_at)}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <Badge variant={badge.variant}>{badge.label}</Badge>
                          <div className="mt-1 text-[11px] text-slate-500">
                            Attempts: {l.attempts} · Retries: {l.retry_count ?? 0}
                          </div>
                        </td>
                        <td className="max-w-xs px-3 py-2.5 text-[11px]">
                          {l.provider_message_id && (
                            <div className="font-mono text-teal-700 dark:text-teal-400">
                              ID: {l.provider_message_id}
                            </div>
                          )}
                          <div className="text-slate-500 break-words">
                            {l.error_message || (l.provider_message_id ? 'Confirmed by provider' : 'Logged')}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

