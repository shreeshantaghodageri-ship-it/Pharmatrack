import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { PharmaDatabase } from '../db/database.ts';
import type { NotificationService } from '../notifications/smsService.ts';
import {
  getAccessibleShipmentIds,
  requireAuth,
  requireRole,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import type { Contact } from '../types/index.ts';

const contactSchema = z
  .object({
    role: z.enum(['manufacturer', 'retailer']),
    name: z.string().trim().min(2).max(120),
    company_name: z.string().trim().min(2).max(150),
    contact_person: z.string().trim().min(2).max(120),
    country_code: z
      .string()
      .trim()
      .regex(/^\+[1-9]\d{0,3}$/, 'Country code must start with + and 1–4 digits (e.g. +91).')
      .default('+91'),
    phone_number: z
      .string()
      .trim()
      .transform((v) => v.replace(/[\s()-]/g, ''))
      .refine((v) => /^\d{6,14}$/.test(v), 'Phone number must contain 6 to 14 digits.'),
    email: z.string().trim().email().or(z.literal('')).default(''),
    notify_sms: z.boolean().default(true),
    notify_email: z.boolean().default(false),
    enabled: z.boolean().default(true),
    consent_given: z.boolean().default(false),
    is_placeholder: z.boolean().default(false),
    alert_categories: z
      .array(z.enum(['temperature', 'tamper', 'impact', 'movement', 'geofence', 'connectivity', 'theft']))
      .min(1)
      .default(['temperature', 'tamper', 'impact', 'movement', 'geofence', 'connectivity', 'theft']),
    severity_preferences: z
      .array(z.enum(['info', 'warning', 'critical']))
      .min(1)
      .default(['critical']),
    assigned_shipment_ids: z.array(z.string()).default([]),
  })
  .refine(
    (data) => /^\+[1-9]\d{6,14}$/.test(`${data.country_code}${data.phone_number}`),
    'Combined mobile number must follow international E.164 format (e.g. +919876543210).'
  );

function getAssignedMap(db: PharmaDatabase): Map<string, string[]> {
  const rows = db.db
    .prepare('SELECT contact_id, shipment_id FROM shipment_contacts')
    .all() as Array<{ contact_id: string; shipment_id: string }>;
  const map = new Map<string, string[]>();
  for (const r of rows) {
    if (!map.has(r.contact_id)) map.set(r.contact_id, []);
    map.get(r.contact_id)!.push(r.shipment_id);
  }
  return map;
}

function mapRow(r: Record<string, unknown>, assignedMap: Map<string, string[]>): Contact {
  const id = String(r.id);
  return {
    id,
    role: r.role as 'manufacturer' | 'retailer',
    name: String(r.name),
    company_name: String(r.company_name),
    contact_person: String(r.contact_person),
    country_code: String(r.country_code),
    phone_number: String(r.phone_number),
    full_phone: String(r.full_phone),
    email: String(r.email || ''),
    notify_sms: Boolean(r.notify_sms),
    notify_email: Boolean(r.notify_email),
    enabled: Boolean(r.enabled),
    consent_given: Boolean(r.consent_given),
    consent_at: r.consent_at ? String(r.consent_at) : null,
    is_placeholder: Boolean(r.is_placeholder),
    alert_categories: JSON.parse(String(r.alert_categories || '[]')),
    severity_preferences: JSON.parse(String(r.severity_preferences || '["critical"]')),
    assigned_shipment_ids: assignedMap.get(id) || [],
    created_by_user_id: r.created_by_user_id ? String(r.created_by_user_id) : null,
    created_at: String(r.created_at),
    updated_at: String(r.updated_at),
  };
}

function syncContactShipments(
  db: PharmaDatabase,
  contactId: string,
  role: 'manufacturer' | 'retailer',
  shipmentIds: string[]
): void {
  db.db.prepare('DELETE FROM shipment_contacts WHERE contact_id = ?').run(contactId);
  const now = new Date().toISOString();
  const insert = db.db.prepare(
    'INSERT OR IGNORE INTO shipment_contacts (shipment_id, contact_id, role, created_at) VALUES (?, ?, ?, ?)'
  );
  for (const sid of shipmentIds) {
    insert.run(sid, contactId, role, now);
  }
}

export function createContactsRouter(
  db: PharmaDatabase,
  notifications: NotificationService,
  isSimulationMode: () => boolean
): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/', (req: AuthenticatedRequest, res) => {
    const rows = db.db
      .prepare('SELECT * FROM contacts ORDER BY is_placeholder ASC, role ASC, created_at DESC')
      .all() as Array<Record<string, unknown>>;
    const assignedMap = getAssignedMap(db);
    const accessible = getAccessibleShipmentIds(db.db, req.user!);

    let list = rows.map((r) => mapRow(r, assignedMap));
    if (req.user!.role === 'retailer' && accessible) {
      list = list.filter(
        (c) =>
          c.id === req.user!.linked_contact_id ||
          c.assigned_shipment_ids.some((sid) => accessible.has(sid))
      );
    }

    res.json({ contacts: list });
  });

  router.post('/', requireRole('admin', 'manufacturer'), (req: AuthenticatedRequest, res) => {
    const parsed = contactSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid contact payload' });
      return;
    }
    const d = parsed.data;
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const fullPhone = `${d.country_code}${d.phone_number}`;

    db.db
      .prepare(`
        INSERT INTO contacts (
          id, role, name, company_name, contact_person, country_code, phone_number,
          full_phone, email, notify_sms, notify_email, enabled, consent_given, consent_at,
          is_placeholder, alert_categories, severity_preferences, created_by_user_id,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        d.role,
        d.name,
        d.company_name,
        d.contact_person,
        d.country_code,
        d.phone_number,
        fullPhone,
        d.email,
        d.notify_sms ? 1 : 0,
        d.notify_email ? 1 : 0,
        d.enabled ? 1 : 0,
        d.consent_given ? 1 : 0,
        d.consent_given ? now : null,
        JSON.stringify(d.alert_categories),
        JSON.stringify(d.severity_preferences),
        req.user!.id,
        now,
        now
      );

    syncContactShipments(db, id, d.role, d.assigned_shipment_ids);
    db.recordAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'CREATE_CONTACT',
      entityType: 'contact',
      entityId: id,
      details: { role: d.role, company_name: d.company_name },
    });

    const row = db.db.prepare('SELECT * FROM contacts WHERE id = ?').get(id) as Record<string, unknown>;
    res.status(201).json({ contact: mapRow(row, getAssignedMap(db)) });
  });

  router.put('/:id', requireRole('admin', 'manufacturer'), (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    const parsed = contactSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid contact payload' });
      return;
    }
    const existing = db.db
      .prepare('SELECT id, consent_given, consent_at FROM contacts WHERE id = ?')
      .get(id) as { id: string; consent_given: number; consent_at: string | null } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Contact not found' });
      return;
    }

    const d = parsed.data;
    const now = new Date().toISOString();
    const fullPhone = `${d.country_code}${d.phone_number}`;
    const consentAt = d.consent_given
      ? existing.consent_at || now
      : null;

    db.db
      .prepare(`
        UPDATE contacts SET
          role = ?, name = ?, company_name = ?, contact_person = ?,
          country_code = ?, phone_number = ?, full_phone = ?, email = ?,
          notify_sms = ?, notify_email = ?, enabled = ?, consent_given = ?, consent_at = ?,
          is_placeholder = ?, alert_categories = ?, severity_preferences = ?,
          updated_at = ?
        WHERE id = ?
      `)
      .run(
        d.role,
        d.name,
        d.company_name,
        d.contact_person,
        d.country_code,
        d.phone_number,
        fullPhone,
        d.email,
        d.notify_sms ? 1 : 0,
        d.notify_email ? 1 : 0,
        d.enabled ? 1 : 0,
        d.consent_given ? 1 : 0,
        consentAt,
        d.is_placeholder ? 1 : 0,
        JSON.stringify(d.alert_categories),
        JSON.stringify(d.severity_preferences),
        now,
        id
      );

    syncContactShipments(db, id, d.role, d.assigned_shipment_ids);
    db.recordAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'UPDATE_CONTACT',
      entityType: 'contact',
      entityId: id,
    });

    const row = db.db.prepare('SELECT * FROM contacts WHERE id = ?').get(id) as Record<string, unknown>;
    res.json({ contact: mapRow(row, getAssignedMap(db)) });
  });

  router.delete('/:id', requireRole('admin', 'manufacturer'), (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    const result = db.db.prepare('DELETE FROM contacts WHERE id = ?').run(id);
    if (result.changes === 0) {
      res.status(404).json({ error: 'Contact not found' });
      return;
    }
    db.recordAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'DELETE_CONTACT',
      entityType: 'contact',
      entityId: id,
    });
    res.json({ deleted: true });
  });

  router.post('/:id/test-notification', requireRole('admin', 'manufacturer'), async (req, res) => {
    const confirmed = Boolean(req.body?.confirmed);
    if (!confirmed) {
      res.status(400).json({
        error: 'Explicit confirmation (confirmed: true) is required before sending a test notification.',
      });
      return;
    }

    const row = db.db.prepare('SELECT * FROM contacts WHERE id = ?').get(String(req.params.id)) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Contact not found' });
      return;
    }

    const contact = mapRow(row, getAssignedMap(db));
    const shipmentCode = typeof req.body?.shipment_code === 'string' ? req.body.shipment_code : 'PT-001';
    const channel = req.body?.channel === 'email' ? 'email' : 'sms';
    const log = await notifications.sendTestNotification(
      contact,
      shipmentCode,
      isSimulationMode(),
      channel
    );
    res.json({ log });
  });

  return router;
}
