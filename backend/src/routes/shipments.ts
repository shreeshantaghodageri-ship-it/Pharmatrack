import crypto from 'node:crypto';
import { Router } from 'express';
import type { Server as SocketIOServer } from 'socket.io';
import { z } from 'zod';
import type { PharmaDatabase } from '../db/database.ts';
import {
  getAccessibleShipmentIds,
  requireAuth,
  requireRole,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import { mapMedicineRow } from './medicines.ts';
import type { Medicine, Shipment } from '../types/index.ts';

const ALL_STATUSES = [
  'preparing',
  'ready_for_dispatch',
  'in_transit',
  'warning',
  'critical_anomaly',
  'delivered',
  'under_inspection',
  'planned',
  'stationary',
  'archived',
] as const;

const shipmentSchema = z.object({
  code: z.string().trim().min(2).max(40),
  medicine_id: z.string().nullable().optional(),
  product_name: z.string().trim().max(160).optional(),
  batch_number: z.string().trim().max(80).optional(),
  quantity: z.number().nonnegative().default(1),
  unit: z.string().trim().max(40).default('units'),
  manufacturer_id: z.string().nullable().optional(),
  retailer_id: z.string().nullable().optional(),
  retailer_user_id: z.string().nullable().optional(),
  assigned_contact_ids: z.array(z.string()).optional(),
  source: z.string().trim().min(2).max(200),
  destination: z.string().trim().min(2).max(200),
  dest_lat: z.number().min(-90).max(90).nullable().optional(),
  dest_lng: z.number().min(-180).max(180).nullable().optional(),
  geofence_center_lat: z.number().min(-90).max(90).nullable().optional(),
  geofence_center_lng: z.number().min(-180).max(180).nullable().optional(),
  geofence_radius_m: z.number().min(100).max(500000).default(2500),
  authorized_route: z.string().trim().max(500).default(''),
  special_instructions: z.string().trim().max(1000).default(''),
  container_security_status: z.string().trim().max(80).default('Sealed'),
  is_active: z.boolean().default(false),
  dispatch_time: z.string().nullable().optional(),
  expected_delivery_time: z.string().nullable().optional(),
  min_temp: z.number().min(-90).max(60).optional(),
  max_temp: z.number().min(-90).max(60).optional(),
  status: z.enum(ALL_STATUSES).default('preparing'),
  device_id: z.string().trim().min(2).max(40).default('PT-001'),
  authorized_opening: z.boolean().default(false),
  authorized_opening_until: z.string().nullable().optional(),
  hall_closed_value: z.union([z.literal(0), z.literal(1)]).default(0),
});

function loadMedicineMap(db: PharmaDatabase): Map<string, Medicine> {
  const rows = db.db
    .prepare(`
      SELECT m.*, r.min_temp_c, r.max_temp_c, r.max_excursion_minutes, r.max_impact_g,
             r.max_vibration_rms_g, r.max_gyro_dps, r.special_handling, r.cold_chain_required,
             r.authorized_opening_req, r.transport_restrictions, r.unmonitored_requirements,
             r.reference_doc_name, r.validated_by_manufacturer, r.validated_at, r.updated_at AS req_updated_at
      FROM medicines m
      INNER JOIN medicine_storage_requirements r ON r.medicine_id = m.id
    `)
    .all() as Array<Record<string, unknown>>;

  const map = new Map<string, Medicine>();
  for (const r of rows) {
    const med = mapMedicineRow(r);
    map.set(med.id, med);
  }
  return map;
}

function loadShipmentContactsMap(db: PharmaDatabase): Map<string, string[]> {
  const rows = db.db
    .prepare('SELECT shipment_id, contact_id FROM shipment_contacts')
    .all() as Array<{ shipment_id: string; contact_id: string }>;
  const map = new Map<string, string[]>();
  for (const r of rows) {
    if (!map.has(r.shipment_id)) map.set(r.shipment_id, []);
    map.get(r.shipment_id)!.push(r.contact_id);
  }
  return map;
}

function syncShipmentContacts(
  db: PharmaDatabase,
  shipmentId: string,
  manufacturerId: string | null,
  retailerId: string | null,
  extraContactIds: string[] = []
): void {
  const ids = new Set<string>(extraContactIds);
  if (manufacturerId) ids.add(manufacturerId);
  if (retailerId) ids.add(retailerId);

  db.db.prepare('DELETE FROM shipment_contacts WHERE shipment_id = ?').run(shipmentId);
  const now = new Date().toISOString();
  const findRole = db.db.prepare('SELECT role FROM contacts WHERE id = ?');
  const insert = db.db.prepare(
    'INSERT OR IGNORE INTO shipment_contacts (shipment_id, contact_id, role, created_at) VALUES (?, ?, ?, ?)'
  );

  for (const cid of ids) {
    const row = findRole.get(cid) as { role?: 'manufacturer' | 'retailer' } | undefined;
    if (row?.role) {
      insert.run(shipmentId, cid, row.role, now);
    }
  }
}

function mapShipment(
  r: Record<string, unknown>,
  medMap: Map<string, Medicine>,
  contactsMap: Map<string, string[]>
): Shipment {
  const medId = r.medicine_id ? String(r.medicine_id) : null;
  const med = medId ? medMap.get(medId) ?? null : null;
  const id = String(r.id);

  return {
    id,
    code: String(r.code),
    medicine_id: medId,
    medicine: med,
    product_name: med?.name || String(r.product_name),
    batch_number: med?.batch_number || String(r.batch_number),
    quantity: Number(r.quantity || 0),
    unit: String(r.unit || med?.unit || 'units'),
    manufacturer_id: r.manufacturer_id ? String(r.manufacturer_id) : null,
    retailer_id: r.retailer_id ? String(r.retailer_id) : null,
    manufacturer_user_id: r.manufacturer_user_id ? String(r.manufacturer_user_id) : null,
    retailer_user_id: r.retailer_user_id ? String(r.retailer_user_id) : null,
    manufacturer_name: r.manufacturer_name ? String(r.manufacturer_name) : undefined,
    retailer_name: r.retailer_name ? String(r.retailer_name) : undefined,
    assigned_contact_ids: contactsMap.get(id) || [],
    source: String(r.source),
    destination: String(r.destination),
    dest_lat: r.dest_lat !== null ? Number(r.dest_lat) : null,
    dest_lng: r.dest_lng !== null ? Number(r.dest_lng) : null,
    geofence_center_lat: r.geofence_center_lat !== null ? Number(r.geofence_center_lat) : null,
    geofence_center_lng: r.geofence_center_lng !== null ? Number(r.geofence_center_lng) : null,
    geofence_radius_m: Number(r.geofence_radius_m),
    authorized_route: String(r.authorized_route || ''),
    special_instructions: String(r.special_instructions || ''),
    container_security_status: String(r.container_security_status || 'Sealed'),
    is_active: Boolean(r.is_active),
    dispatch_time: r.dispatch_time ? String(r.dispatch_time) : null,
    expected_delivery_time: r.expected_delivery_time ? String(r.expected_delivery_time) : null,
    min_temp: med ? med.storage.min_temp_c : Number(r.min_temp),
    max_temp: med ? med.storage.max_temp_c : Number(r.max_temp),
    status: r.status as Shipment['status'],
    device_id: String(r.device_id),
    authorized_opening: Boolean(r.authorized_opening),
    authorized_opening_until: r.authorized_opening_until ? String(r.authorized_opening_until) : null,
    hall_closed_value: Number(r.hall_closed_value) === 1 ? 1 : 0,
    retailer_acknowledged: Boolean(r.retailer_acknowledged),
    retailer_acknowledged_at: r.retailer_acknowledged_at ? String(r.retailer_acknowledged_at) : null,
    retailer_acknowledged_by: r.retailer_acknowledged_by ? String(r.retailer_acknowledged_by) : null,
    retailer_receipt_note: r.retailer_receipt_note ? String(r.retailer_receipt_note) : null,
    created_at: String(r.created_at),
    updated_at: String(r.updated_at),
  };
}

export function createShipmentsRouter(db: PharmaDatabase, io?: SocketIOServer): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/', (req: AuthenticatedRequest, res) => {
    const includeArchived = req.query.includeArchived === 'true';
    const sql = `
      SELECT s.*,
        m.company_name AS manufacturer_name,
        r.company_name AS retailer_name
      FROM shipments s
      LEFT JOIN contacts m ON s.manufacturer_id = m.id
      LEFT JOIN contacts r ON s.retailer_id = r.id
      ${includeArchived ? '' : "WHERE s.status != 'archived'"}
      ORDER BY s.is_active DESC, s.updated_at DESC
    `;
    const rows = db.db.prepare(sql).all() as Array<Record<string, unknown>>;
    const accessibleIds = getAccessibleShipmentIds(db.db, req.user!);
    const medMap = loadMedicineMap(db);
    const contactsMap = loadShipmentContactsMap(db);

    const visibleRows = accessibleIds
      ? rows.filter((row) => accessibleIds.has(String(row.id)))
      : rows;

    res.json({ shipments: visibleRows.map((row) => mapShipment(row, medMap, contactsMap)) });
  });

  router.post('/', requireRole('admin', 'manufacturer'), (req: AuthenticatedRequest, res) => {
    const parsed = shipmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid shipment payload' });
      return;
    }
    const d = parsed.data;
    const medMap = loadMedicineMap(db);
    const linkedMed = d.medicine_id ? medMap.get(d.medicine_id) : undefined;

    if (d.medicine_id && !linkedMed) {
      res.status(400).json({ error: 'Selected registered medicine was not found.' });
      return;
    }
    if (linkedMed && !linkedMed.storage.validated_by_manufacturer) {
      res.status(400).json({ error: 'Selected medicine storage requirements are not validated.' });
      return;
    }

    // Never apply hardcoded example thresholds to newly registered shipments
    const minTemp = linkedMed ? linkedMed.storage.min_temp_c : d.min_temp;
    const maxTemp = linkedMed ? linkedMed.storage.max_temp_c : d.max_temp;
    if (minTemp === undefined || maxTemp === undefined) {
      res.status(400).json({
        error: 'Select a registered medicine or explicitly configure min_temp and max_temp.',
      });
      return;
    }
    if (minTemp >= maxTemp) {
      res.status(400).json({ error: 'Minimum storage temperature must be lower than maximum.' });
      return;
    }

    const productName = linkedMed ? linkedMed.name : (d.product_name || '').trim();
    const batchNumber = linkedMed ? linkedMed.batch_number : (d.batch_number || '').trim();
    if (!productName || !batchNumber) {
      res.status(400).json({ error: 'Product name and batch number are required.' });
      return;
    }

    const id = `ship-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const mfgUserId = req.user!.role === 'manufacturer' ? req.user!.id : null;

    if (d.is_active) {
      db.db.prepare('UPDATE shipments SET is_active = 0 WHERE device_id = ?').run(d.device_id);
    }

    try {
      db.db
        .prepare(`
          INSERT INTO shipments (
            id, code, medicine_id, product_name, batch_number, quantity, unit,
            manufacturer_id, retailer_id, manufacturer_user_id, retailer_user_id,
            source, destination, dest_lat, dest_lng, geofence_center_lat, geofence_center_lng,
            geofence_radius_m, authorized_route, special_instructions, container_security_status,
            is_active, dispatch_time, expected_delivery_time, min_temp, max_temp,
            status, device_id, authorized_opening, authorized_opening_until, hall_closed_value,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          id,
          d.code,
          linkedMed?.id ?? null,
          productName,
          batchNumber,
          d.quantity,
          d.unit,
          d.manufacturer_id ?? null,
          d.retailer_id ?? null,
          mfgUserId,
          d.retailer_user_id ?? null,
          d.source,
          d.destination,
          d.dest_lat ?? null,
          d.dest_lng ?? null,
          d.geofence_center_lat ?? null,
          d.geofence_center_lng ?? null,
          d.geofence_radius_m,
          d.authorized_route,
          d.special_instructions,
          d.container_security_status,
          d.is_active ? 1 : 0,
          d.dispatch_time ?? now,
          d.expected_delivery_time ?? null,
          minTemp,
          maxTemp,
          d.status,
          d.device_id,
          d.authorized_opening ? 1 : 0,
          d.authorized_opening_until ?? null,
          d.hall_closed_value,
          now,
          now
        );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Database insert failed';
      res.status(409).json({ error: msg.includes('UNIQUE') ? `Shipment code ${d.code} already exists.` : msg });
      return;
    }

    syncShipmentContacts(
      db,
      id,
      d.manufacturer_id ?? null,
      d.retailer_id ?? null,
      d.assigned_contact_ids || []
    );

    db.recordAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'CREATE_SHIPMENT',
      entityType: 'shipment',
      entityId: id,
      details: { code: d.code, medicine_id: linkedMed?.id ?? null, is_active: d.is_active },
    });

    const row = db.db.prepare('SELECT * FROM shipments WHERE id = ?').get(id) as Record<string, unknown>;
    const created = mapShipment(row, medMap, loadShipmentContactsMap(db));
    if (d.is_active && io) {
      io.emit('shipment:activated', { shipment: created });
    }
    res.status(201).json({ shipment: created });
  });

  router.put('/:id', requireRole('admin', 'manufacturer'), (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    const accessible = getAccessibleShipmentIds(db.db, req.user!);
    if (accessible && !accessible.has(id)) {
      res.status(403).json({ error: 'You do not have permission to edit this shipment.' });
      return;
    }

    const parsed = shipmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid shipment payload' });
      return;
    }
    const d = parsed.data;
    const medMap = loadMedicineMap(db);
    const linkedMed = d.medicine_id ? medMap.get(d.medicine_id) : undefined;

    const minTemp = linkedMed ? linkedMed.storage.min_temp_c : d.min_temp;
    const maxTemp = linkedMed ? linkedMed.storage.max_temp_c : d.max_temp;
    if (minTemp === undefined || maxTemp === undefined || minTemp >= maxTemp) {
      res.status(400).json({ error: 'Valid min_temp < max_temp thresholds are required.' });
      return;
    }

    const existing = db.db.prepare('SELECT id, product_name, batch_number FROM shipments WHERE id = ?').get(id) as
      | { id: string; product_name: string; batch_number: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Shipment not found' });
      return;
    }

    const now = new Date().toISOString();
    if (d.is_active) {
      db.db.prepare('UPDATE shipments SET is_active = 0 WHERE device_id = ? AND id != ?').run(d.device_id, id);
    }

    db.db
      .prepare(`
        UPDATE shipments SET
          code = ?, medicine_id = ?, product_name = ?, batch_number = ?, quantity = ?, unit = ?,
          manufacturer_id = ?, retailer_id = ?, retailer_user_id = ?,
          source = ?, destination = ?, dest_lat = ?, dest_lng = ?, geofence_center_lat = ?,
          geofence_center_lng = ?, geofence_radius_m = ?, authorized_route = ?, special_instructions = ?,
          container_security_status = ?, is_active = ?, dispatch_time = ?,
          expected_delivery_time = ?, min_temp = ?, max_temp = ?, status = ?, device_id = ?,
          authorized_opening = ?, authorized_opening_until = ?, hall_closed_value = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(
        d.code,
        linkedMed?.id ?? null,
        linkedMed ? linkedMed.name : d.product_name || existing.product_name,
        linkedMed ? linkedMed.batch_number : d.batch_number || existing.batch_number,
        d.quantity,
        d.unit,
        d.manufacturer_id ?? null,
        d.retailer_id ?? null,
        d.retailer_user_id ?? null,
        d.source,
        d.destination,
        d.dest_lat ?? null,
        d.dest_lng ?? null,
        d.geofence_center_lat ?? null,
        d.geofence_center_lng ?? null,
        d.geofence_radius_m,
        d.authorized_route,
        d.special_instructions,
        d.container_security_status,
        d.is_active ? 1 : 0,
        d.dispatch_time ?? null,
        d.expected_delivery_time ?? null,
        minTemp,
        maxTemp,
        d.status,
        d.device_id,
        d.authorized_opening ? 1 : 0,
        d.authorized_opening_until ?? null,
        d.hall_closed_value,
        now,
        id
      );

    if (d.assigned_contact_ids !== undefined || d.manufacturer_id !== undefined || d.retailer_id !== undefined) {
      syncShipmentContacts(
        db,
        id,
        d.manufacturer_id ?? null,
        d.retailer_id ?? null,
        d.assigned_contact_ids || []
      );
    }

    db.recordAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'UPDATE_SHIPMENT',
      entityType: 'shipment',
      entityId: id,
    });

    const row = db.db.prepare('SELECT * FROM shipments WHERE id = ?').get(id) as Record<string, unknown>;
    res.json({ shipment: mapShipment(row, medMap, loadShipmentContactsMap(db)) });
  });

  router.post('/:id/activate', requireRole('admin', 'manufacturer'), (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    const accessible = getAccessibleShipmentIds(db.db, req.user!);
    if (accessible && !accessible.has(id)) {
      res.status(403).json({ error: 'You do not have permission to activate this shipment.' });
      return;
    }

    const row = db.db.prepare('SELECT device_id FROM shipments WHERE id = ?').get(id) as
      | { device_id: string }
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Shipment not found.' });
      return;
    }

    const now = new Date().toISOString();
    db.db.prepare('UPDATE shipments SET is_active = 0 WHERE device_id = ?').run(row.device_id);
    db.db.prepare('UPDATE shipments SET is_active = 1, updated_at = ? WHERE id = ?').run(now, id);

    db.recordAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'ACTIVATE_SHIPMENT',
      entityType: 'shipment',
      entityId: id,
    });

    const updatedRow = db.db.prepare('SELECT * FROM shipments WHERE id = ?').get(id) as Record<string, unknown>;
    const shipment = mapShipment(updatedRow, loadMedicineMap(db), loadShipmentContactsMap(db));
    if (io) {
      io.emit('shipment:activated', { shipment });
    }
    res.json({ shipment });
  });

  router.post('/:id/acknowledge-receipt', requireRole('admin', 'retailer'), (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    const accessible = getAccessibleShipmentIds(db.db, req.user!);
    if (accessible && !accessible.has(id)) {
      res.status(403).json({ error: 'You are not assigned to this shipment.' });
      return;
    }

    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
    const markDelivered = req.body?.mark_delivered !== false;
    const now = new Date().toISOString();
    const actor = req.user!.name || req.user!.email;

    const result = db.db
      .prepare(`
        UPDATE shipments SET
          retailer_acknowledged = 1,
          retailer_acknowledged_at = ?,
          retailer_acknowledged_by = ?,
          retailer_receipt_note = ?,
          status = CASE WHEN ? = 1 THEN 'delivered' ELSE status END,
          updated_at = ?
        WHERE id = ?
      `)
      .run(now, actor, note || 'Receipt verified by retailer', markDelivered ? 1 : 0, now, id);

    if (result.changes === 0) {
      res.status(404).json({ error: 'Shipment not found.' });
      return;
    }

    db.recordAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'ACKNOWLEDGE_RECEIPT',
      entityType: 'shipment',
      entityId: id,
      details: { note, mark_delivered: markDelivered },
    });

    const updatedRow = db.db.prepare('SELECT * FROM shipments WHERE id = ?').get(id) as Record<string, unknown>;
    res.json({ shipment: mapShipment(updatedRow, loadMedicineMap(db), loadShipmentContactsMap(db)) });
  });

  router.patch('/:id/authorized-opening', requireRole('admin', 'manufacturer'), (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    const accessible = getAccessibleShipmentIds(db.db, req.user!);
    if (accessible && !accessible.has(id)) {
      res.status(403).json({ error: 'Access denied for this shipment.' });
      return;
    }

    const enabled = Boolean(req.body?.authorized_opening);
    const durationMinutes = Number(req.body?.duration_minutes || 0);
    const until =
      enabled && durationMinutes > 0
        ? new Date(Date.now() + durationMinutes * 60_000).toISOString()
        : null;
    const now = new Date().toISOString();

    const result = db.db
      .prepare(
        'UPDATE shipments SET authorized_opening = ?, authorized_opening_until = ?, updated_at = ? WHERE id = ?'
      )
      .run(enabled ? 1 : 0, until, now, id);

    if (result.changes === 0) {
      res.status(404).json({ error: 'Shipment not found' });
      return;
    }

    const row = db.db.prepare('SELECT * FROM shipments WHERE id = ?').get(id) as Record<string, unknown>;
    res.json({ shipment: mapShipment(row, loadMedicineMap(db), loadShipmentContactsMap(db)) });
  });

  router.patch('/:id/archive', requireRole('admin', 'manufacturer'), (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    const accessible = getAccessibleShipmentIds(db.db, req.user!);
    if (accessible && !accessible.has(id)) {
      res.status(403).json({ error: 'Access denied for this shipment.' });
      return;
    }

    const now = new Date().toISOString();
    const result = db.db
      .prepare("UPDATE shipments SET status = 'archived', is_active = 0, updated_at = ? WHERE id = ?")
      .run(now, id);
    if (result.changes === 0) {
      res.status(404).json({ error: 'Shipment not found' });
      return;
    }
    const row = db.db.prepare('SELECT * FROM shipments WHERE id = ?').get(id) as Record<string, unknown>;
    res.json({ shipment: mapShipment(row, loadMedicineMap(db), loadShipmentContactsMap(db)) });
  });

  return router;
}
