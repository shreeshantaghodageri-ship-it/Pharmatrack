import { useEffect, useState } from 'react';
import {
  Thermometer,
  ShieldCheck,
  Lock,
  LockOpen,
  Activity,
  RotateCw,
  Satellite,
  Gauge,
  Cpu,
  Radio,
  Clock,
  AlertTriangle,
  FlaskConical,
  Play,
  Square,
  Usb,
  RotateCcw,
  Terminal,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ReferenceArea,
} from 'recharts';
import { Badge, Button, Card, CardContent, CardHeader, type BadgeVariant } from './ui/primitives.tsx';
import { formatIST, formatTimeIST } from '../lib/utils.ts';
import type {
  AlertRecord,
  DataMode,
  DetectionSummary,
  NavTab,
  SerialRawLog,
  SerialStatus,
  Shipment,
  SimulationScenario,
  SimulationState,
  SystemSettings,
  TelemetryPoint,
  UserRole,
} from '../types/index.ts';

interface DashboardViewProps {
  shipment: Shipment | null;
  telemetry: TelemetryPoint | null;
  history: TelemetryPoint[];
  detection: DetectionSummary | null;
  activeAlerts: AlertRecord[];
  mode: DataMode;
  serialStatus: SerialStatus;
  serialLogs: SerialRawLog[];
  simulation: SimulationState;
  settings: SystemSettings | null;
  userRole: UserRole;
  onStartSimulation: (scenario?: SimulationScenario) => void;
  onStopSimulation: () => void;
  onTriggerScenario: (scenario: SimulationScenario) => void;
  onResetSimulation: () => void;
  onNavigate: (tab: NavTab) => void;
}

function StatusCard({
  title,
  value,
  subtext,
  icon,
  stateLabel,
  stateVariant,
}: {
  title: string;
  value: string;
  subtext: string;
  icon: React.ReactNode;
  stateLabel: string;
  stateVariant: BadgeVariant;
}) {
  return (
    <Card className="h-full">
      <CardContent className="flex h-full flex-col justify-between p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <span className="rounded-md border border-slate-200 bg-slate-50 p-1.5 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
              {icon}
            </span>
            <span>{title}</span>
          </div>
          <Badge variant={stateVariant}>{stateLabel}</Badge>
        </div>

        <div className="mt-3">
          <div className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {value}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{subtext}</div>
        </div>
      </CardContent>
    </Card>
  );
}

const SCENARIOS: Array<{ id: SimulationScenario; label: string }> = [
  { id: 'normal', label: 'Normal Transport' },
  { id: 'temp_excursion', label: 'Temp Excursion' },
  { id: 'container_open', label: 'Container Opening' },
  { id: 'sudden_impact', label: 'Sudden Impact' },
  { id: 'excessive_vibration', label: 'Excessive Vibration' },
  { id: 'gps_loss', label: 'GPS Signal Loss' },
  { id: 'sensor_disconnect', label: 'Sensor Disconnect' },
  { id: 'suspected_theft', label: 'Suspected Theft' },
];

export function DashboardView({
  shipment,
  telemetry,
  history,
  detection,
  activeAlerts,
  mode,
  serialStatus,
  serialLogs,
  simulation,
  settings,
  userRole,
  onStartSimulation,
  onStopSimulation,
  onTriggerScenario,
  onResetSimulation,
  onNavigate,
}: DashboardViewProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 2000);
    return () => clearInterval(id);
  }, []);

  const medStorage = shipment?.medicine?.storage;
  const minTemp = medStorage ? medStorage.min_temp_c : shipment?.min_temp;
  const maxTemp = medStorage ? medStorage.max_temp_c : shipment?.max_temp;
  const hasTempLimits = minTemp !== undefined && maxTemp !== undefined;
  const impactLimitG = medStorage?.max_impact_g ?? settings?.impact_threshold_g ?? 2.4;
  const gyroLimitDps = medStorage?.max_gyro_dps ?? settings?.gyro_threshold_dps ?? 65;

  const s3Online = mode === 'simulation' ? true : serialStatus.connected;
  const packetAgeMs = telemetry ? Math.max(0, nowMs - Date.parse(telemetry.recorded_at)) : Infinity;
  const hardwarePacketFresh =
    mode === 'hardware' && serialStatus.connected && telemetry !== null && packetAgeMs <= 15000;
  const hasPacket = mode === 'simulation' ? telemetry !== null : hardwarePacketFresh;
  const c3Online = Boolean(hasPacket && telemetry?.c3_connected);

  // 1. Current Temperature
  const tempValid = Boolean(hasPacket && c3Online && telemetry?.tempOK && telemetry.temperature !== null);
  const tempValue = tempValid ? `${telemetry!.temperature!.toFixed(2)} °C` : 'Unavailable';
  let tempState: { label: string; variant: BadgeVariant } = {
    label: hasPacket && !c3Online ? 'Disconnected' : 'Unavailable',
    variant: 'unavailable',
  };
  let tempSafetyText = 'No valid DS18B20 temperature telemetry';
  if (tempValid && telemetry && telemetry.temperature !== null) {
    const t = telemetry.temperature;
    if (!hasTempLimits) {
      tempState = { label: 'Unconfigured', variant: 'warning' };
      tempSafetyText = 'Configure product storage limits';
    } else if (t > maxTemp + 1.5 || t < minTemp - 1.5) {
      tempState = { label: 'Critical', variant: 'critical' };
      tempSafetyText = `Outside ${minTemp}–${maxTemp}°C range`;
    } else if (t > maxTemp || t < minTemp) {
      tempState = { label: 'Warning', variant: 'warning' };
      tempSafetyText = `Excursion beyond ${minTemp}–${maxTemp}°C`;
    } else {
      tempState = { label: 'Normal', variant: 'normal' };
      tempSafetyText = `Within ${minTemp}–${maxTemp}°C cold-chain band`;
    }
  }

  // 3. Container Open / Closed
  const hallValid = Boolean(hasPacket && c3Online && telemetry?.container_open !== null);
  const isOpen = Boolean(hallValid && telemetry?.container_open);
  const containerValue = !hallValid
    ? 'Unavailable'
    : isOpen
      ? 'OPEN'
      : 'CLOSED';
  const containerState: { label: string; variant: BadgeVariant } = !hallValid
    ? { label: hasPacket && !c3Online ? 'Disconnected' : 'Unavailable', variant: 'unavailable' }
    : isOpen
      ? shipment?.authorized_opening
        ? { label: 'Authorized Open', variant: 'warning' }
        : { label: 'Critical', variant: 'critical' }
      : { label: 'Normal', variant: 'normal' };

  // 4. Acceleration Magnitude
  const mpuValid = Boolean(hasPacket && c3Online && telemetry?.mpuOK && telemetry.accel_magnitude !== null);
  const accelValue = mpuValid ? `${telemetry!.accel_magnitude!.toFixed(3)} g` : 'Unavailable';
  const accelMag = telemetry?.accel_magnitude ?? 0;
  const accelState: { label: string; variant: BadgeVariant } = !mpuValid
    ? { label: hasPacket && !c3Online ? 'Disconnected' : 'Unavailable', variant: 'unavailable' }
    : accelMag >= impactLimitG
      ? { label: 'Critical', variant: 'critical' }
      : accelMag >= impactLimitG * 0.7
        ? { label: 'Warning', variant: 'warning' }
        : { label: 'Normal', variant: 'normal' };

  // 5. Gyroscope Movement
  const gyroValid = Boolean(hasPacket && c3Online && telemetry?.mpuOK && telemetry.gyro_magnitude !== null);
  const gyroMag = telemetry?.gyro_magnitude ?? 0;
  const gyroValue = gyroValid ? `${gyroMag.toFixed(1)} °/s` : 'Unavailable';
  const gyroState: { label: string; variant: BadgeVariant } = !gyroValid
    ? { label: hasPacket && !c3Online ? 'Disconnected' : 'Unavailable', variant: 'unavailable' }
    : gyroMag >= gyroLimitDps
      ? { label: 'Critical', variant: 'critical' }
      : gyroMag >= gyroLimitDps * 0.45
        ? { label: 'Warning', variant: 'warning' }
        : { label: 'Normal', variant: 'normal' };

  // 6. GPS Connectivity
  const gpsKnown = hasPacket;
  const gpsValid = Boolean(telemetry?.gps_valid);
  const gpsState: { label: string; variant: BadgeVariant } = !gpsKnown
    ? { label: 'Unavailable', variant: 'unavailable' }
    : gpsValid
      ? { label: 'Normal', variant: 'normal' }
      : { label: 'Warning', variant: 'warning' };

  // 7. Satellites
  const satCount = telemetry?.satellites;
  const satValue = hasPacket && satCount !== null && satCount !== undefined ? String(satCount) : 'Unavailable';
  const satState: { label: string; variant: BadgeVariant } =
    !hasPacket || satCount === null || satCount === undefined
      ? { label: 'Unavailable', variant: 'unavailable' }
      : satCount >= 4 && gpsValid
        ? { label: 'Normal', variant: 'normal' }
        : { label: 'Warning', variant: 'warning' };

  // 8. Shipment Speed
  const speedValid = Boolean(gpsValid && telemetry?.speed !== null && telemetry?.speed !== undefined);
  const speedValue = speedValid ? `${telemetry!.speed!.toFixed(1)} km/h` : 'Unavailable';
  const speedState: { label: string; variant: BadgeVariant } = !speedValid
    ? { label: 'Unavailable', variant: 'unavailable' }
    : shipment?.status === 'stationary' && (telemetry?.speed ?? 0) > 3.5
      ? { label: 'Warning', variant: 'warning' }
      : { label: 'Normal', variant: 'normal' };

  // 12. Active Security Alerts
  const criticalCount = activeAlerts.filter((a) => a.severity === 'critical').length;
  const alertState: { label: string; variant: BadgeVariant } =
    criticalCount > 0
      ? { label: 'Critical', variant: 'critical' }
      : activeAlerts.length > 0
        ? { label: 'Warning', variant: 'warning' }
        : { label: 'Normal', variant: 'normal' };

  const miniChartData = history.slice(-45).map((p) => ({
    time: formatTimeIST(p.recorded_at),
    temp: p.c3_connected && p.tempOK ? p.temperature : null,
    accel: p.c3_connected && p.mpuOK ? p.accel_magnitude : null,
  }));

  return (
    <div className="space-y-5">
      {/* Control Banner: Active Shipment & Medicine Metadata */}
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {shipment
                  ? `${shipment.code} · ${shipment.medicine?.name || shipment.product_name}`
                  : 'No Active Shipment'}
              </h2>
              {shipment?.medicine?.is_example && (
                <Badge variant="warning">Example Shipment</Badge>
              )}
              {shipment && (
                <Badge variant="info">
                  Batch {shipment.batch_number} · {shipment.status.replace(/_/g, ' ').toUpperCase()}
                </Badge>
              )}
              {shipment?.authorized_opening && (
                <Badge variant="warning">Authorized Opening Active</Badge>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {shipment
                ? `${shipment.source} → ${shipment.destination}${
                    hasTempLimits ? ` · Safe range ${minTemp}°C to ${maxTemp}°C` : ''
                  }${shipment.medicine?.category ? ` · ${shipment.medicine.category}` : ''}`
                : 'Create or activate a shipment in Shipment Management to monitor live telemetry.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(userRole === 'admin' || userRole === 'manufacturer') &&
              (mode === 'simulation' && simulation.active ? (
                <Button variant="danger" size="sm" onClick={onStopSimulation}>
                  <Square className="h-3.5 w-3.5" />
                  Stop Simulation Mode
                </Button>
              ) : (
                <Button variant="primary" size="sm" onClick={() => onStartSimulation('normal')}>
                  <Play className="h-3.5 w-3.5" />
                  Launch Demo Simulation
                </Button>
              ))}
            {userRole === 'admin' && (
              <Button variant="outline" size="sm" onClick={() => onNavigate('device')}>
                <Usb className="h-3.5 w-3.5" />
                ESP32-S3 Serial ({serialStatus.connected ? 'Connected' : 'Setup'})
              </Button>
            )}
          </div>
        </CardContent>

        {mode === 'simulation' && (
          <div className="border-t border-amber-200 bg-amber-50/70 px-4 py-3 dark:border-amber-900/50 dark:bg-amber-950/20">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-medium text-amber-900 dark:text-amber-300">
                <FlaskConical className="h-4 w-4 shrink-0" />
                <span>
                  Demonstration Mode Active — Simulated data is isolated from hardware logs and external SMS/Email delivery is disabled.
                </span>
              </div>
              <Button variant="ghost" size="sm" onClick={onResetSimulation}>
                <RotateCcw className="h-3.5 w-3.5" />
                Clear Demo History
              </Button>
            </div>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {SCENARIOS.map((sc) => (
                <Button
                  key={sc.id}
                  size="sm"
                  variant={simulation.scenario === sc.id && simulation.active ? 'secondary' : 'outline'}
                  onClick={() => onTriggerScenario(sc.id)}
                >
                  {sc.label}
                </Button>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* 12 Real-time Telemetry Status Cards */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        <StatusCard
          title="Current Temperature"
          value={tempValue}
          subtext={
            tempValid
              ? `DS18B20 · Target ${hasTempLimits ? `${minTemp}–${maxTemp} °C` : 'Unconfigured'}`
              : 'Awaiting valid sensor frame'
          }
          icon={<Thermometer className="h-4 w-4" />}
          stateLabel={tempState.label}
          stateVariant={tempState.variant}
        />
        <StatusCard
          title="Temperature Safety"
          value={tempValid ? (tempState.label === 'Normal' ? 'Compliant' : 'Excursion') : 'Unavailable'}
          subtext={tempSafetyText}
          icon={<ShieldCheck className="h-4 w-4" />}
          stateLabel={tempState.label}
          stateVariant={tempState.variant}
        />
        <StatusCard
          title="Container Lock State"
          value={containerValue}
          subtext={
            hallValid
              ? `Hall value ${telemetry?.hall} · ${shipment?.authorized_opening ? 'Authorized window' : 'Sealed mode'}`
              : 'Hall effect sensor unavailable'
          }
          icon={isOpen ? <LockOpen className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
          stateLabel={containerState.label}
          stateVariant={containerState.variant}
        />
        <StatusCard
          title="Acceleration Magnitude"
          value={accelValue}
          subtext={
            mpuValid
              ? `X:${telemetry?.ax?.toFixed(2)} Y:${telemetry?.ay?.toFixed(2)} Z:${telemetry?.az?.toFixed(2)} g`
              : 'MPU6500 accelerometer unavailable'
          }
          icon={<Activity className="h-4 w-4" />}
          stateLabel={accelState.label}
          stateVariant={accelState.variant}
        />
        <StatusCard
          title="Gyroscope Movement"
          value={gyroValue}
          subtext={
            gyroValid
              ? `X:${telemetry?.gx?.toFixed(1)} Y:${telemetry?.gy?.toFixed(1)} Z:${telemetry?.gz?.toFixed(1)} °/s`
              : 'MPU6500 gyroscope unavailable'
          }
          icon={<RotateCw className="h-4 w-4" />}
          stateLabel={gyroState.label}
          stateVariant={gyroState.variant}
        />
        <StatusCard
          title="GPS Connectivity"
          value={!gpsKnown ? 'Unavailable' : gpsValid ? 'Valid Fix' : 'No Fix'}
          subtext={
            gpsValid && telemetry && telemetry.latitude !== null && telemetry.longitude !== null
              ? `${telemetry.latitude.toFixed(4)}, ${telemetry.longitude.toFixed(4)}`
              : telemetry?.last_known_latitude
                ? `Last known: ${telemetry.last_known_latitude.toFixed(4)}, ${telemetry.last_known_longitude?.toFixed(4)}`
                : 'NEO-6M awaiting satellite lock'
          }
          icon={<Satellite className="h-4 w-4" />}
          stateLabel={gpsState.label}
          stateVariant={gpsState.variant}
        />
        <StatusCard
          title="GPS Satellites"
          value={satValue}
          subtext={
            gpsValid && telemetry?.altitude !== null
              ? `Altitude ${telemetry?.altitude?.toFixed(1)} m`
              : 'Minimum 4 satellites required for fix'
          }
          icon={<Satellite className="h-4 w-4" />}
          stateLabel={satState.label}
          stateVariant={satState.variant}
        />
        <StatusCard
          title="Shipment Speed"
          value={speedValue}
          subtext={speedValid ? 'Derived from NEO-6M UART feed' : 'Speed requires active GPS fix'}
          icon={<Gauge className="h-4 w-4" />}
          stateLabel={speedState.label}
          stateVariant={speedState.variant}
        />
        <StatusCard
          title="ESP32-C3 Transmitter"
          value={!hasPacket ? 'Disconnected' : c3Online ? 'Connected' : 'Disconnected'}
          subtext={c3Online ? 'ESP-NOW Channel 1 link active' : 'No recent ESP-NOW sensor packet'}
          icon={<Radio className="h-4 w-4" />}
          stateLabel={!hasPacket ? 'Disconnected' : c3Online ? 'Normal' : 'Critical'}
          stateVariant={!hasPacket ? 'unavailable' : c3Online ? 'normal' : 'critical'}
        />
        <StatusCard
          title="ESP32-S3 Gateway"
          value={
            mode === 'simulation'
              ? 'Simulated'
              : serialStatus.connected
                ? 'Connected'
                : 'Disconnected'
          }
          subtext={
            mode === 'simulation'
              ? 'Virtual gateway stream active'
              : serialStatus.connected
                ? `${serialStatus.port} @ ${serialStatus.baudRate} baud`
                : 'Select COM port in Device Connection'
          }
          icon={<Cpu className="h-4 w-4" />}
          stateLabel={s3Online ? 'Normal' : 'Disconnected'}
          stateVariant={s3Online ? 'normal' : 'unavailable'}
        />
        <StatusCard
          title="Last Received Packet"
          value={telemetry ? formatTimeIST(telemetry.recorded_at) : 'Unavailable'}
          subtext={telemetry ? formatIST(telemetry.recorded_at) : 'No measurements recorded yet'}
          icon={<Clock className="h-4 w-4" />}
          stateLabel={hasPacket ? 'Normal' : telemetry ? 'Disconnected' : 'Unavailable'}
          stateVariant={hasPacket ? 'normal' : 'unavailable'}
        />
        <StatusCard
          title="Active Security Alerts"
          value={String(activeAlerts.length)}
          subtext={
            activeAlerts.length > 0
              ? `${criticalCount} critical · Click Security or Alerts to review`
              : 'All security & integrity checks clear'
          }
          icon={<AlertTriangle className="h-4 w-4" />}
          stateLabel={alertState.label}
          stateVariant={alertState.variant}
        />
      </div>

      {/* Live Preview Plots & Statistical Summary */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Live Cold-Chain Temperature Preview
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Recent samples in IST ·{' '}
                {hasTempLimits
                  ? `Shaded region indicates safe ${minTemp}–${maxTemp}°C range`
                  : 'No safe range configured'}
              </p>
            </div>
            <Button size="sm" onClick={() => onNavigate('analytics')}>
              Open Full Analytics
            </Button>
          </CardHeader>
          <CardContent>
            {miniChartData.length === 0 ? (
              <div className="flex h-56 items-center justify-center text-xs text-slate-500">
                No telemetry points yet. Connect ESP32-S3 hardware or launch Demo Simulation.
              </div>
            ) : (
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={miniChartData}>
                    <XAxis dataKey="time" tick={{ fontSize: 11 }} minTickGap={24} />
                    <YAxis domain={['auto', 'auto']} tick={{ fontSize: 11 }} unit="°C" width={46} />
                    <Tooltip
                      contentStyle={{
                        fontSize: '12px',
                        borderRadius: '6px',
                      }}
                    />
                    {hasTempLimits && (
                      <ReferenceArea
                        y1={minTemp}
                        y2={maxTemp}
                        fill="#0d9488"
                        fillOpacity={0.1}
                      />
                    )}
                    <Area
                      type="monotone"
                      dataKey="temp"
                      name="Temperature (°C)"
                      stroke="#0d9488"
                      strokeWidth={2}
                      fill="#0d9488"
                      fillOpacity={0.15}
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Hybrid Anomaly Diagnostics
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Live rolling statistical baseline
              </p>
            </div>
            <Button size="sm" onClick={() => onNavigate('security')}>
              Security View
            </Button>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2 dark:border-slate-800">
              <span className="text-slate-500 dark:text-slate-400">Temperature Z-Score</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                {detection?.statisticalSummary.tempZScore ?? '—'}
              </span>
            </div>
            <div className="flex items-center justify-between border-b border-slate-100 pb-2 dark:border-slate-800">
              <span className="text-slate-500 dark:text-slate-400">Acceleration Z-Score</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                {detection?.statisticalSummary.accelZScore ?? '—'}
              </span>
            </div>
            <div className="flex items-center justify-between border-b border-slate-100 pb-2 dark:border-slate-800">
              <span className="text-slate-500 dark:text-slate-400">Vibration RMS (g)</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                {detection?.statisticalSummary.vibrationRmsG ?? '—'}
              </span>
            </div>
            <div className="flex items-center justify-between border-b border-slate-100 pb-2 dark:border-slate-800">
              <span className="text-slate-500 dark:text-slate-400">Gyroscope Z-Score</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                {detection?.statisticalSummary.gyroZScore ?? '—'}
              </span>
            </div>
            <div>
              <div className="mb-1.5 text-slate-500 dark:text-slate-400">Active Anomaly Flags</div>
              {detection && detection.activeAnomalies.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {detection.activeAnomalies.map((a) => (
                    <Badge key={a} variant="critical">
                      {a.replace(/_/g, ' ')}
                    </Badge>
                  ))}
                </div>
              ) : (
                <Badge variant="normal">No active anomalies</Badge>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Raw Received Packet vs Processed Telemetry Debug Inspector */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-teal-700 dark:text-teal-400" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Raw Serial Packet &amp; Processed Reading Verification
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Exact ESP32-S3 serial frame alongside parsed values for 1:1 hardware debugging
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant={hasPacket ? 'teal' : 'unavailable'}>
              {mode === 'simulation'
                ? 'Simulation Frame'
                : serialStatus.connected
                  ? `Format: ${serialStatus.detectedFormat.toUpperCase()}`
                  : 'Serial Disconnected'}
            </Badge>
            <Button size="sm" variant="outline" onClick={() => onNavigate('device')}>
              Full Serial Console
            </Button>
          </div>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div>
            <div className="mb-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
              Raw Received Payload
            </div>
            <pre className="max-h-40 overflow-auto rounded-md border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] text-slate-200 whitespace-pre-wrap break-all">
              {telemetry?.raw_payload ||
                (serialLogs.length > 0
                  ? serialLogs.slice(-5).map((l) => l.line).join('\n')
                  : 'No serial packet received yet. Connect ESP32-S3 on the Device Connection page.')}
            </pre>
          </div>
          <div>
            <div className="mb-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
              Processed Telemetry Values ({hasPacket ? 'Live' : 'Unavailable / Stale'})
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-md border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] dark:border-slate-800 dark:bg-slate-950">
              <div>Temp: {tempValid ? `${telemetry?.temperature} °C` : 'Unavailable'}</div>
              <div>Hall: {hallValid ? `${telemetry?.hall} (${isOpen ? 'OPEN' : 'CLOSED'})` : 'Unavailable'}</div>
              <div>
                Accel: {mpuValid ? `${telemetry?.ax}, ${telemetry?.ay}, ${telemetry?.az} g` : 'Unavailable'}
              </div>
              <div>
                Gyro: {mpuValid ? `${telemetry?.gx}, ${telemetry?.gy}, ${telemetry?.gz} °/s` : 'Unavailable'}
              </div>
              <div>
                GPS:{' '}
                {hasPacket && telemetry?.gps_valid
                  ? `${telemetry.latitude}, ${telemetry.longitude}`
                  : 'Unavailable'}
              </div>
              <div>
                Sats / Speed:{' '}
                {hasPacket
                  ? `${telemetry?.satellites ?? '—'} / ${telemetry?.speed ?? '—'} km/h`
                  : 'Unavailable'}
              </div>
              <div>C3 Link: {hasPacket ? (telemetry?.c3_connected ? 'Connected' : 'Disconnected') : 'Unavailable'}</div>
              <div>Counter: {hasPacket && telemetry?.counter !== null ? `#${telemetry?.counter}` : '—'}</div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

