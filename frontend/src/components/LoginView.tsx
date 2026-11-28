import React, { useState } from 'react';
import { Lock, AlertCircle, ShieldCheck } from 'lucide-react';
import { PharmaTreckLogo } from './Logo.tsx';
import { Button, Card, CardContent, Input, Label } from './ui/primitives.tsx';
import { api, setStoredToken } from '../lib/api.ts';
import type { AuthUser } from '../types/index.ts';

export function LoginView({ onSuccess }: { onSuccess: (user: AuthUser, token: string) => void }) {
  const [email, setEmail] = useState('admin@pharmatreck.local');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.login(email, password);
      setStoredToken(res.token);
      onSuccess(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12 dark:bg-slate-950">
      <div className="w-full max-w-md space-y-6">
        <div className="flex justify-center">
          <PharmaTreckLogo />
        </div>

        <Card>
          <CardContent className="p-6">
            <div className="mb-5 flex items-start gap-3">
              <div className="rounded-md bg-teal-50 p-2 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300">
                <Lock className="h-4 w-4" />
              </div>
              <div>
                <h1 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Operator Authentication
                </h1>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Protected access for shipment telemetry, coordinates, contacts, and hardware ports.
                </p>
              </div>
            </div>

            {error && (
              <div className="mb-4 flex items-center gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <Label>Operator Email</Label>
                <Input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@pharmatreck.local"
                />
              </div>

              <div>
                <Label>Password</Label>
                <Input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter operator password"
                />
              </div>

              <Button type="submit" variant="primary" className="w-full" disabled={loading}>
                {loading ? 'Verifying session...' : 'Sign In to Operations Console'}
              </Button>
            </form>

            <div className="mt-5 rounded-md border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                <ShieldCheck className="h-3.5 w-3.5 text-teal-600" />
                <span>Role-Based Portal Access</span>
              </div>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Supports <strong>Administrator</strong>, <strong>Manufacturer</strong>, and <strong>Retailer</strong> accounts. Credentials are configured via <code>.env</code> or Administrator User Management.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

