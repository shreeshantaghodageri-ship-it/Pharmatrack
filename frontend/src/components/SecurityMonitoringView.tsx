import {
  FlaskConical,
  Lock,
  LockOpen,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Square,
  Play,
} from 'lucide-react';
import { Badge, Button, Card, CardContent, CardHeader, EmptyState } from './ui/primitives.tsx';
import { formatIST } from '../lib/utils.ts';
import type {
  AlertRecord,
  DataMode,
  DetectionSummary,
  Shipment,
  SimulationScenario,
  SimulationState,
} from '../types/index.ts';

interface SecurityMonitoringViewProps {
  shipment: Shipment | null;
  alerts: AlertRecord[];
  detection: DetectionSummary | null;
  mode: DataMode;
  simulation: SimulationState;
  onToggleAuthorizedOpening: (id: string, enabled: boolean, durationMinutes?: number) => Promise<void>;
  onStartSimulation: (scenario?: SimulationScenario) => void;
  onStopSimulation: () => void;
  onTriggerScenario: (scenario: SimulationScenario) => void;
  onResetSimulation: () => void;
}

const SCENARIO_BUTTONS: Array<{ id: SimulationScenario; label: string; desc: string }> = [
  { id: 'normal', label: 'Normal Transport', desc: 'Compliant 4.8°C, sealed lid, normal transit' },
  { id: 'temp_excursion', label: 'Temperature Excursion', desc: 'Rises past 8.0°C cold-chain threshold' },
  { id: 'container_open', label: 'Container Opening', desc: 'Hall sensor opens lid without authorization' },
  { id: 'sudden_impact', label: 'Sudden Impact', desc: 'High-G shock spike (> 3.5g) on MPU6500' },
  { id: 'excessive_vibration', label: 'Excessive Vibration', desc: 'Sustained dynamic acceleration RMS' },
  { id: 'gps_loss', label: 'GPS Signal Loss', desc: 'NEO-6M loses lock; preserves last known' },
  { id: 'sensor_disconnect', label: 'Sensor Disconnection', desc: 'ESP32-C3 link drops; readings become null' },
  { id: 'suspected_theft', label: 'Suspected Theft', desc: 'Correlated tamper + geofence + movement' },
];

export function SecurityMonitoringView({
  shipment,
  alerts,
  detection,
  mode,
  simulation,
  onToggleAuthorizedOpening,
  onStartSimulation,
  onStopSimulation,
  onTriggerScenario,
  onResetSimulation,
}: SecurityMonitoringViewProps) {
  const recentExplainable = alerts.slice(0, 12);

  return (
    <div className="space-y-5">
      {/* Authorized Opening & Hybrid Engine Summary */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-teal-700 dark:text-teal-400" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Authorized Loading &amp; Inspection Mode
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Temporarily permit container opening for legitimate loading, customs inspection, or pharmacy handover without false theft alerts.
                </p>
              </div>
            </div>
            <Badge variant={shipment?.authorized_opening ? 'warning' : 'normal'}>
              {shipment?.authorized_opening ? 'AUTHORIZED WINDOW OPEN' : 'SEALED MONITORING'}
            </Badge>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-600 dark:text-slate-300">
              {shipment?.authorized_opening ? (
                <span>
                  Authorized opening is active for <strong>{shipment.code}</strong>
                  {shipment.authorized_opening_until
                    ? ` until ${formatIST(shipment.authorized_opening_until)}`
                    : ' (manual disable)'}
                  .
                </span>
              ) : (
                <span>
                  Any Hall-effect magnet separation will trigger an <strong>Unauthorized Opening</strong> alert after debounce.
                </span>
              )}
            </div>
            {shipment && (
              <div className="flex gap-2">
                {shipment.authorized_opening ? (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => onToggleAuthorizedOpening(shipment.id, false, 0)}
                  >
                    <Lock className="h-3.5 w-3.5" />
                    Re-Seal Container
                  </Button>
                ) : (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => onToggleAuthorizedOpening(shipment.id, true, 15)}
                    >
                      <LockOpen className="h-3.5 w-3.5" />
                      Authorize 15 Min
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => onToggleAuthorizedOpening(shipment.id, true, 0)}
                    >
                      Authorize Indefinitely
                    </Button>
                  </>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Statistical Baseline
            </h3>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-500">Temp Z-Score</span>
              <span className="font-mono font-semibold">
                {detection?.statisticalSummary.tempZScore ?? '—'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Accel Z-Score</span>
              <span className="font-mono font-semibold">
                {detection?.statisticalSummary.accelZScore ?? '—'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Vibration RMS</span>
              <span className="font-mono font-semibold">
                {detection?.statisticalSummary.vibrationRmsG !== null &&
                detection?.statisticalSummary.vibrationRmsG !== undefined
                  ? `${detection.statisticalSummary.vibrationRmsG} g`
                  : '—'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Isolation Forest</span>
              <span className="font-mono font-semibold">
                {detection?.statisticalSummary.isolationForestScore !== null &&
                detection?.statisticalSummary.isolationForestScore !== undefined
                  ? `${detection.statisticalSummary.isolationForestScore} (${detection.statisticalSummary.isolationForestEngine})`
                  : 'Disabled'}
              </span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Demonstration Mode Scenario Console */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-amber-600" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Demonstration &amp; Hackathon Simulation Console
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Test hybrid anomaly detection rules in real time. Simulation telemetry is isolated from hardware records and suppresses real SMS/Email delivery.
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={onResetSimulation}>
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Sim Data
            </Button>
            {mode === 'simulation' && simulation.active ? (
              <Button size="sm" variant="danger" onClick={onStopSimulation}>
                <Square className="h-3.5 w-3.5" />
                Stop Simulation
              </Button>
            ) : (
              <Button size="sm" variant="primary" onClick={() => onStartSimulation('normal')}>
                <Play className="h-3.5 w-3.5" />
                Start Simulation
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {SCENARIO_BUTTONS.map((sc) => {
            const active = mode === 'simulation' && simulation.active && simulation.scenario === sc.id;
            return (
              <button
                key={sc.id}
                onClick={() => onTriggerScenario(sc.id)}
                className={`rounded-md border p-3 text-left transition-colors ${
                  active
                    ? 'border-teal-600 bg-teal-50/70 dark:border-teal-500 dark:bg-teal-950/40'
                    : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800/70'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {sc.label}
                  </span>
                  {active && <Badge variant="teal">Running</Badge>}
                </div>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{sc.desc}</p>
              </button>
            );
          })}
        </CardContent>
      </Card>

      {/* Explainable Anomaly Detection Feed */}
      <Card>
        <CardHeader>
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Explainable Anomaly Detection Feed
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Every anomaly presents concrete sensor evidence, rule/statistical score, and location context.
            </p>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {recentExplainable.length === 0 ? (
            <EmptyState
              icon={<ShieldCheck className="h-6 w-6" />}
              title="No anomalies detected in active mode"
              description="The hybrid anomaly detector evaluates every incoming sensor frame using debounce, hysteresis, and multi-indicator theft correlation."
            />
          ) : (
            recentExplainable.map((a) => (
              <div
                key={a.id}
                className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 dark:border-slate-800 dark:bg-slate-950/60"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={a.severity === 'critical' ? 'critical' : a.severity === 'warning' ? 'warning' : 'info'}>
                      {a.severity.toUpperCase()}
                    </Badge>
                    <span className="font-mono text-xs font-semibold text-slate-700 dark:text-slate-300">
                      {a.anomaly_type}
                    </span>
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      — {a.title}
                    </span>
                  </div>
                  <span className="font-mono text-xs text-slate-500">{formatIST(a.detected_at)}</span>
                </div>

                <p className="mt-2 text-xs text-slate-700 dark:text-slate-300">{a.reason}</p>

                <div className="mt-3 flex flex-wrap items-center gap-4 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>
                    Score: <strong className="font-mono text-slate-800 dark:text-slate-200">{a.anomaly_score ?? '—'}</strong>
                  </span>
                  <span>
                    Confidence:{' '}
                    <strong className="font-mono text-slate-800 dark:text-slate-200">
                      {a.confidence !== null ? `${Math.round(a.confidence * 100)}%` : '—'}
                    </strong>
                  </span>
                  <span>
                    Location:{' '}
                    {a.latitude !== null && a.longitude !== null
                      ? `${a.latitude.toFixed(5)}, ${a.longitude.toFixed(5)} (${a.location_is_live ? 'Live' : 'Last Known'})`
                      : 'Unavailable'}
                  </span>
                </div>

                <div className="mt-2.5 rounded border border-slate-200 bg-white px-3 py-2 font-mono text-[11px] text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
                  Evidence: {JSON.stringify(a.sensor_evidence)}
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}

