import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { Server as SocketIOServer } from 'socket.io';
import { env } from './config/env.ts';
import { PharmaDatabase } from './db/database.ts';
import { SerialManager } from './hardware/serialManager.ts';
import { HybridAnomalyDetector } from './anomaly/detector.ts';
import { NotificationService } from './notifications/smsService.ts';
import { TelemetryPipeline } from './services/telemetryPipeline.ts';
import { SimulationEngine } from './simulation/simulator.ts';
import { verifyToken } from './middleware/auth.ts';
import { createAuthRouter } from './routes/auth.ts';
import { createContactsRouter } from './routes/contacts.ts';
import { createMedicinesRouter } from './routes/medicines.ts';
import { createShipmentsRouter } from './routes/shipments.ts';
import { createAlertsRouter } from './routes/alerts.ts';
import { createApiRouter } from './routes/api.ts';
import type { DataMode } from './types/index.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createPharmaServer() {
  const app = express();
  const server = http.createServer(app);

  app.use(
    helmet({
      contentSecurityPolicy: false, // Allows Leaflet OpenStreetMap tiles & inline SVG cleanly
    })
  );
  app.use(
    cors({
      origin: [env.frontendOrigin, 'http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:4000'],
      credentials: true,
    })
  );
  app.use(express.json({ limit: '1mb' }));

  const io = new SocketIOServer(server, {
    cors: {
      origin: [env.frontendOrigin, 'http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:4000'],
      credentials: true,
    },
  });

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (typeof token === 'string' && verifyToken(token)) {
      next();
      return;
    }
    next(new Error('Unauthorized WebSocket connection'));
  });

  const db = new PharmaDatabase();
  const initialSettings = db.getSettings();
  let activeMode: DataMode = 'hardware';

  const serial = new SerialManager(
    initialSettings.hall_closed_value,
    initialSettings.serial_auto_reconnect,
    env.serialReconnectIntervalMs
  );
  const detector = new HybridAnomalyDetector();
  const notifications = new NotificationService(db);
  const pipeline = new TelemetryPipeline(
    db,
    detector,
    notifications,
    io,
    () => serial.getStatus().connected
  );

  const simulator = new SimulationEngine((packet) => {
    void pipeline.ingestPacket(packet, 'simulation', simulator.getState().shipmentId);
  });

  serial.on('packet', (packet) => {
    if (activeMode === 'hardware') {
      void pipeline.ingestPacket(packet, 'hardware');
    }
  });

  serial.on('raw', (entry) => {
    io.emit('serial:raw', entry);
  });

  serial.on('status', (status) => {
    io.emit('serial:status', status);
  });

  serial.on('unexpected_disconnect', (info: { port: string; reason: string }) => {
    if (activeMode === 'hardware') {
      void pipeline.handleUnexpectedS3Disconnect(info.reason);
    }
  });

  // Public health check
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'Pharma Treck Backend',
      mode: activeMode,
      serialConnected: serial.getStatus().connected,
      simulationActive: simulator.getState().active,
      smsProvider: env.smsProvider,
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', createAuthRouter(db));
  app.use('/api/medicines', createMedicinesRouter(db));
  app.use('/api/contacts', createContactsRouter(db, notifications, () => activeMode === 'simulation'));
  app.use('/api/shipments', createShipmentsRouter(db, io));
  app.use('/api/alerts', createAlertsRouter(db));
  app.use(
    '/api',
    createApiRouter({
      db,
      serial,
      pipeline,
      simulator,
      getActiveMode: () => activeMode,
      setActiveMode: (m) => {
        activeMode = m;
        io.emit('mode:changed', { mode: activeMode, simulation: simulator.getState() });
      },
    })
  );

  // Serve built frontend in production if available
  const frontendDist = path.resolve(__dirname, '../../frontend/dist');
  if (fs.existsSync(frontendDist)) {
    app.use(express.static(frontendDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) {
        next();
        return;
      }
      res.sendFile(path.join(frontendDist, 'index.html'));
    });
  }

  return { app, server, io, db, serial, simulator, pipeline };
}

const isMainModule =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  const { server } = createPharmaServer();
  server.listen(env.port, () => {
    console.log(`[Pharma Treck] Backend listening on http://localhost:${env.port}`);
  });
}

