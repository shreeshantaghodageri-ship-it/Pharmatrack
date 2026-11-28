import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { env } from '../config/env.ts';
import type { UserRole } from '../types/index.ts';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  company_name: string;
  linked_contact_id: string | null;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

export function normalizeRole(rawRole: string): UserRole {
  if (rawRole === 'manufacturer') return 'manufacturer';
  if (rawRole === 'retailer') return 'retailer';
  return 'admin';
}

function base64UrlEncode(data: string | Buffer): string {
  return Buffer.from(data)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(str: string): string {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  return Buffer.from(padded, 'base64').toString('utf-8');
}

export function signToken(user: AuthUser, expiresInSec = 60 * 60 * 24): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      company_name: user.company_name,
      linked_contact_id: user.linked_contact_id,
      iat: nowSec,
      exp: nowSec + expiresInSec,
    })
  );
  const signature = base64UrlEncode(
    crypto.createHmac('sha256', env.jwtSecret).update(`${header}.${payload}`).digest()
  );
  return `${header}.${payload}.${signature}`;
}

export function verifyToken(token: string): AuthUser | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, payload, signature] = parts;
    const expectedSig = base64UrlEncode(
      crypto.createHmac('sha256', env.jwtSecret).update(`${header}.${payload}`).digest()
    );
    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const decoded = JSON.parse(base64UrlDecode(payload)) as {
      sub: string;
      email: string;
      name: string;
      role: string;
      company_name?: string;
      linked_contact_id?: string | null;
      exp: number;
    };
    if (!decoded.exp || decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return {
      id: decoded.sub,
      email: decoded.email,
      name: decoded.name,
      role: normalizeRole(decoded.role),
      company_name: decoded.company_name || '',
      linked_contact_id: decoded.linked_contact_id ?? null,
    };
  } catch {
    return null;
  }
}

export function extractToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const queryToken = req.query.token;
  if (typeof queryToken === 'string' && queryToken.length > 0) {
    return queryToken;
  }
  return null;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required to access this resource.' });
    return;
  }
  const user = verifyToken(token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired session token.' });
    return;
  }
  req.user = user;
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({
        error: `Access denied for role '${req.user.role}'. Required role: ${roles.join(' or ')}.`,
      });
      return;
    }
    next();
  };
}

export function getAccessibleShipmentIds(
  db: { prepare: (sql: string) => { all: (...params: Array<string | number | null>) => unknown[] } },
  user: AuthUser
): Set<string> | null {
  if (user.role === 'admin') return null; // Unrestricted

  if (user.role === 'manufacturer') {
    const rows = db
      .prepare('SELECT id FROM shipments WHERE manufacturer_user_id = ?')
      .all(user.id) as Array<{ id: string }>;
    return new Set(rows.map((r) => r.id));
  }

  // Retailer: assigned via retailer_user_id, retailer_id, or shipment_contacts
  const rows = db
    .prepare(`
      SELECT DISTINCT s.id
      FROM shipments s
      LEFT JOIN shipment_contacts sc ON sc.shipment_id = s.id
      WHERE s.retailer_user_id = ?
         OR (? IS NOT NULL AND (s.retailer_id = ? OR sc.contact_id = ?))
    `)
    .all(user.id, user.linked_contact_id, user.linked_contact_id, user.linked_contact_id) as Array<{
    id: string;
  }>;
  return new Set(rows.map((r) => r.id));
}
