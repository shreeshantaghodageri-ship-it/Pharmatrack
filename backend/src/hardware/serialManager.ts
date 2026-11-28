import { EventEmitter } from 'node:events';
import { SerialPort } from 'serialport';
import { ReadlineParser } from '@serialport/parser-readline';
import { SerialPacketParser } from './serialParser.ts';
import type { ParsedSensorPacket } from '../types/index.ts';

export interface SerialPortInfo {
  path: string;
  manufacturer?: string;
  serialNumber?: string;
  vendorId?: string;
  productId?: string;
  friendlyName?: string;
}

export interface SerialRawLog {
  id: number;
  timestamp: string;
  line: string;
  parsed: boolean;
  format?: string;
}

export interface SerialStatus {
  connected: boolean;
  port: string | null;
  baudRate: number;
  autoReconnect: boolean;
  reconnecting: boolean;
  lastError: string | null;
  lastPacketAt: string | null;
  validPackets: number;
  invalidLines: number;
  detectedFormat: 'json' | 'legacy' | 'none';
}

export class SerialManager extends EventEmitter {
  private portInstance: SerialPort | null = null;
  private lineParser: ReadlineParser | null = null;
  private packetParser: SerialPacketParser;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private legacyFlushTimer: NodeJS.Timeout | null = null;
  private manualDisconnect = false;
  private rawLogs: SerialRawLog[] = [];
  private logSeq = 0;
  private reconnectIntervalMs: number;

  private status: SerialStatus = {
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
  };

  constructor(hallClosedValue: 0 | 1 = 0, autoReconnect = true, reconnectIntervalMs = 3000) {
    super();
    this.reconnectIntervalMs = reconnectIntervalMs;
    this.packetParser = new SerialPacketParser({ hallClosedValue });
    this.status.autoReconnect = autoReconnect;
  }

  public setHallClosedValue(val: 0 | 1): void {
    this.packetParser.updateOptions({ hallClosedValue: val });
  }

  public setAutoReconnect(enabled: boolean): void {
    this.status.autoReconnect = enabled;
    if (!enabled && this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
      this.status.reconnecting = false;
      this.emitStatus();
    }
  }

  public getStatus(): SerialStatus {
    return { ...this.status };
  }

  public getRawLogs(limit = 120): SerialRawLog[] {
    return this.rawLogs.slice(-limit);
  }

  public clearRawLogs(): void {
    this.rawLogs = [];
  }

  public async listPorts(): Promise<SerialPortInfo[]> {
    try {
      const ports = await SerialPort.list();
      return ports.map((p) => ({
        path: p.path,
        manufacturer: p.manufacturer,
        serialNumber: p.serialNumber,
        vendorId: p.vendorId,
        productId: p.productId,
        friendlyName: (p as unknown as { friendlyName?: string }).friendlyName,
      }));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.status.lastError = `Failed to enumerate COM ports: ${message}`;
      this.emitStatus();
      return [];
    }
  }

  public async connect(portPath: string, baudRate = 115200): Promise<SerialStatus> {
    this.manualDisconnect = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.portInstance && this.portInstance.isOpen) {
      await this.closePortInternal();
    }

    this.status.port = portPath;
    this.status.baudRate = baudRate;
    this.status.lastError = null;
    this.status.reconnecting = false;

    return new Promise((resolve, reject) => {
      const sp = new SerialPort(
        {
          path: portPath,
          baudRate,
          autoOpen: false,
        }
      );

      sp.open((openErr) => {
        if (openErr) {
          this.status.connected = false;
          this.status.lastError = `Unable to open ${portPath}: ${openErr.message}`;
          this.emitStatus();
          reject(new Error(this.status.lastError));
          return;
        }

        this.portInstance = sp;
        this.status.connected = true;
        this.status.lastError = null;
        this.status.reconnecting = false;

        const rl = sp.pipe(new ReadlineParser({ delimiter: '\n' }));
        this.lineParser = rl;

        rl.on('data', (rawLine: string) => {
          this.handleSerialLine(rawLine);
        });

        sp.on('error', (err) => {
          this.status.lastError = err.message;
          this.emitStatus();
        });

        sp.on('close', () => {
          const wasConnected = this.status.connected;
          this.status.connected = false;
          this.portInstance = null;
          this.lineParser = null;

          if (!this.manualDisconnect && wasConnected && this.status.port) {
            this.emit('unexpected_disconnect', {
              port: this.status.port,
              reason: `ESP32-S3 serial port ${this.status.port} disconnected unexpectedly.`,
            });
          }

          if (!this.manualDisconnect && this.status.autoReconnect && this.status.port) {
            if (wasConnected) {
              this.status.lastError = `Serial port ${this.status.port} disconnected unexpectedly. Attempting reconnect...`;
            }
            this.scheduleReconnect();
          }
          this.emitStatus();
        });

        this.emitStatus();
        resolve(this.getStatus());
      });
    });
  }

  public async disconnect(): Promise<SerialStatus> {
    this.manualDisconnect = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.status.reconnecting = false;
    await this.closePortInternal();
    this.status.connected = false;
    this.emitStatus();
    return this.getStatus();
  }

  private async closePortInternal(): Promise<void> {
    if (this.legacyFlushTimer) {
      clearTimeout(this.legacyFlushTimer);
      this.legacyFlushTimer = null;
    }
    const sp = this.portInstance;
    if (!sp) return;
    this.portInstance = null;
    this.lineParser = null;
    if (sp.isOpen) {
      await new Promise<void>((resolve) => {
        sp.close(() => resolve());
      });
    }
  }

  private scheduleReconnect(): void {
    if (this.manualDisconnect || !this.status.autoReconnect || !this.status.port) return;
    if (this.reconnectTimer) return;
    this.status.reconnecting = true;
    const targetPort = this.status.port;
    const targetBaud = this.status.baudRate;

    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (this.manualDisconnect || !this.status.autoReconnect) return;
      try {
        await this.connect(targetPort, targetBaud);
      } catch {
        this.scheduleReconnect();
      }
    }, this.reconnectIntervalMs);
  }

  private handleSerialLine(rawLine: string): void {
    const cleaned = rawLine.replace(/\r$/, '');
    const isBlank = !cleaned.trim();

    if (this.legacyFlushTimer) {
      clearTimeout(this.legacyFlushTimer);
      this.legacyFlushTimer = null;
    }

    const packet = this.packetParser.parseLine(cleaned);

    if (!isBlank) {
      const entry: SerialRawLog = {
        id: ++this.logSeq,
        timestamp: new Date().toISOString(),
        line: cleaned,
        parsed: packet !== null,
        format: packet?.format,
      };

      this.rawLogs.push(entry);
      if (this.rawLogs.length > 300) {
        this.rawLogs.shift();
      }
      this.emit('raw', entry);
    }

    if (packet) {
      this.recordParsedPacket(packet);
    } else if (!isBlank && cleaned.trim().startsWith('{')) {
      this.status.invalidLines += 1;
      this.emitStatus();
    } else if (!isBlank && this.packetParser.hasPendingLegacyBlock()) {
      // Flush multi-line human-readable block if no trailing separator arrives within 250ms
      this.legacyFlushTimer = setTimeout(() => {
        this.legacyFlushTimer = null;
        const flushed = this.packetParser.flush();
        if (flushed) {
          this.recordParsedPacket(flushed);
        }
      }, 250);
    }
  }

  private recordParsedPacket(packet: ParsedSensorPacket): void {
    this.status.validPackets += 1;
    this.status.lastPacketAt = packet.recorded_at;
    if (packet.format === 'json' || packet.format === 'legacy') {
      this.status.detectedFormat = packet.format;
    }
    this.emit('packet', packet);
    this.emitStatus();
  }

  private emitStatus(): void {
    this.emit('status', this.getStatus());
  }
}

