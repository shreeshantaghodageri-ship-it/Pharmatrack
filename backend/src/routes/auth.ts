import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { hashPassword, verifyPassword, type PharmaDatabase } from '../db/database.ts';
import {
  normalizeRole,
  requireAuth,
  requireRole,
  signToken,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8, 'New password must be at least 8 characters.'),
});

const createUserSchema = z.object({
  email: z.string().trim().email(),
  name: z.string().trim().min(2).max(120),
  role: z.enum(['admin', 'manufacturer', 'retailer']),
  company_name: z.string().trim().max(150).default(''),
  linked_contact_id: z.string().nullable().optional(),
  password: z.string().min(8, 'Password must be at least 8 characters.'),
});

const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  role: z.enum(['admin', 'manufacturer', 'retailer']).optional(),
  company_name: z.string().trim().max(150).optional(),
  linked_contact_id: z.string().nullable().optional(),
  active: z.boolean().optional(),
});

export function createAuthRouter(db: PharmaDatabase): Router {
  const router = Router();

  router.post('/login', (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid email and password are required.' });
      return;
    }

    const row = db.db
      .prepare(
        'SELECT id, email, name, role, company_name, linked_contact_id, active, password_hash FROM users WHERE email = ?'
      )
      .get(parsed.data.email.toLowerCase()) as
      | {
          id: string;
          email: string;
          name: string;
          role: string;
          company_name: string;
          linked_contact_id: string | null;
          active: number;
          password_hash: string;
        }
      | undefined;

    if (!row || !verifyPassword(parsed.data.password, row.password_hash)) {
      res.status(401).json({ error: 'Invalid operator credentials.' });
      return;
    }

    if (!row.active) {
      res.status(403).json({ error: 'This account is disabled. Contact an administrator.' });
      return;
    }

    const user = {
      id: row.id,
      email: row.email,
      name: row.name,
      role: normalizeRole(row.role),
      company_name: row.company_name || '',
      linked_contact_id: row.linked_contact_id ?? null,
    };
    const token = signToken(user);
    db.recordAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'LOGIN',
      entityType: 'user',
      entityId: user.id,
    });
    res.json({ token, user });
  });

  router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  router.post('/change-password', requireAuth, (req: AuthenticatedRequest, res) => {
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password payload.' });
      return;
    }

    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({ error: 'Unauthorized.' });
      return;
    }

    const row = db.db
      .prepare('SELECT id, password_hash FROM users WHERE id = ?')
      .get(userId) as { id: string; password_hash: string } | undefined;

    if (!row || !verifyPassword(parsed.data.currentPassword, row.password_hash)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }

    db.db
      .prepare('UPDATE users SET password_hash = ? WHERE id = ?')
      .run(hashPassword(parsed.data.newPassword), userId);

    db.recordAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'CHANGE_PASSWORD',
      entityType: 'user',
      entityId: userId,
    });

    res.json({ updated: true });
  });

  // ---------------- Admin User & Role Management ----------------
  router.get('/users', requireAuth, requireRole('admin'), (_req, res) => {
    const rows = db.db
      .prepare(
        'SELECT id, email, name, role, company_name, linked_contact_id, active, created_at FROM users ORDER BY created_at DESC'
      )
      .all() as Array<Record<string, unknown>>;

    res.json({
      users: rows.map((r) => ({
        id: String(r.id),
        email: String(r.email),
        name: String(r.name),
        role: normalizeRole(String(r.role)),
        company_name: String(r.company_name || ''),
        linked_contact_id: r.linked_contact_id ? String(r.linked_contact_id) : null,
        active: Boolean(r.active),
        created_at: String(r.created_at),
      })),
    });
  });

  router.post('/users', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid user payload.' });
      return;
    }
    const d = parsed.data;
    const id = `user-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();

    try {
      db.db
        .prepare(
          'INSERT INTO users (id, email, name, role, company_name, linked_contact_id, active, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)'
        )
        .run(
          id,
          d.email.toLowerCase(),
          d.name,
          d.role,
          d.company_name,
          d.linked_contact_id ?? null,
          hashPassword(d.password),
          now
        );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create user';
      res.status(409).json({ error: msg.includes('UNIQUE') ? 'Email already registered.' : msg });
      return;
    }

    db.recordAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'CREATE_USER',
      entityType: 'user',
      entityId: id,
      details: { email: d.email.toLowerCase(), role: d.role },
    });

    res.status(201).json({
      user: {
        id,
        email: d.email.toLowerCase(),
        name: d.name,
        role: d.role,
        company_name: d.company_name,
        linked_contact_id: d.linked_contact_id ?? null,
        active: true,
        created_at: now,
      },
    });
  });

  router.patch('/users/:id', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    const parsed = updateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid user update.' });
      return;
    }
    const existing = db.db
      .prepare('SELECT id, email, name, role, company_name, linked_contact_id, active FROM users WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const d = parsed.data;
    db.db
      .prepare(
        'UPDATE users SET name = ?, role = ?, company_name = ?, linked_contact_id = ?, active = ? WHERE id = ?'
      )
      .run(
        d.name ?? String(existing.name),
        d.role ?? String(existing.role),
        d.company_name ?? String(existing.company_name || ''),
        d.linked_contact_id !== undefined
          ? d.linked_contact_id
          : (existing.linked_contact_id ? String(existing.linked_contact_id) : null),
        d.active !== undefined ? (d.active ? 1 : 0) : Number(existing.active),
        id
      );

    db.recordAudit({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'UPDATE_USER',
      entityType: 'user',
      entityId: id,
      details: d,
    });

    res.json({ updated: true });
  });

  return router;
}
