import { useEffect, useState } from 'react';
import {
  Bell,
  Menu,
  Moon,
  Sun,
  LogOut,
  Radio,
  FlaskConical,
  WifiOff,
  CheckCircle2,
} from 'lucide-react';
import { Badge, Select } from './ui/primitives.tsx';
import { formatShortDateIST, formatTimeIST } from '../lib/utils.ts';
import type {
  AlertRecord,
  AuthUser,
  DataMode,
  SerialStatus,
  Shipment,
  TelemetryPoint,
} from '../types/index.ts';

interface TopBarProps {
  onOpenMobileMenu: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  mode: DataMode;
  serialStatus: SerialStatus;
  latestTelemetry: TelemetryPoint | null;
  shipments: Shipment[];
  selectedShipmentId: string;
  onSelectShipment: (id: string) => void;
  activeAlerts: AlertRecord[];
  onNavigateAlerts: () => void;
  user: AuthUser;
  onLogout: () => void;
}

export function TopBar({
  onOpenMobileMenu,
  theme,
  onToggleTheme,
  mode,
  serialStatus,
  latestTelemetry,
  shipments,
  selectedShipmentId,
  onSelectShipment,
  activeAlerts,
  onNavigateAlerts,
  user,
  onLogout,
}: TopBarProps) {
  const [now, setNow] = useState(new Date());
  const [notifOpen, setNotifOpen] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const s3Online = mode === 'simulation' || serialStatus.connected;
  const c3Online = Boolean(s3Online && latestTelemetry?.c3_connected);

  return (
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex min-w-0 items-center gap-3">
        <button
          onClick={onOpenMobileMenu}
          className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 lg:hidden"
          aria-label="Open menu"
        >
          <Menu className="h-5 w-5" />
        </button>

        <div className="hidden items-center gap-2 sm:flex">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Active Shipment:
          </span>
          <Select
            value={selectedShipmentId}
            onChange={(e) => onSelectShipment(e.target.value)}
            className="h-8 w-56 py-1 text-xs font-medium"
          >
            {shipments.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} — {s.product_name}
              </option>
            ))}
          </Select>
        </div>

        {mode === 'simulation' ? (
          <Badge variant="warning" className="shrink-0">
            <FlaskConical className="h-3 w-3" />
            DEMO SIMULATION MODE
          </Badge>
        ) : (
          <Badge variant={serialStatus.connected ? 'teal' : 'unavailable'} className="shrink-0">
            <Radio className="h-3 w-3" />
            {serialStatus.connected ? `HARDWARE (${serialStatus.port})` : 'HARDWARE STANDBY'}
          </Badge>
        )}
      </div>

      <div className="flex items-center gap-2.5">
        {/* Connectivity Indicators */}
        <div className="hidden items-center gap-1.5 xl:flex">
          <Badge variant={s3Online ? 'normal' : 'unavailable'}>
            {s3Online ? <CheckCircle2 className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
            ESP32-S3: {s3Online ? 'Online' : 'Offline'}
          </Badge>
          <Badge variant={c3Online ? 'normal' : 'unavailable'}>
            {c3Online ? <CheckCircle2 className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
            ESP32-C3: {c3Online ? 'Linked' : 'Offline'}
          </Badge>
        </div>

        {/* IST Date & Time */}
        <div className="hidden flex-col items-end border-r border-slate-200 pr-3 text-right dark:border-slate-800 md:flex">
          <span className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">
            {formatTimeIST(now)} IST
          </span>
          <span className="text-[10px] text-slate-500 dark:text-slate-400">
            {formatShortDateIST(now)}
          </span>
        </div>

        {/* Notifications Popover */}
        <div className="relative">
          <button
            onClick={() => setNotifOpen((v) => !v)}
            className="relative rounded-md border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            aria-label="Notifications"
          >
            <Bell className="h-4 w-4" />
            {activeAlerts.length > 0 && (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold text-white">
                {activeAlerts.length}
              </span>
            )}
          </button>

          {notifOpen && (
            <div className="absolute right-0 mt-2 w-80 rounded-lg border border-slate-200 bg-white p-3 shadow-lg dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Unacknowledged Alerts ({activeAlerts.length})
                </span>
                <button
                  onClick={() => {
                    setNotifOpen(false);
                    onNavigateAlerts();
                  }}
                  className="text-xs font-medium text-teal-700 hover:underline dark:text-teal-400"
                >
                  View all
                </button>
              </div>
              {activeAlerts.length === 0 ? (
                <p className="py-4 text-center text-xs text-slate-500">
                  No unacknowledged security or thermal alerts.
                </p>
              ) : (
                <div className="max-h-64 space-y-2 overflow-y-auto">
                  {activeAlerts.slice(0, 6).map((a) => (
                    <div
                      key={a.id}
                      className="rounded-md border border-slate-100 bg-slate-50 p-2 text-xs dark:border-slate-800 dark:bg-slate-950"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {a.title}
                        </span>
                        <Badge variant={a.severity === 'critical' ? 'critical' : 'warning'}>
                          {a.severity}
                        </Badge>
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11px] text-slate-500 dark:text-slate-400">
                        {a.reason}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Theme Switcher */}
        <button
          onClick={onToggleTheme}
          className="rounded-md border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          aria-label="Toggle color theme"
        >
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>

        {/* Operator Info + Logout */}
        <div className="flex items-center gap-2 pl-1">
          <div className="hidden text-right sm:block">
            <div className="text-xs font-medium text-slate-800 dark:text-slate-200">{user.name}</div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">{user.role}</div>
          </div>
          <button
            onClick={onLogout}
            title="Sign out"
            className="rounded-md border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </header>
  );
}

