import { Router } from 'express';
import type { PharmaDatabase } from '../db/database.ts';
import {
  getAccessibleShipmentIds,
  requireAuth,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import type { DataMode } from '../types/index.ts';

export function createAlertsRouter(db: PharmaDatabase): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/', (req: AuthenticatedRequest, res) => {
    const mode = (req.query.mode === 'simulation' ? 'simulation' : 'hardware') as DataMode;
    const shipmentId = typeof req.query.shipmentId === 'string' ? req.query.shipmentId : null;
    const severity = typeof req.query.severity === 'string' ? req.query.severity : null;
    const limit = Math.min(500, Math.max(10, Number(req.query.limit || 200)));

    const accessible = getAccessibleShipmentIds(db.db, req.user!);
    if (shipmentId && accessible && !accessible.has(shipmentId)) {
      res.status(403).json({ error: 'Access denied for this shipment alerts.' });
      return;
    }

    const where: string[] = ['a.source_mode = ?'];
    const params: Array<string | number> = [mode];

    if (shipmentId) {
      where.push('a.shipment_id = ?');
      params.push(shipmentId);
    }
    if (severity && ['info', 'warning', 'critical'].includes(severity)) {
      where.push('a.severity = ?');
      params.push(severity);
    }

    const alerts = db.db
      .prepare(`
        SELECT a.*, s.code AS shipment_code
        FROM alerts a
        LEFT JOIN shipments s ON a.shipment_id = s.id
        WHERE ${where.join(' AND ')}
        ORDER BY a.detected_at DESC
        LIMIT ?
      `)
      .all(...params, limit) as Array<Record<string, unknown>>;

    const visibleAlerts = accessible
      ? alerts.filter((a) => accessible.has(String(a.shipment_id)))
      : alerts;

    const logs = db.db
      .prepare('SELECT * FROM notification_logs WHERE source_mode = ? ORDER BY created_at DESC LIMIT 300')
      .all(mode) as Array<Record<string, unknown>>;

    const logsByAlert = new Map<string, Array<Record<string, unknown>>>();
    for (const l of logs) {
      if (!l.alert_id) continue;
      const aid = String(l.alert_id);
      if (!logsByAlert.has(aid)) logsByAlert.set(aid, []);
      logsByAlert.get(aid)!.push(l);
    }

    const formatted = visibleAlerts.map((a) => ({
      id: String(a.id),
      event_code: String(a.event_code),
      shipment_id: String(a.shipment_id),
      shipment_code: a.shipment_code ? String(a.shipment_code) : String(a.shipment_id),
      source_mode: String(a.source_mode),
      anomaly_type: String(a.anomaly_type),
      category: String(a.category),
      severity: String(a.severity),
      title: String(a.title),
      reason: String(a.reason),
      sensor_evidence: JSON.parse(String(a.sensor_evidence || '{}')),
      anomaly_score: a.anomaly_score !== null ? Number(a.anomaly_score) : null,
      confidence: a.confidence !== null ? Number(a.confidence) : null,
      latitude: a.latitude !== null ? Number(a.latitude) : null,
      longitude: a.longitude !== null ? Number(a.longitude) : null,
      location_is_live: Boolean(a.location_is_live),
      detected_at: String(a.detected_at),
      resolved_at: a.resolved_at ? String(a.resolved_at) : null,
      acknowledged: Boolean(a.acknowledged),
      acknowledged_by: a.acknowledged_by ? String(a.acknowledged_by) : null,
      acknowledged_at: a.acknowledged_at ? String(a.acknowledged_at) : null,
      acknowledgment_note: a.acknowledgment_note ? String(a.acknowledgment_note) : null,
      notifications: logsByAlert.get(String(a.id)) || [],
    }));

    res.json({ alerts: formatted });
  });

  router.post('/:id/acknowledge', (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    const existing = db.db
      .prepare('SELECT shipment_id FROM alerts WHERE id = ?')
      .get(id) as { shipment_id: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Alert not found' });
      return;
    }

    const accessible = getAccessibleShipmentIds(db.db, req.user!);
    if (accessible && !accessible.has(existing.shipment_id)) {
      res.status(403).json({ error: 'You do not have permission to acknowledge alerts for this shipment.' });
      return;
    }

    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
    const now = new Date().toISOString();
    const actor = req.user?.name || req.user?.email || 'Operator';

    db.db
      .prepare(`
        UPDATE alerts
        SET acknowledged = 1, acknowledged_by = ?, acknowledged_at = ?, acknowledgment_note = ?
        WHERE id = ?
      `)
      .run(actor, now, note || 'Acknowledged by operator', id);

    db.recordAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'ACKNOWLEDGE_ALERT',
      entityType: 'alert',
      entityId: id,
      details: { note },
    });

    res.json({ acknowledged: true, acknowledged_by: actor, acknowledged_at: now });
  });

  router.get('/notifications/logs', (req: AuthenticatedRequest, res) => {
    const mode = req.query.mode === 'simulation' ? 'simulation' : req.query.mode === 'hardware' ? 'hardware' : null;
    const channel = typeof req.query.channel === 'string' ? req.query.channel : null;
    const status = typeof req.query.status === 'string' ? req.query.status : null;
    const shipmentId = typeof req.query.shipmentId === 'string' ? req.query.shipmentId : null;

    const where: string[] = [];
    const params: Array<string | number> = [];

    if (mode) {
      where.push('nl.source_mode = ?');
      params.push(mode);
    }
    if (channel && ['sms', 'email', 'in_app'].includes(channel)) {
      where.push('nl.channel = ?');
      params.push(channel);
    }
    if (status && status !== 'all') {
      where.push('nl.status = ?');
      params.push(status);
    }
    if (shipmentId) {
      where.push('nl.shipment_id = ?');
      params.push(shipmentId);
    }

    const sql = `
      SELECT nl.*, s.code AS shipment_code
      FROM notification_logs nl
      LEFT JOIN shipments s ON nl.shipment_id = s.id OR nl.shipment_id = s.code
      ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY nl.created_at DESC
      LIMIT 400
    `;
    const rows = db.db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
    const accessible = getAccessibleShipmentIds(db.db, req.user!);

    const filtered = accessible
      ? rows.filter((r) => accessible.has(String(r.shipment_id)))
      : rows;

    res.json({ logs: filtered });
  });

  router.get('/notifications/export', (req: AuthenticatedRequest, res) => {
    const mode = req.query.mode === 'simulation' ? 'simulation' : req.query.mode === 'hardware' ? 'hardware' : null;
    const rows = (mode
      ? db.db
          .prepare(`
            SELECT nl.*, s.code AS shipment_code
            FROM notification_logs nl
            LEFT JOIN shipments s ON nl.shipment_id = s.id OR nl.shipment_id = s.code
            WHERE nl.source_mode = ?
            ORDER BY nl.created_at DESC
          `)
          .all(mode)
      : db.db
          .prepare(`
            SELECT nl.*, s.code AS shipment_code
            FROM notification_logs nl
            LEFT JOIN shipments s ON nl.shipment_id = s.id OR nl.shipment_id = s.code
            ORDER BY nl.created_at DESC
          `)
          .all()) as Array<Record<string, unknown>>;

    const accessible = getAccessibleShipmentIds(db.db, req.user!);
    const visible = accessible
      ? rows.filter((r) => accessible.has(String(r.shipment_id)))
      : rows;

    const escapeCsv = (val: unknown) => {
      const str = val === null || val === undefined ? '' : String(val);
      return `"${str.replace(/"/g, '""')}"`;
    };

    const header = [
      'Notification ID',
      'Anomaly ID',
      'Shipment ID',
      'Medicine Name',
      'Batch Number',
      'Recipient Role',
      'Recipient Name',
      'Channel',
      'Destination',
      'Timestamp (UTC)',
      'Provider Message ID',
      'Delivery Status',
      'Attempts',
      'Retry Count',
      'Failure Reason',
    ].join(',');

    const lines = visible.map((r) =>
      [
        r.id,
        r.alert_id,
        r.shipment_code || r.shipment_id,
        r.medicine_name,
        r.batch_number,
        r.recipient_role,
        r.recipient_name,
        r.channel,
        r.destination,
        r.created_at,
        r.provider_message_id,
        r.status,
        r.attempts,
        r.retry_count,
        r.error_message,
      ]
        .map(escapeCsv)
        .join(',')
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="pharma-treck-notifications-${mode || 'all'}.csv"`);
    res.send([header, ...lines].join('\n'));
  });

  router.get('/export/csv', (req: AuthenticatedRequest, res) => {
    const mode = (req.query.mode === 'simulation' ? 'simulation' : 'hardware') as DataMode;
    const rows = db.db
      .prepare(`
        SELECT a.event_code, a.shipment_id, s.code AS shipment_code, a.detected_at, a.severity,
               a.category, a.anomaly_type, a.title, a.reason, a.latitude, a.longitude,
               a.acknowledged, a.acknowledged_by
        FROM alerts a
        LEFT JOIN shipments s ON a.shipment_id = s.id
        WHERE a.source_mode = ?
        ORDER BY a.detected_at DESC
      `)
      .all(mode) as Array<Record<string, unknown>>;

    const accessible = getAccessibleShipmentIds(db.db, req.user!);
    const visible = accessible
      ? rows.filter((r) => accessible.has(String(r.shipment_id)))
      : rows;

    const escapeCsv = (val: unknown) => {
      const str = val === null || val === undefined ? '' : String(val);
      return `"${str.replace(/"/g, '""')}"`;
    };

    const header = [
      'Event ID',
      'Shipment',
      'Timestamp (UTC)',
      'Severity',
      'Category',
      'Anomaly Type',
      'Title',
      'Reason',
      'Latitude',
      'Longitude',
      'Acknowledged',
      'Acknowledged By',
    ].join(',');

    const lines = visible.map((r) =>
      [
        r.event_code,
        r.shipment_code || r.shipment_id,
        r.detected_at,
        r.severity,
        r.category,
        r.anomaly_type,
        r.title,
        r.reason,
        r.latitude,
        r.longitude,
        r.acknowledged ? 'Yes' : 'No',
        r.acknowledged_by,
      ]
        .map(escapeCsv)
        .join(',')
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="pharma-treck-alerts-${mode}.csv"`);
    res.send([header, ...lines].join('\n'));
  });

  return router;
}
