import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PharmaDatabase, verifyPassword } from '../src/db/database.ts';

describe('Admin Credential Synchronization', () => {
  it('updates existing admin password hash when .env credentials change', () => {
    const db = new PharmaDatabase(':memory:');

    db.syncAdminFromEnv(new Date().toISOString(), 'admin@pharmatreck.local', 'InitialPass!123', 'Admin');
    const row1 = db.db
      .prepare('SELECT email, password_hash FROM users WHERE id = ?')
      .get('user-admin-1') as { email: string; password_hash: string };
    assert.equal(verifyPassword('InitialPass!123', row1.password_hash), true);

    db.syncAdminFromEnv(new Date().toISOString(), 'ops@pharmatreck.local', 'UpdatedSecret#99', 'Ops Lead');
    const row2 = db.db
      .prepare('SELECT email, name, password_hash FROM users WHERE id = ?')
      .get('user-admin-1') as { email: string; name: string; password_hash: string };

    assert.equal(row2.email, 'ops@pharmatreck.local');
    assert.equal(row2.name, 'Ops Lead');
    assert.equal(verifyPassword('InitialPass!123', row2.password_hash), false);
    assert.equal(verifyPassword('UpdatedSecret#99', row2.password_hash), true);

    db.close();
  });
});

