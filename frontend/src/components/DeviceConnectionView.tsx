import { useState } from 'react';
import { RefreshCw, Terminal, Trash2, Usb, AlertCircle, CheckCircle2 } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Input,
  Label,
  Select,
} from './ui/primitives.tsx';
import { formatTimeIST } from '../lib/utils.ts';
import type { SerialPortInfo, SerialRawLog, SerialStatus } from '../types/index.ts';

interface DeviceConnectionViewProps {
  ports: SerialPortInfo[];
  status: SerialStatus;
  logs: SerialRawLog[];
  onRefreshPorts: () => Promise<void>;
  onConnect: (port: string, baudRate: number) => Promise<void>;
  onDisconnect: () => Promise<void>;
  onClearLogs: () => Promise<void>;
  onToggleAutoReconnect: (enabled: boolean) => Promise<void>;
}

export function DeviceConnectionView({
  ports,
  status,
  logs,
  onRefreshPorts,
  onConnect,
  onDisconnect,
  onClearLogs,
  onToggleAutoReconnect,
}: DeviceConnectionViewProps) {
  const [selectedPort, setSelectedPort] = useState(status.port || '');
  const [manualPort, setManualPort] = useState('');
  const [baudRate, setBaudRate] = useState(String(status.baudRate || 115200));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pauseConsole, setPauseConsole] = useState(false);

  const effectivePort = manualPort.trim() || selectedPort || ports[0]?.path || '';

  const handleConnect = async () => {
    if (!effectivePort) {
      setError('Select a discovered COM port or enter one manually (e.g. COM3).');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await onConnect(effectivePort, Number(baudRate));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to open COM port');
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setBusy(true);
    setError(null);
    try {
      await onDisconnect();
    } finally {
      setBusy(false);
    }
  };

  const displayLogs = pauseConsole ? logs : logs.slice(-100);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div className="flex items-center gap-2">
              <Usb className="h-4 w-4 text-teal-700 dark:text-teal-400" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  ESP32-S3 Gateway USB Serial Connection
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Supports newline-delimited JSON (recommended) and legacy human-readable serial output at 115200 baud.
                </p>
              </div>
            </div>
            <Badge variant={status.connected ? 'normal' : status.reconnecting ? 'warning' : 'unavailable'}>
              {status.connected ? 'Connected' : status.reconnecting ? 'Reconnecting...' : 'Disconnected'}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-4">
            {(error || status.lastError) && (
              <div className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{error || status.lastError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <Label>Discovered COM Ports</Label>
                <div className="flex gap-1.5">
                  <Select
                    value={selectedPort || ports[0]?.path || ''}
                    onChange={(e) => {
                      setSelectedPort(e.target.value);
                      setManualPort('');
                    }}
                  >
                    {ports.length === 0 ? (
                      <option value="">No USB serial ports detected</option>
                    ) : (
                      ports.map((p) => (
                        <option key={p.path} value={p.path}>
                          {p.path} {p.manufacturer ? `(${p.manufacturer})` : ''}
                        </option>
                      ))
                    )}
                  </Select>
                  <Button variant="outline" size="sm" onClick={onRefreshPorts} title="Refresh COM ports">
                    <RefreshCw className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>

              <div>
                <Label>Manual Port Override</Label>
                <Input
                  value={manualPort}
                  onChange={(e) => setManualPort(e.target.value)}
                  placeholder="e.g. COM4 or /dev/ttyACM0"
                />
              </div>

              <div>
                <Label>Baud Rate</Label>
                <Select value={baudRate} onChange={(e) => setBaudRate(e.target.value)}>
                  <option value="115200">115200 baud (ESP32-S3 Default)</option>
                  <option value="9600">9600 baud</option>
                  <option value="57600">57600 baud</option>
                  <option value="230400">230400 baud</option>
                </Select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={status.autoReconnect}
                  onChange={(e) => onToggleAutoReconnect(e.target.checked)}
                />
                Automatically reconnect after accidental USB disconnection
              </label>

              <div className="flex gap-2">
                {status.connected ? (
                  <Button variant="danger" size="sm" onClick={handleDisconnect} disabled={busy}>
                    Disconnect Serial Port
                  </Button>
                ) : (
                  <Button variant="primary" size="sm" onClick={handleConnect} disabled={busy}>
                    Connect to ESP32-S3
                  </Button>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Hardware Link Diagnostics
            </h3>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            <div className="flex justify-between border-b border-slate-100 pb-1.5 dark:border-slate-800">
              <span className="text-slate-500">Active Port</span>
              <span className="font-mono font-medium">{status.port || 'None'}</span>
            </div>
            <div className="flex justify-between border-b border-slate-100 pb-1.5 dark:border-slate-800">
              <span className="text-slate-500">Detected Format</span>
              <Badge variant={status.detectedFormat === 'none' ? 'unavailable' : 'teal'}>
                {status.detectedFormat.toUpperCase()}
              </Badge>
            </div>
            <div className="flex justify-between border-b border-slate-100 pb-1.5 dark:border-slate-800">
              <span className="text-slate-500">Valid Packets</span>
              <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                {status.validPackets}
              </span>
            </div>
            <div className="flex justify-between border-b border-slate-100 pb-1.5 dark:border-slate-800">
              <span className="text-slate-500">Malformed JSON Lines</span>
              <span className="font-mono font-semibold">{status.invalidLines}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Last Valid Packet</span>
              <span className="font-mono">
                {status.lastPacketAt ? `${formatTimeIST(status.lastPacketAt)} IST` : '—'}
              </span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Raw Serial Monitor */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-teal-700 dark:text-teal-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Incoming Raw Serial Stream
            </h3>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => setPauseConsole((p) => !p)}>
              {pauseConsole ? 'Resume Scroll' : 'Pause Stream'}
            </Button>
            <Button size="sm" variant="outline" onClick={onClearLogs}>
              <Trash2 className="h-3.5 w-3.5" />
              Clear
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="h-72 overflow-y-auto rounded-md border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-slate-200">
            {displayLogs.length === 0 ? (
              <div className="flex h-full items-center justify-center text-slate-500">
                Waiting for serial lines from ESP32-S3...
              </div>
            ) : (
              displayLogs.map((l) => (
                <div key={l.id} className="flex items-start gap-2 py-0.5 leading-relaxed">
                  <span className="shrink-0 text-slate-500">{formatTimeIST(l.timestamp)}</span>
                  {l.parsed ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  ) : (
                    <span className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-600">·</span>
                  )}
                  <span className="break-all">{l.line}</span>
                </div>
              ))
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

