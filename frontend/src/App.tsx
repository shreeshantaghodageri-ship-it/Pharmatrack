import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { AlertTriangle, X } from 'lucide-react';
import { api, createRealtimeSocket, getStoredToken, setStoredToken } from './lib/api.ts';
import { LoginView } from './components/LoginView.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { TopBar } from './components/TopBar.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { ManufacturerPortalView } from './components/ManufacturerPortalView.tsx';
import { MedicineManagementView } from './components/MedicineManagementView.tsx';
import { SensorAnalyticsView } from './components/SensorAnalyticsView.tsx';
import { GpsTrackingView } from './components/GpsTrackingView.tsx';
import { ShipmentManagementView } from './components/ShipmentManagementView.tsx';
import { SecurityMonitoringView } from './components/SecurityMonitoringView.tsx';
import { AlertHistoryView } from './components/AlertHistoryView.tsx';
import { NotificationHistoryView } from './components/NotificationHistoryView.tsx';
import { ContactManagementView } from './components/ContactManagementView.tsx';
import { DeviceConnectionView } from './components/DeviceConnectionView.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import type {
  AlertRecord,
  AuthUser,
  Contact,
  DataMode,
  DetectionSummary,
  Medicine,
  NavTab,
  NotificationLogRecord,
  SerialPortInfo,
  SerialRawLog,
  SerialStatus,
  Shipment,
  SimulationScenario,
  SimulationState,
  SystemSettings,
  TelemetryPoint,
  UserAccount,
} from './types/index.ts';

export function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('pharma_treck_theme');
    return saved === 'dark' ? 'dark' : 'light';
  });

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [mode, setMode] = useState<DataMode>('hardware');
  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [shipments, setShipments] = useState<Shipment[]>([]);
  const [selectedShipmentId, setSelectedShipmentId] = useState<string>('ship-pt-001');
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [telemetry, setTelemetry] = useState<TelemetryPoint | null>(null);
  const [history, setHistory] = useState<TelemetryPoint[]>([]);
  const [detection, setDetection] = useState<DetectionSummary | null>(null);
  const [alerts, setAlerts] = useState<AlertRecord[]>([]);
  const [notificationLogs, setNotificationLogs] = useState<NotificationLogRecord[]>([]);
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [smsProvider, setSmsProvider] = useState('disabled');
  const [smsProviderConfigured, setSmsProviderConfigured] = useState(false);
  const [emailProvider, setEmailProvider] = useState('disabled');
  const [emailProviderConfigured, setEmailProviderConfigured] = useState(false);

  const [serialPorts, setSerialPorts] = useState<SerialPortInfo[]>([]);
  const [serialStatus, setSerialStatus] = useState<SerialStatus>({
    connected: false,
    port: null,
    baudRate: 115200,
    autoReconnect: true,
    reconnecting: false,
    lastError: null,
    lastPacketAt: null,
    validPackets: 0,
    invalidLines: 0,
    detectedFormat: 'none',
  });
  const [serialLogs, setSerialLogs] = useState<SerialRawLog[]>([]);
  const [simulation, setSimulation] = useState<SimulationState>({
    active: false,
    scenario: 'normal',
    ticksInScenario: 0,
    deviceId: 'PT-001',
    shipmentId: 'ship-pt-001',
    counter: 0,
  });

  const [rangeMinutes, setRangeMinutes] = useState(60);
  const [plotsPaused, setPlotsPaused] = useState(false);
  const [bannerToast, setBannerToast] = useState<AlertRecord | null>(null);

  const socketRef = useRef<Socket | null>(null);
  const plotsPausedRef = useRef(plotsPaused);
  const selectedShipmentRef = useRef(selectedShipmentId);
  const modeRef = useRef(mode);
  const rangeMinutesRef = useRef(rangeMinutes);

  plotsPausedRef.current = plotsPaused;
  selectedShipmentRef.current = selectedShipmentId;
  modeRef.current = mode;
  rangeMinutesRef.current = rangeMinutes;

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    localStorage.setItem('pharma_treck_theme', theme);
  }, [theme]);

  useEffect(() => {
    const handleExpired = () => {
      setUser(null);
      socketRef.current?.disconnect();
      socketRef.current = null;
    };
    window.addEventListener('pharma-auth-expired', handleExpired);

    const token = getStoredToken();
    if (!token) {
      setAuthChecking(false);
      return () => window.removeEventListener('pharma-auth-expired', handleExpired);
    }

    api
      .me()
      .then((res) => setUser(res.user))
      .catch(() => setStoredToken(null))
      .finally(() => setAuthChecking(false));

    return () => window.removeEventListener('pharma-auth-expired', handleExpired);
  }, []);

  const refreshStreamView = useCallback(async (shipId: string, activeMode: DataMode, mins: number) => {
    if (!shipId) return;
    const [latestRes, historyRes, alertsRes, notifRes] = await Promise.all([
      api.getLatestTelemetry(shipId, activeMode),
      api.getTelemetryHistory(shipId, activeMode, mins),
      api.getAlerts(activeMode, shipId),
      api.getNotificationLogs(activeMode),
    ]);
    setTelemetry(latestRes.telemetry);
    setHistory(historyRes.points);
    setAlerts(alertsRes.alerts);
    setNotificationLogs(notifRes.logs);
  }, []);

  const loadCoreData = useCallback(
    async (currentUser: AuthUser) => {
      const [medRes, shipRes, contactRes, settingsRes, serialPortRes, serialStatRes, simRes] =
        await Promise.all([
          api.getMedicines(),
          api.getShipments(false),
          api.getContacts(),
          api.getSettings(),
          api.listSerialPorts(),
          api.getSerialStatus(),
          api.getSimulationStatus(),
        ]);

      setMedicines(medRes.medicines);
      setShipments(shipRes.shipments);
      setContacts(contactRes.contacts);
      setSettings(settingsRes.settings);
      setSmsProvider(settingsRes.smsProvider);
      setSmsProviderConfigured(settingsRes.smsProviderConfigured);
      setEmailProvider(settingsRes.emailProvider);
      setEmailProviderConfigured(settingsRes.emailProviderConfigured);
      setSerialPorts(serialPortRes.ports);
      setSerialStatus(serialStatRes.status);
      setSerialLogs(serialStatRes.logs);
      setSimulation(simRes.simulation);
      setMode(simRes.mode);

      if (currentUser.role === 'admin') {
        api.getUsers().then((r) => setUsers(r.users)).catch(() => {});
      } else {
        setUsers([]);
      }

      const activeShip =
        shipRes.shipments.find((s) => s.is_active) ||
        shipRes.shipments.find((s) => s.id === selectedShipmentRef.current) ||
        shipRes.shipments[0];

      if (activeShip) {
        setSelectedShipmentId(activeShip.id);
        await refreshStreamView(activeShip.id, simRes.mode, rangeMinutesRef.current);
      } else {
        setTelemetry(null);
        setHistory([]);
        setAlerts([]);
        setNotificationLogs([]);
      }
    },
    [refreshStreamView]
  );

  useEffect(() => {
    if (!user) return;
    void loadCoreData(user);

    const token = getStoredToken();
    if (!token) return;

    const socket = createRealtimeSocket(token);
    socketRef.current = socket;

    socket.on('telemetry:update', (payload: { telemetry: TelemetryPoint; detection: DetectionSummary }) => {
      const point = payload.telemetry;
      if (point.source_mode !== modeRef.current) return;
      if (point.shipment_id !== selectedShipmentRef.current) return;

      setTelemetry(point);
      setDetection(payload.detection);

      if (!plotsPausedRef.current) {
        setHistory((prev) => {
          const next = [...prev, point];
          return next.length > 3600 ? next.slice(-3600) : next;
        });
      }
    });

    socket.on('alert:new', (alert: AlertRecord) => {
      if (alert.source_mode !== modeRef.current) return;
      setAlerts((prev) => [alert, ...prev]);
      if (alert.severity === 'critical') {
        setBannerToast(alert);
      }
    });

    socket.on('notification:logs_updated', (newLogs: NotificationLogRecord[]) => {
      const filtered = newLogs.filter((l) => !l.source_mode || l.source_mode === modeRef.current);
      if (filtered.length > 0) {
        setNotificationLogs((prev) => [...filtered, ...prev].slice(0, 200));
      }
    });

    socket.on('serial:status', (status: SerialStatus) => {
      setSerialStatus(status);
    });

    socket.on('serial:raw', (entry: SerialRawLog) => {
      setSerialLogs((prev) => [...prev.slice(-200), entry]);
    });

    socket.on('shipment:activated', (data: { shipment: Shipment }) => {
      setShipments((prev) =>
        prev.map((s) =>
          s.id === data.shipment.id
            ? data.shipment
            : s.device_id === data.shipment.device_id
              ? { ...s, is_active: false }
              : s
        )
      );
      setSelectedShipmentId(data.shipment.id);
      void refreshStreamView(data.shipment.id, modeRef.current, rangeMinutesRef.current);
    });

    socket.on('mode:changed', (data: { mode: DataMode; simulation: SimulationState }) => {
      setMode(data.mode);
      setSimulation(data.simulation);
      setDetection(null);
      void refreshStreamView(selectedShipmentRef.current, data.mode, rangeMinutesRef.current);
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [user, loadCoreData, refreshStreamView]);

  const activeShipment = useMemo(
    () => shipments.find((s) => s.id === selectedShipmentId) || shipments[0] || null,
    [shipments, selectedShipmentId]
  );

  const activeUnackAlerts = useMemo(() => alerts.filter((a) => !a.acknowledged), [alerts]);

  const handleSelectShipment = async (id: string) => {
    setSelectedShipmentId(id);
    await refreshStreamView(id, mode, rangeMinutes);
  };

  const handleChangeRange = async (mins: number) => {
    setRangeMinutes(mins);
    await refreshStreamView(selectedShipmentId, mode, mins);
  };

  const handleStartSimulation = async (scenario: SimulationScenario = 'normal') => {
    const res = await api.startSimulation(
      activeShipment?.id || 'ship-pt-001',
      activeShipment?.device_id || 'PT-001',
      scenario
    );
    setSimulation(res.simulation);
    setMode(res.mode);
    await refreshStreamView(activeShipment?.id || 'ship-pt-001', res.mode, rangeMinutes);
  };

  const handleStopSimulation = async () => {
    const res = await api.stopSimulation();
    setSimulation(res.simulation);
    setMode(res.mode);
    await refreshStreamView(selectedShipmentId, res.mode, rangeMinutes);
  };

  const handleTriggerScenario = async (scenario: SimulationScenario) => {
    const res = await api.triggerScenario(
      scenario,
      activeShipment?.id || 'ship-pt-001',
      activeShipment?.device_id || 'PT-001'
    );
    setSimulation(res.simulation);
    setMode(res.mode);
  };

  const handleResetSimulation = async () => {
    await api.resetSimulation(selectedShipmentId);
    if (mode === 'simulation') {
      setHistory([]);
      setAlerts([]);
      setTelemetry(null);
      setDetection(null);
      setNotificationLogs([]);
    }
  };

  const handleActivateShipment = async (id: string) => {
    const res = await api.activateShipment(id);
    setShipments((prev) =>
      prev.map((s) =>
        s.id === res.shipment.id
          ? res.shipment
          : s.device_id === res.shipment.device_id
            ? { ...s, is_active: false }
            : s
      )
    );
    setSelectedShipmentId(res.shipment.id);
    await refreshStreamView(res.shipment.id, mode, rangeMinutes);
  };

  if (authChecking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500 dark:bg-slate-950 dark:text-slate-400">
        Loading Pharma Treck Console...
      </div>
    );
  }

  if (!user) {
    return (
      <LoginView
        onSuccess={(u) => {
          setActiveTab(u.role === 'manufacturer' ? 'manufacturer' : 'dashboard');
          setUser(u);
        }}
      />
    );
  }

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        activeAlertsCount={activeUnackAlerts.length}
        userRole={user.role}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          mode={mode}
          serialStatus={serialStatus}
          latestTelemetry={telemetry}
          shipments={shipments}
          selectedShipmentId={selectedShipmentId}
          onSelectShipment={handleSelectShipment}
          activeAlerts={activeUnackAlerts}
          onNavigateAlerts={() => setActiveTab('alerts')}
          user={user}
          onLogout={() => {
            setStoredToken(null);
            setUser(null);
          }}
        />

        {bannerToast && (
          <div className="mx-4 mt-4 flex items-center justify-between gap-3 rounded-lg border border-red-300 bg-red-50 px-4 py-2.5 text-xs text-red-900 shadow-sm dark:border-red-900/70 dark:bg-red-950/60 dark:text-red-200">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
              <span>
                <strong>CRITICAL ALERT ({bannerToast.event_code}):</strong> {bannerToast.title} —{' '}
                {bannerToast.reason}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  setActiveTab('alerts');
                  setBannerToast(null);
                }}
                className="font-semibold underline"
              >
                Inspect
              </button>
              <button onClick={() => setBannerToast(null)} aria-label="Dismiss alert">
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6">
          {activeTab === 'dashboard' && (
            <DashboardView
              shipment={activeShipment}
              telemetry={telemetry}
              history={history}
              detection={detection}
              activeAlerts={activeUnackAlerts}
              mode={mode}
              serialStatus={serialStatus}
              serialLogs={serialLogs}
              simulation={simulation}
              settings={settings}
              userRole={user.role}
              onStartSimulation={handleStartSimulation}
              onStopSimulation={handleStopSimulation}
              onTriggerScenario={handleTriggerScenario}
              onResetSimulation={handleResetSimulation}
              onNavigate={setActiveTab}
            />
          )}

          {activeTab === 'manufacturer' && (user.role === 'admin' || user.role === 'manufacturer') && (
            <ManufacturerPortalView
              user={user}
              medicines={medicines}
              shipments={shipments}
              contacts={contacts}
              alerts={alerts}
              onNavigate={setActiveTab}
              onActivateShipment={handleActivateShipment}
            />
          )}

          {activeTab === 'medicines' && (
            <MedicineManagementView
              medicines={medicines}
              userRole={user.role}
              defaultManufacturerName={user.company_name || user.name}
              onCreateMedicine={async (payload) => {
                const res = await api.createMedicine(payload);
                setMedicines((prev) => [res.medicine, ...prev]);
              }}
              onUpdateMedicine={async (id, payload) => {
                const res = await api.updateMedicine(id, payload);
                setMedicines((prev) => prev.map((m) => (m.id === id ? res.medicine : m)));
                const shipRes = await api.getShipments(false);
                setShipments(shipRes.shipments);
              }}
              onDeleteMedicine={async (id) => {
                await api.deleteMedicine(id);
                setMedicines((prev) => prev.filter((m) => m.id !== id));
              }}
            />
          )}

          {activeTab === 'analytics' && (
            <SensorAnalyticsView
              shipment={activeShipment}
              history={history}
              settings={settings}
              rangeMinutes={rangeMinutes}
              onChangeRangeMinutes={handleChangeRange}
              paused={plotsPaused}
              onTogglePause={() => setPlotsPaused((p) => !p)}
            />
          )}

          {activeTab === 'gps' && (
            <GpsTrackingView
              shipment={activeShipment}
              telemetry={telemetry}
              history={history}
              gatewayOnline={mode === 'simulation' || serialStatus.connected}
              onUpdateGeofence={async (lat, lng, radiusM, destLat, destLng) => {
                if (!activeShipment) return;
                const res = await api.updateShipment(activeShipment.id, {
                  ...activeShipment,
                  geofence_center_lat: lat,
                  geofence_center_lng: lng,
                  geofence_radius_m: radiusM,
                  dest_lat: destLat,
                  dest_lng: destLng,
                });
                setShipments((prev) =>
                  prev.map((s) => (s.id === res.shipment.id ? res.shipment : s))
                );
              }}
            />
          )}

          {activeTab === 'shipments' && (
            <ShipmentManagementView
              shipments={shipments}
              medicines={medicines}
              contacts={contacts}
              userRole={user.role}
              selectedShipmentId={selectedShipmentId}
              onSelectShipment={handleSelectShipment}
              onCreateShipment={async (payload) => {
                const res = await api.createShipment(payload);
                const shipRes = await api.getShipments(false);
                setShipments(shipRes.shipments);
                setSelectedShipmentId(res.shipment.id);
                if (res.shipment.is_active) {
                  await refreshStreamView(res.shipment.id, mode, rangeMinutes);
                }
              }}
              onUpdateShipment={async (id, payload) => {
                await api.updateShipment(id, payload);
                const shipRes = await api.getShipments(false);
                setShipments(shipRes.shipments);
              }}
              onActivateShipment={handleActivateShipment}
              onAcknowledgeReceipt={async (id, note, markDelivered) => {
                const res = await api.acknowledgeShipmentReceipt(id, note, markDelivered);
                setShipments((prev) => prev.map((s) => (s.id === id ? res.shipment : s)));
              }}
              onArchiveShipment={async (id) => {
                await api.archiveShipment(id);
                setShipments((prev) => prev.filter((s) => s.id !== id));
              }}
              onToggleAuthorizedOpening={async (id, enabled, mins) => {
                const res = await api.toggleAuthorizedOpening(id, enabled, mins);
                setShipments((prev) => prev.map((s) => (s.id === id ? res.shipment : s)));
              }}
            />
          )}

          {activeTab === 'security' && (
            <SecurityMonitoringView
              shipment={activeShipment}
              alerts={alerts}
              detection={detection}
              mode={mode}
              simulation={simulation}
              onToggleAuthorizedOpening={async (id, enabled, mins) => {
                const res = await api.toggleAuthorizedOpening(id, enabled, mins);
                setShipments((prev) => prev.map((s) => (s.id === id ? res.shipment : s)));
              }}
              onStartSimulation={handleStartSimulation}
              onStopSimulation={handleStopSimulation}
              onTriggerScenario={handleTriggerScenario}
              onResetSimulation={handleResetSimulation}
            />
          )}

          {activeTab === 'alerts' && (
            <AlertHistoryView
              alerts={alerts}
              mode={mode}
              onAcknowledge={async (id, note) => {
                const res = await api.acknowledgeAlert(id, note);
                setAlerts((prev) =>
                  prev.map((a) =>
                    a.id === id
                      ? {
                          ...a,
                          acknowledged: true,
                          acknowledged_by:
                            (res as unknown as { acknowledged_by?: string }).acknowledged_by ||
                            user.name,
                          acknowledged_at: new Date().toISOString(),
                          acknowledgment_note: note || 'Acknowledged by operator',
                        }
                      : a
                  )
                );
              }}
            />
          )}

          {activeTab === 'notifications' && (
            <NotificationHistoryView logs={notificationLogs} mode={mode} />
          )}

          {activeTab === 'contacts' && (
            <ContactManagementView
              contacts={contacts}
              shipments={shipments}
              notificationLogs={notificationLogs}
              activeShipmentCode={activeShipment?.code || 'PT-001'}
              mode={mode}
              userRole={user.role}
              onCreateContact={async (payload) => {
                const res = await api.createContact(payload);
                setContacts((prev) => [res.contact, ...prev]);
              }}
              onUpdateContact={async (id, payload) => {
                const res = await api.updateContact(id, payload);
                setContacts((prev) => prev.map((c) => (c.id === id ? res.contact : c)));
              }}
              onDeleteContact={async (id) => {
                await api.deleteContact(id);
                setContacts((prev) => prev.filter((c) => c.id !== id));
              }}
              onSendTestNotification={async (id, code, channel) => {
                const res = await api.sendTestNotification(id, code, channel);
                setNotificationLogs((prev) => [res.log, ...prev]);
                return res.log;
              }}
            />
          )}

          {activeTab === 'device' && user.role === 'admin' && (
            <DeviceConnectionView
              ports={serialPorts}
              status={serialStatus}
              logs={serialLogs}
              onRefreshPorts={async () => {
                const res = await api.listSerialPorts();
                setSerialPorts(res.ports);
                setSerialStatus(res.status);
              }}
              onConnect={async (port, baudRate) => {
                const res = await api.connectSerial(port, baudRate);
                setSerialStatus(res.status);
                setMode(res.mode);
              }}
              onDisconnect={async () => {
                const res = await api.disconnectSerial();
                setSerialStatus(res.status);
              }}
              onClearLogs={async () => {
                await api.clearSerialLogs();
                setSerialLogs([]);
              }}
              onToggleAutoReconnect={async (enabled) => {
                const res = await api.updateSettings({ serial_auto_reconnect: enabled });
                setSettings(res.settings);
                setSerialStatus((prev) => ({ ...prev, autoReconnect: enabled }));
              }}
            />
          )}

          {activeTab === 'settings' && user.role === 'admin' && (
            <SettingsView
              settings={settings}
              smsProvider={smsProvider}
              smsProviderConfigured={smsProviderConfigured}
              emailProvider={emailProvider}
              emailProviderConfigured={emailProviderConfigured}
              users={users}
              contacts={contacts}
              onSaveSettings={async (partial) => {
                const res = await api.updateSettings(partial);
                setSettings(res.settings);
              }}
              onCreateUser={async (payload) => {
                const res = await api.createUser(payload);
                setUsers((prev) => [res.user, ...prev]);
              }}
              onToggleUserActive={async (id, active) => {
                await api.updateUser(id, { active });
                setUsers((prev) => prev.map((u) => (u.id === id ? { ...u, active } : u)));
              }}
            />
          )}
        </main>
      </div>
    </div>
  );
}

export default App;
