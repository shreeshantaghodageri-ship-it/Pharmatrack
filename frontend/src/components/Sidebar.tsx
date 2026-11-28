import {
  LayoutDashboard,
  LineChart,
  MapPin,
  Package,
  ShieldAlert,
  BellRing,
  Users,
  Usb,
  Settings,
  Building2,
  Pill,
  MailCheck,
  ChevronLeft,
  ChevronRight,
  X,
} from 'lucide-react';
import { PharmaTreckLogo } from './Logo.tsx';
import { cn } from '../lib/utils.ts';
import type { NavTab, UserRole } from '../types/index.ts';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  activeAlertsCount: number;
  userRole: UserRole;
}

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  icon: typeof LayoutDashboard;
  roles: UserRole[];
}> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, roles: ['admin', 'manufacturer', 'retailer'] },
  { id: 'manufacturer', label: 'Manufacturer Portal', icon: Building2, roles: ['admin', 'manufacturer'] },
  { id: 'medicines', label: 'Medicine Management', icon: Pill, roles: ['admin', 'manufacturer', 'retailer'] },
  { id: 'shipments', label: 'Shipment Management', icon: Package, roles: ['admin', 'manufacturer', 'retailer'] },
  { id: 'analytics', label: 'Sensor Analytics', icon: LineChart, roles: ['admin', 'manufacturer', 'retailer'] },
  { id: 'gps', label: 'Live GPS Tracking', icon: MapPin, roles: ['admin', 'manufacturer', 'retailer'] },
  { id: 'security', label: 'Security Monitoring', icon: ShieldAlert, roles: ['admin', 'manufacturer', 'retailer'] },
  { id: 'alerts', label: 'Alert History', icon: BellRing, roles: ['admin', 'manufacturer', 'retailer'] },
  { id: 'notifications', label: 'Notification History', icon: MailCheck, roles: ['admin', 'manufacturer', 'retailer'] },
  { id: 'contacts', label: 'Contact Management', icon: Users, roles: ['admin', 'manufacturer', 'retailer'] },
  { id: 'device', label: 'Device Connection', icon: Usb, roles: ['admin'] },
  { id: 'settings', label: 'Settings', icon: Settings, roles: ['admin'] },
];

export function Sidebar({
  activeTab,
  onSelectTab,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  activeAlertsCount,
  userRole,
}: SidebarProps) {
  const visibleItems = NAV_ITEMS.filter((i) => i.roles.includes(userRole));

  const navList = (isMobile = false) => (
    <nav className="flex-1 space-y-1 overflow-y-auto px-2.5 py-3">
      {visibleItems.map((item) => {
        const Icon = item.icon;
        const active = activeTab === item.id;
        return (
          <button
            key={item.id}
            onClick={() => {
              onSelectTab(item.id);
              if (isMobile) onCloseMobile();
            }}
            title={collapsed && !isMobile ? item.label : undefined}
            className={cn(
              'flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left text-sm font-medium transition-colors',
              active
                ? 'bg-teal-50 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-100',
              collapsed && !isMobile && 'justify-center px-2'
            )}
          >
            <Icon
              className={cn(
                'h-4 w-4 shrink-0',
                active ? 'text-teal-700 dark:text-teal-400' : 'text-slate-500 dark:text-slate-400'
              )}
            />
            {(!collapsed || isMobile) && (
              <span className="flex-1 truncate">{item.label}</span>
            )}
            {(!collapsed || isMobile) &&
              (item.id === 'alerts' || item.id === 'security') &&
              activeAlertsCount > 0 && (
                <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 dark:bg-red-950 dark:text-red-300">
                  {activeAlertsCount}
                </span>
              )}
          </button>
        );
      })}
    </nav>
  );

  return (
    <>
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={cn(
          'hidden shrink-0 flex-col border-r border-slate-200 bg-white transition-all duration-200 dark:border-slate-800 dark:bg-slate-900 lg:flex',
          collapsed ? 'w-16' : 'w-64'
        )}
      >
        <div
          className={cn(
            'flex h-16 items-center border-b border-slate-200 px-3 dark:border-slate-800',
            collapsed ? 'justify-center' : 'justify-between'
          )}
        >
          <PharmaTreckLogo compact={collapsed} />
          {!collapsed && (
            <button
              onClick={onToggleCollapse}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              aria-label="Collapse sidebar"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          )}
        </div>

        {navList(false)}

        {collapsed && (
          <div className="border-t border-slate-200 p-2 dark:border-slate-800">
            <button
              onClick={onToggleCollapse}
              className="flex w-full items-center justify-center rounded-md p-2 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
              aria-label="Expand sidebar"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-slate-950/50" onClick={onCloseMobile} />
          <aside className="relative z-10 flex w-72 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="flex h-16 items-center justify-between border-b border-slate-200 px-4 dark:border-slate-800">
              <PharmaTreckLogo />
              <button
                onClick={onCloseMobile}
                className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close navigation"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {navList(true)}
          </aside>
        </div>
      )}
    </>
  );
}
