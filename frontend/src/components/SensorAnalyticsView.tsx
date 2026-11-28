import { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  ComposedChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceArea,
  ReferenceLine,
  Brush,
} from 'recharts';
import { Download, Maximize2, Pause, Play, Minimize2, LineChart as LineIcon } from 'lucide-react';
import { Badge, Button, Card, CardContent, CardHeader, EmptyState } from './ui/primitives.tsx';
import { downloadCsv, formatIST, formatTimeIST } from '../lib/utils.ts';
import type { Shipment, SystemSettings, TelemetryPoint } from '../types/index.ts';

interface SensorAnalyticsViewProps {
  shipment: Shipment | null;
  history: TelemetryPoint[];
  settings: SystemSettings | null;
  rangeMinutes: number;
  onChangeRangeMinutes: (m: number) => void;
  paused: boolean;
  onTogglePause: () => void;
}

type FullscreenChart = null | 'temperature' | 'gyroscope' | 'accelerometer';

export function SensorAnalyticsView({
  shipment,
  history,
  settings,
  rangeMinutes,
  onChangeRangeMinutes,
  paused,
  onTogglePause,
}: SensorAnalyticsViewProps) {
  const [fullscreen, setFullscreen] = useState<FullscreenChart>(null);
  const [gyroAxes, setGyroAxes] = useState({ gx: true, gy: true, gz: true });
  const [accelAxes, setAccelAxes] = useState({ ax: true, ay: true, az: true, mag: true });

  const medStorage = shipment?.medicine?.storage;
  const minTemp = medStorage?.min_temp_c ?? shipment?.min_temp ?? 0;
  const maxTemp = medStorage?.max_temp_c ?? shipment?.max_temp ?? 100;
  const gyroThresh = medStorage?.max_gyro_dps ?? settings?.gyro_threshold_dps ?? 65;
  const impactThresh = medStorage?.max_impact_g ?? settings?.impact_threshold_g ?? 2.4;

  const chartData = useMemo(() => {
    const cutoff = Date.now() - rangeMinutes * 60_000;
    return history
      .filter((p) => Date.parse(p.recorded_at) >= cutoff)
      .map((p) => {
        const tempValid = p.c3_connected && p.tempOK && p.temperature !== null;
        const mpuValid = p.c3_connected && p.mpuOK;
        const tempVal = tempValid ? p.temperature : null;
        const isExcursion = tempVal !== null && (tempVal < minTemp || tempVal > maxTemp);
        const isShock = mpuValid && p.accel_magnitude !== null && p.accel_magnitude >= impactThresh;
        const isRotAnomaly = mpuValid && p.gyro_magnitude !== null && p.gyro_magnitude >= gyroThresh;

        return {
          ts: p.recorded_at,
          timeLabel: formatTimeIST(p.recorded_at),
          istFull: formatIST(p.recorded_at),
          temperature: tempVal,
          excursionTemp: isExcursion ? tempVal : null,
          gx: mpuValid ? p.gx : null,
          gy: mpuValid ? p.gy : null,
          gz: mpuValid ? p.gz : null,
          gyro_magnitude: mpuValid ? p.gyro_magnitude : null,
          rotAlert: isRotAnomaly ? p.gyro_magnitude : null,
          ax: mpuValid ? p.ax : null,
          ay: mpuValid ? p.ay : null,
          az: mpuValid ? p.az : null,
          accel_magnitude: mpuValid ? p.accel_magnitude : null,
          shockMag: isShock ? p.accel_magnitude : null,
        };
      });
  }, [history, rangeMinutes, minTemp, maxTemp, impactThresh, gyroThresh]);

  const tempStats = useMemo(() => {
    const validTemps = chartData.filter((d) => d.temperature !== null);
    if (validTemps.length === 0) {
      return { min: null, max: null, avg: null, excursionSec: 0, excursionCount: 0 };
    }
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    let excursionSec = 0;
    let excursionCount = 0;

    for (let i = 0; i < validTemps.length; i++) {
      const cur = validTemps[i];
      const val = cur.temperature as number;
      if (val < min) min = val;
      if (val > max) max = val;
      sum += val;

      if (val < minTemp || val > maxTemp) {
        excursionCount += 1;
        if (i > 0) {
          const dtSec = Math.min(
            15,
            Math.max(1, (Date.parse(cur.ts) - Date.parse(validTemps[i - 1].ts)) / 1000)
          );
          excursionSec += dtSec;
        } else {
          excursionSec += 1;
        }
      }
    }

    return {
      min: Number(min.toFixed(2)),
      max: Number(max.toFixed(2)),
      avg: Number((sum / validTemps.length).toFixed(2)),
      excursionSec: Math.round(excursionSec),
      excursionCount,
    };
  }, [chartData, minTemp, maxTemp]);

  const handleExportCsv = () => {
    downloadCsv(
      `pharma-treck-analytics-${shipment?.code || 'shipment'}-${rangeMinutes}m.csv`,
      [
        'Timestamp (IST)',
        'Timestamp (UTC)',
        'Temperature (C)',
        'AX (g)',
        'AY (g)',
        'AZ (g)',
        'Accel Magnitude (g)',
        'GX (dps)',
        'GY (dps)',
        'GZ (dps)',
      ],
      chartData.map((d) => [
        d.istFull,
        d.ts,
        d.temperature,
        d.ax,
        d.ay,
        d.az,
        d.accel_magnitude,
        d.gx,
        d.gy,
        d.gz,
      ])
    );
  };

  const renderTemperatureChart = (heightClass: string) => (
    <div className={heightClass}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.25} />
          <XAxis dataKey="timeLabel" tick={{ fontSize: 11 }} minTickGap={25} />
          <YAxis domain={['auto', 'auto']} tick={{ fontSize: 11 }} unit="°C" width={48} />
          <Tooltip
            labelFormatter={(_, payload) => payload?.[0]?.payload?.istFull || ''}
            contentStyle={{ fontSize: '12px', borderRadius: '6px' }}
          />
          <ReferenceArea y1={minTemp} y2={maxTemp} fill="#0d9488" fillOpacity={0.12} />
          <ReferenceLine y={maxTemp} stroke="#d97706" strokeDasharray="4 4" label={{ value: `Max ${maxTemp}°C`, fontSize: 10, fill: '#d97706' }} />
          <ReferenceLine y={minTemp} stroke="#0284c7" strokeDasharray="4 4" label={{ value: `Min ${minTemp}°C`, fontSize: 10, fill: '#0284c7' }} />
          <Area
            type="monotone"
            dataKey="temperature"
            name="Temperature (°C)"
            stroke="#0d9488"
            strokeWidth={2}
            fill="#0d9488"
            fillOpacity={0.1}
            connectNulls={false}
            isAnimationActive={false}
          />
          <Line
            type="monotone"
            dataKey="excursionTemp"
            name="Excursion (°C)"
            stroke="#dc2626"
            strokeWidth={0}
            dot={{ r: 3.5, fill: '#dc2626', strokeWidth: 0 }}
            connectNulls={false}
            isAnimationActive={false}
          />
          <Brush dataKey="timeLabel" height={20} stroke="#0d9488" />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );

  const renderGyroChart = (heightClass: string) => (
    <div className={heightClass}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.25} />
          <XAxis dataKey="timeLabel" tick={{ fontSize: 11 }} minTickGap={25} />
          <YAxis tick={{ fontSize: 11 }} unit="°/s" width={54} />
          <Tooltip
            labelFormatter={(_, payload) => payload?.[0]?.payload?.istFull || ''}
            contentStyle={{ fontSize: '12px', borderRadius: '6px' }}
          />
          <ReferenceLine y={gyroThresh} stroke="#dc2626" strokeDasharray="4 4" />
          <ReferenceLine y={-gyroThresh} stroke="#dc2626" strokeDasharray="4 4" />
          {gyroAxes.gx && (
            <Line type="monotone" dataKey="gx" name="Gyro X (°/s)" stroke="#0d9488" dot={false} strokeWidth={1.7} connectNulls={false} isAnimationActive={false} />
          )}
          {gyroAxes.gy && (
            <Line type="monotone" dataKey="gy" name="Gyro Y (°/s)" stroke="#0284c7" dot={false} strokeWidth={1.7} connectNulls={false} isAnimationActive={false} />
          )}
          {gyroAxes.gz && (
            <Line type="monotone" dataKey="gz" name="Gyro Z (°/s)" stroke="#6366f1" dot={false} strokeWidth={1.7} connectNulls={false} isAnimationActive={false} />
          )}
          <Line
            type="monotone"
            dataKey="rotAlert"
            name="Abnormal Rotation Peak"
            stroke="#dc2626"
            strokeWidth={0}
            dot={{ r: 3.5, fill: '#dc2626' }}
            connectNulls={false}
            isAnimationActive={false}
          />
          <Brush dataKey="timeLabel" height={20} stroke="#0284c7" />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );

  const renderAccelChart = (heightClass: string) => (
    <div className={heightClass}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.25} />
          <XAxis dataKey="timeLabel" tick={{ fontSize: 11 }} minTickGap={25} />
          <YAxis tick={{ fontSize: 11 }} unit="g" width={46} />
          <Tooltip
            labelFormatter={(_, payload) => payload?.[0]?.payload?.istFull || ''}
            contentStyle={{ fontSize: '12px', borderRadius: '6px' }}
          />
          <ReferenceLine y={impactThresh} stroke="#dc2626" strokeDasharray="4 4" label={{ value: `Impact ${impactThresh}g`, fontSize: 10, fill: '#dc2626' }} />
          {accelAxes.ax && (
            <Line type="monotone" dataKey="ax" name="Accel X (g)" stroke="#64748b" dot={false} strokeWidth={1.4} connectNulls={false} isAnimationActive={false} />
          )}
          {accelAxes.ay && (
            <Line type="monotone" dataKey="ay" name="Accel Y (g)" stroke="#0284c7" dot={false} strokeWidth={1.4} connectNulls={false} isAnimationActive={false} />
          )}
          {accelAxes.az && (
            <Line type="monotone" dataKey="az" name="Accel Z (g)" stroke="#0d9488" dot={false} strokeWidth={1.4} connectNulls={false} isAnimationActive={false} />
          )}
          {accelAxes.mag && (
            <Line type="monotone" dataKey="accel_magnitude" name="Resultant |a| (g)" stroke="#0f172a" dot={false} strokeWidth={2.2} connectNulls={false} isAnimationActive={false} />
          )}
          <Line
            type="monotone"
            dataKey="shockMag"
            name="Impact / Shock"
            stroke="#dc2626"
            strokeWidth={0}
            dot={{ r: 4, fill: '#dc2626' }}
            connectNulls={false}
            isAnimationActive={false}
          />
          <Brush dataKey="timeLabel" height={20} stroke="#0f172a" />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Rolling Window:
            </span>
            {[5, 15, 30, 60].map((m) => (
              <Button
                key={m}
                size="sm"
                variant={rangeMinutes === m ? 'primary' : 'outline'}
                onClick={() => onChangeRangeMinutes(m)}
              >
                {m}m
              </Button>
            ))}
            <Badge variant={paused ? 'warning' : 'teal'}>
              {paused ? 'Live Plotting Paused' : 'Live Streaming (IST)'}
            </Badge>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={onTogglePause}>
              {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              {paused ? 'Resume Live' : 'Pause Plot'}
            </Button>
            <Button size="sm" variant="outline" onClick={handleExportCsv} disabled={chartData.length === 0}>
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </Button>
          </div>
        </CardContent>
      </Card>

      {chartData.length === 0 ? (
        <EmptyState
          icon={<LineIcon className="h-6 w-6" />}
          title="No telemetry recorded in this time window"
          description="Connect your ESP32-S3 gateway or start Demo Simulation on the Dashboard to observe live Temperature, Gyroscope, and Accelerometer graphs."
        />
      ) : (
        <>
          {/* 1. Temperature Graph */}
          <Card>
            <CardHeader>
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Temperature Compliance Graph (°C)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Safe band: {minTemp}°C–{maxTemp}°C · Gaps indicate missing/disconnected sensor readings
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="neutral">Min: {tempStats.min !== null ? `${tempStats.min}°C` : '—'}</Badge>
                <Badge variant="neutral">Max: {tempStats.max !== null ? `${tempStats.max}°C` : '—'}</Badge>
                <Badge variant="neutral">Avg: {tempStats.avg !== null ? `${tempStats.avg}°C` : '—'}</Badge>
                <Badge variant={tempStats.excursionSec > 0 ? 'critical' : 'normal'}>
                  Out-of-range: {tempStats.excursionSec}s
                </Badge>
                <Button size="sm" variant="ghost" onClick={() => setFullscreen('temperature')}>
                  <Maximize2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </CardHeader>
            <CardContent>{renderTemperatureChart('h-72 w-full')}</CardContent>
          </Card>

          {/* 2. Gyroscope Graph */}
          <Card>
            <CardHeader>
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Gyroscope Rotational Velocity (°/s)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Simultaneous X, Y, Z angular rate · Abnormal rotation threshold ±{gyroThresh}°/s
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(['gx', 'gy', 'gz'] as const).map((axis) => (
                  <Button
                    key={axis}
                    size="sm"
                    variant={gyroAxes[axis] ? 'secondary' : 'outline'}
                    onClick={() => setGyroAxes((prev) => ({ ...prev, [axis]: !prev[axis] }))}
                  >
                    {axis.toUpperCase()}
                  </Button>
                ))}
                <Button size="sm" variant="ghost" onClick={() => setFullscreen('gyroscope')}>
                  <Maximize2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </CardHeader>
            <CardContent>{renderGyroChart('h-72 w-full')}</CardContent>
          </Card>

          {/* 3. Accelerometer Graph */}
          <Card>
            <CardHeader>
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Accelerometer &amp; Shock Detection (g)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  X, Y, Z axes &amp; Resultant Magnitude |a| · Impact threshold {impactThresh} g
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { key: 'ax', label: 'AX' },
                    { key: 'ay', label: 'AY' },
                    { key: 'az', label: 'AZ' },
                    { key: 'mag', label: '|a| Mag' },
                  ] as const
                ).map((item) => (
                  <Button
                    key={item.key}
                    size="sm"
                    variant={accelAxes[item.key] ? 'secondary' : 'outline'}
                    onClick={() =>
                      setAccelAxes((prev) => ({ ...prev, [item.key]: !prev[item.key] }))
                    }
                  >
                    {item.label}
                  </Button>
                ))}
                <Button size="sm" variant="ghost" onClick={() => setFullscreen('accelerometer')}>
                  <Maximize2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </CardHeader>
            <CardContent>{renderAccelChart('h-72 w-full')}</CardContent>
          </Card>
        </>
      )}

      {/* Fullscreen Chart Modal */}
      {fullscreen && (
        <div className="fixed inset-0 z-50 flex flex-col bg-white p-6 dark:bg-slate-950">
          <div className="mb-4 flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {fullscreen === 'temperature'
                ? 'Temperature Compliance Graph (°C)'
                : fullscreen === 'gyroscope'
                  ? 'Gyroscope Rotational Velocity (°/s)'
                  : 'Accelerometer & Shock Detection (g)'}
            </h3>
            <Button size="sm" variant="outline" onClick={() => setFullscreen(null)}>
              <Minimize2 className="h-4 w-4" />
              Exit Fullscreen
            </Button>
          </div>
          <div className="flex-1">
            {fullscreen === 'temperature' && renderTemperatureChart('h-[calc(100vh-120px)] w-full')}
            {fullscreen === 'gyroscope' && renderGyroChart('h-[calc(100vh-120px)] w-full')}
            {fullscreen === 'accelerometer' && renderAccelChart('h-[calc(100vh-120px)] w-full')}
          </div>
        </div>
      )}
    </div>
  );
}

