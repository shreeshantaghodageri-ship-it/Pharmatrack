import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.ts';
import type { PharmaDatabase } from '../db/database.ts';
import {
  requireAuth,
  requireRole,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import type { Medicine } from '../types/index.ts';

const ALLOWED_DOC_MIMES = new Set([
  'application/pdf',
  'text/plain',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/png',
  'image/jpeg',
]);

const medicineSchema = z.object({
  name: z.string().trim().min(2, 'Medicine name is required.').max(160),
  generic_name: z.string().trim().max(160).default(''),
  brand_name: z.string().trim().max(160).default(''),
  manufacturer_name: z.string().trim().min(2, 'Manufacturer name is required.').max(160),
  category: z.string().trim().min(2).max(100),
  dosage_form: z.string().trim().max(100).default(''),
  strength: z.string().trim().max(100).default(''),
  batch_number: z.string().trim().min(1, 'Batch number is required.').max(80),
  manufacturing_date: z.string().trim().max(40).default(''),
  expiry_date: z.string().trim().max(40).default(''),
  quantity: z.number().nonnegative().default(0),
  unit: z.string().trim().min(1).max(40).default('vials'),
  description: z.string().trim().max(1500).default(''),
  packaging_info: z.string().trim().max(500).default(''),
  photo_data_url: z.string().max(2_800_000).nullable().optional(),
  document_name: z.string().trim().max(180).nullable().optional(),
  document_mime: z.string().trim().max(120).nullable().optional(),
  document_base64: z.string().max(7_000_000).nullable().optional(),
  storage: z.object({
    min_temp_c: z.number().min(-90).max(60),
    max_temp_c: z.number().min(-90).max(60),
    max_excursion_minutes: z.number().min(0.5).max(10080),
    max_impact_g: z.number().min(1.1).max(16),
    max_vibration_rms_g: z.number().min(0.05).max(5),
    max_gyro_dps: z.number().min(5).max(1500),
    special_handling: z.string().trim().max(1000).default(''),
    cold_chain_required: z.boolean().default(true),
    authorized_opening_req: z.string().trim().max(500).default(''),
    transport_restrictions: z.string().trim().max(500).default(''),
    unmonitored_requirements: z.string().trim().max(500).default(''),
    reference_doc_name: z.string().trim().max(180).default(''),
    validated_by_manufacturer: z.boolean(),
  }),
});

export function mapMedicineRow(r: Record<string, unknown>): Medicine {
  return {
    id: String(r.id),
    medicine_code: String(r.medicine_code),
    name: String(r.name),
    generic_name: String(r.generic_name || ''),
    brand_name: String(r.brand_name || ''),
    manufacturer_user_id: r.manufacturer_user_id ? String(r.manufacturer_user_id) : null,
    manufacturer_name: String(r.manufacturer_name),
    category: String(r.category || ''),
    dosage_form: String(r.dosage_form || ''),
    strength: String(r.strength || ''),
    batch_number: String(r.batch_number),
    manufacturing_date: String(r.manufacturing_date || ''),
    expiry_date: String(r.expiry_date || ''),
    quantity: Number(r.quantity || 0),
    unit: String(r.unit || 'vials'),
    description: String(r.description || ''),
    packaging_info: String(r.packaging_info || ''),
    photo_data_url: r.photo_data_url ? String(r.photo_data_url) : null,
    document_name: r.document_name ? String(r.document_name) : null,
    document_mime: r.document_mime ? String(r.document_mime) : null,
    has_document: Boolean(r.document_path),
    is_example: Boolean(r.is_example),
    storage: {
      medicine_id: String(r.id),
      min_temp_c: Number(r.min_temp_c),
      max_temp_c: Number(r.max_temp_c),
      max_excursion_minutes: Number(r.max_excursion_minutes),
      max_impact_g: Number(r.max_impact_g),
      max_vibration_rms_g: Number(r.max_vibration_rms_g),
      max_gyro_dps: Number(r.max_gyro_dps),
      special_handling: String(r.special_handling || ''),
      cold_chain_required: Boolean(r.cold_chain_required),
      authorized_opening_req: String(r.authorized_opening_req || ''),
      transport_restrictions: String(r.transport_restrictions || ''),
      unmonitored_requirements: String(r.unmonitored_requirements || ''),
      reference_doc_name: String(r.reference_doc_name || ''),
      validated_by_manufacturer: Boolean(r.validated_by_manufacturer),
      validated_at: r.validated_at ? String(r.validated_at) : null,
      updated_at: String(r.req_updated_at || r.updated_at),
    },
    created_at: String(r.created_at),
    updated_at: String(r.updated_at),
  };
}

function generateMedicineCode(db: PharmaDatabase): string {
  const year = new Date().getFullYear();
  const cnt = db.db.prepare('SELECT COUNT(*) AS cnt FROM medicines').get() as { cnt: number };
  const seq = String(cnt.cnt + 1).padStart(4, '0');
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `MED-${year}-${seq}-${suffix}`;
}

function saveUploadedDoc(
  medicineId: string,
  docName: string | null | undefined,
  docMime: string | null | undefined,
  docBase64: string | null | undefined
): { docName: string | null; docMime: string | null; docPath: string | null } {
  if (!docBase64 || !docName) {
    return { docName: null, docMime: null, docPath: null };
  }
  const mime = docMime || 'application/octet-stream';
  if (!ALLOWED_DOC_MIMES.has(mime)) {
    throw new Error('Unsupported document type. Allowed: PDF, PNG, JPEG, TXT, DOC, DOCX.');
  }
  const cleanB64 = docBase64.includes(',') ? docBase64.split(',')[1] : docBase64;
  const buf = Buffer.from(cleanB64, 'base64');
  if (buf.length > 5 * 1024 * 1024) {
    throw new Error('Supporting document exceeds 5 MB limit.');
  }
  fs.mkdirSync(env.uploadsDir, { recursive: true });
  const ext = path.extname(path.basename(docName)).replace(/[^.a-zA-Z0-9]/g, '') || '.bin';
  const storedFilename = `${medicineId}-${Date.now()}${ext}`;
  const fullPath = path.join(env.uploadsDir, storedFilename);
  fs.writeFileSync(fullPath, buf);
  return {
    docName: path.basename(docName),
    docMime: mime,
    docPath: storedFilename,
  };
}

const SELECT_MED_SQL = `
  SELECT m.*, r.min_temp_c, r.max_temp_c, r.max_excursion_minutes, r.max_impact_g,
         r.max_vibration_rms_g, r.max_gyro_dps, r.special_handling, r.cold_chain_required,
         r.authorized_opening_req, r.transport_restrictions, r.unmonitored_requirements,
         r.reference_doc_name, r.validated_by_manufacturer, r.validated_at, r.updated_at AS req_updated_at
  FROM medicines m
  INNER JOIN medicine_storage_requirements r ON r.medicine_id = m.id
`;

export function createMedicinesRouter(db: PharmaDatabase): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/', (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    let rows: Array<Record<string, unknown>>;

    if (user.role === 'admin') {
      rows = db.db
        .prepare(`${SELECT_MED_SQL} ORDER BY m.is_example ASC, m.updated_at DESC`)
        .all() as Array<Record<string, unknown>>;
    } else if (user.role === 'manufacturer') {
      rows = db.db
        .prepare(`${SELECT_MED_SQL} WHERE m.manufacturer_user_id = ? OR m.is_example = 1 ORDER BY m.is_example ASC, m.updated_at DESC`)
        .all(user.id) as Array<Record<string, unknown>>;
    } else {
      // Retailer: medicines linked to assigned shipments
      rows = db.db
        .prepare(`
          ${SELECT_MED_SQL}
          WHERE m.id IN (
            SELECT DISTINCT s.medicine_id FROM shipments s
            LEFT JOIN shipment_contacts sc ON sc.shipment_id = s.id
            WHERE s.medicine_id IS NOT NULL
              AND (s.retailer_user_id = ? OR (? IS NOT NULL AND (s.retailer_id = ? OR sc.contact_id = ?)))
          )
          ORDER BY m.updated_at DESC
        `)
        .all(user.id, user.linked_contact_id, user.linked_contact_id, user.linked_contact_id) as Array<
        Record<string, unknown>
      >;
    }

    res.json({ medicines: rows.map(mapMedicineRow) });
  });

  router.post('/', requireRole('admin', 'manufacturer'), (req: AuthenticatedRequest, res) => {
    const parsed = medicineSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid medicine payload.' });
      return;
    }

    const d = parsed.data;
    if (d.storage.min_temp_c >= d.storage.max_temp_c) {
      res.status(400).json({ error: 'Minimum temperature must be lower than maximum temperature.' });
      return;
    }
    if (!d.storage.validated_by_manufacturer) {
      res.status(400).json({
        error: 'Explicit manufacturer validation of product-specific storage thresholds is required.',
      });
      return;
    }

    if (d.photo_data_url && !d.photo_data_url.startsWith('data:image/')) {
      res.status(400).json({ error: 'Product photograph must be a valid image data URL.' });
      return;
    }

    const id = `med-${crypto.randomUUID().slice(0, 8)}`;
    const code = generateMedicineCode(db);
    const now = new Date().toISOString();

    let savedDoc = { docName: null as string | null, docMime: null as string | null, docPath: null as string | null };
    try {
      savedDoc = saveUploadedDoc(id, d.document_name, d.document_mime, d.document_base64);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Document upload failed.' });
      return;
    }

    db.db
      .prepare(`
        INSERT INTO medicines (
          id, medicine_code, name, generic_name, brand_name, manufacturer_user_id,
          manufacturer_name, category, dosage_form, strength, batch_number,
          manufacturing_date, expiry_date, quantity, unit, description, packaging_info,
          photo_data_url, document_name, document_mime, document_path, is_example,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      `)
      .run(
        id,
        code,
        d.name,
        d.generic_name,
        d.brand_name,
        req.user!.id,
        d.manufacturer_name,
        d.category,
        d.dosage_form,
        d.strength,
        d.batch_number,
        d.manufacturing_date,
        d.expiry_date,
        d.quantity,
        d.unit,
        d.description,
        d.packaging_info,
        d.photo_data_url ?? null,
        savedDoc.docName,
        savedDoc.docMime,
        savedDoc.docPath,
        now,
        now
      );

    db.db
      .prepare(`
        INSERT INTO medicine_storage_requirements (
          medicine_id, min_temp_c, max_temp_c, max_excursion_minutes, max_impact_g,
          max_vibration_rms_g, max_gyro_dps, special_handling, cold_chain_required,
          authorized_opening_req, transport_restrictions, unmonitored_requirements,
          reference_doc_name, validated_by_manufacturer, validated_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        d.storage.min_temp_c,
        d.storage.max_temp_c,
        d.storage.max_excursion_minutes,
        d.storage.max_impact_g,
        d.storage.max_vibration_rms_g,
        d.storage.max_gyro_dps,
        d.storage.special_handling,
        d.storage.cold_chain_required ? 1 : 0,
        d.storage.authorized_opening_req,
        d.storage.transport_restrictions,
        d.storage.unmonitored_requirements,
        d.storage.reference_doc_name || savedDoc.docName || '',
        1,
        now,
        now
      );

    db.recordAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'REGISTER_MEDICINE',
      entityType: 'medicine',
      entityId: id,
      details: {
        medicine_code: code,
        name: d.name,
        min_temp_c: d.storage.min_temp_c,
        max_temp_c: d.storage.max_temp_c,
      },
    });

    const row = db.db.prepare(`${SELECT_MED_SQL} WHERE m.id = ?`).get(id) as Record<string, unknown>;
    res.status(201).json({ medicine: mapMedicineRow(row) });
  });

  router.put('/:id', requireRole('admin', 'manufacturer'), (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    const existing = db.db
      .prepare('SELECT id, manufacturer_user_id, document_name, document_mime, document_path, photo_data_url FROM medicines WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Medicine not found.' });
      return;
    }

    if (
      req.user!.role === 'manufacturer' &&
      existing.manufacturer_user_id !== req.user!.id
    ) {
      res.status(403).json({ error: 'You may only edit medicines registered by your manufacturer account.' });
      return;
    }

    const parsed = medicineSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid medicine payload.' });
      return;
    }

    const d = parsed.data;
    if (d.storage.min_temp_c >= d.storage.max_temp_c) {
      res.status(400).json({ error: 'Minimum temperature must be lower than maximum temperature.' });
      return;
    }
    if (!d.storage.validated_by_manufacturer) {
      res.status(400).json({ error: 'Manufacturer threshold validation confirmation is required.' });
      return;
    }

    let docMeta = {
      docName: existing.document_name ? String(existing.document_name) : null,
      docMime: existing.document_mime ? String(existing.document_mime) : null,
      docPath: existing.document_path ? String(existing.document_path) : null,
    };

    if (d.document_base64 && d.document_name) {
      try {
        docMeta = saveUploadedDoc(id, d.document_name, d.document_mime, d.document_base64);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Document upload failed.' });
        return;
      }
    }

    const now = new Date().toISOString();
    const photoUrl =
      d.photo_data_url !== undefined
        ? d.photo_data_url
        : existing.photo_data_url
          ? String(existing.photo_data_url)
          : null;

    db.db
      .prepare(`
        UPDATE medicines SET
          name = ?, generic_name = ?, brand_name = ?, manufacturer_name = ?, category = ?,
          dosage_form = ?, strength = ?, batch_number = ?, manufacturing_date = ?,
          expiry_date = ?, quantity = ?, unit = ?, description = ?, packaging_info = ?,
          photo_data_url = ?, document_name = ?, document_mime = ?, document_path = ?,
          updated_at = ?
        WHERE id = ?
      `)
      .run(
        d.name,
        d.generic_name,
        d.brand_name,
        d.manufacturer_name,
        d.category,
        d.dosage_form,
        d.strength,
        d.batch_number,
        d.manufacturing_date,
        d.expiry_date,
        d.quantity,
        d.unit,
        d.description,
        d.packaging_info,
        photoUrl,
        docMeta.docName,
        docMeta.docMime,
        docMeta.docPath,
        now,
        id
      );

    db.db
      .prepare(`
        UPDATE medicine_storage_requirements SET
          min_temp_c = ?, max_temp_c = ?, max_excursion_minutes = ?, max_impact_g = ?,
          max_vibration_rms_g = ?, max_gyro_dps = ?, special_handling = ?,
          cold_chain_required = ?, authorized_opening_req = ?, transport_restrictions = ?,
          unmonitored_requirements = ?, reference_doc_name = ?, validated_by_manufacturer = 1,
          validated_at = ?, updated_at = ?
        WHERE medicine_id = ?
      `)
      .run(
        d.storage.min_temp_c,
        d.storage.max_temp_c,
        d.storage.max_excursion_minutes,
        d.storage.max_impact_g,
        d.storage.max_vibration_rms_g,
        d.storage.max_gyro_dps,
        d.storage.special_handling,
        d.storage.cold_chain_required ? 1 : 0,
        d.storage.authorized_opening_req,
        d.storage.transport_restrictions,
        d.storage.unmonitored_requirements,
        d.storage.reference_doc_name || docMeta.docName || '',
        now,
        now,
        id
      );

    // Sync temperature thresholds & product name to any linked shipments that haven't been archived
    db.db
      .prepare(`
        UPDATE shipments
        SET product_name = ?, batch_number = ?, min_temp = ?, max_temp = ?, updated_at = ?
        WHERE medicine_id = ? AND status != 'archived'
      `)
      .run(d.name, d.batch_number, d.storage.min_temp_c, d.storage.max_temp_c, now, id);

    db.recordAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'UPDATE_MEDICINE',
      entityType: 'medicine',
      entityId: id,
    });

    const row = db.db.prepare(`${SELECT_MED_SQL} WHERE m.id = ?`).get(id) as Record<string, unknown>;
    res.json({ medicine: mapMedicineRow(row) });
  });

  router.get('/:id/document', (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    const row = db.db
      .prepare('SELECT document_name, document_mime, document_path FROM medicines WHERE id = ?')
      .get(id) as { document_name?: string; document_mime?: string; document_path?: string } | undefined;

    if (!row || !row.document_path) {
      res.status(404).json({ error: 'No supporting document attached to this medicine.' });
      return;
    }

    const safeFile = path.basename(row.document_path);
    const fullPath = path.join(env.uploadsDir, safeFile);
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Uploaded document file not found on server.' });
      return;
    }

    res.setHeader('Content-Type', row.document_mime || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${(row.document_name || safeFile).replace(/"/g, '')}"`
    );
    res.sendFile(fullPath);
  });

  router.delete('/:id', requireRole('admin', 'manufacturer'), (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    const existing = db.db
      .prepare('SELECT id, manufacturer_user_id, is_example FROM medicines WHERE id = ?')
      .get(id) as { id: string; manufacturer_user_id: string | null; is_example: number } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Medicine not found.' });
      return;
    }
    if (existing.is_example && req.user!.role !== 'admin') {
      res.status(403).json({ error: 'Only administrators can delete the example medicine profile.' });
      return;
    }
    if (req.user!.role === 'manufacturer' && existing.manufacturer_user_id !== req.user!.id) {
      res.status(403).json({ error: 'You may only delete your own medicine profiles.' });
      return;
    }

    const activeUse = db.db
      .prepare("SELECT COUNT(*) AS cnt FROM shipments WHERE medicine_id = ? AND status != 'archived'")
      .get(id) as { cnt: number };
    if (activeUse.cnt > 0) {
      res.status(409).json({
        error: 'Cannot delete a medicine currently assigned to active shipments. Archive those shipments first.',
      });
      return;
    }

    db.db.prepare('DELETE FROM medicines WHERE id = ?').run(id);
    db.recordAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'DELETE_MEDICINE',
      entityType: 'medicine',
      entityId: id,
    });
    res.json({ deleted: true });
  });

  return router;
}

