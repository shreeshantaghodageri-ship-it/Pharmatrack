import type { ParsedSensorPacket } from '../types/index.ts';

export type SimulationScenario =
  | 'normal'
  | 'temp_excursion'
  | 'container_open'
  | 'sudden_impact'
  | 'excessive_vibration'
  | 'gps_loss'
  | 'sensor_disconnect'
  | 'suspected_theft';

export interface SimulationState {
  active: boolean;
  scenario: SimulationScenario;
  ticksInScenario: number;
  deviceId: string;
  shipmentId: string;
  counter: number;
}

// Bengaluru cold-chain route waypoints
const ROUTE_WAYPOINTS: Array<[number, number]> = [
  [12.8452, 77.6602], // Electronics City
  [12.8915, 77.6412], // Silk Board
  [12.9279, 77.6271], // Koramangala
  [12.9562, 77.6194], // Domlur
  [12.9716, 77.5946], // MG Road / Central Bengaluru
  [12.9784, 77.6408], // Indiranagar
];

export class SimulationEngine {
  private timer: NodeJS.Timeout | null = null;
  private routeProgress = 2.4;
  private tempBase = 4.9;
  private state: SimulationState = {
    active: false,
    scenario: 'normal',
    ticksInScenario: 0,
    deviceId: 'PT-001',
    shipmentId: 'ship-pt-001',
    counter: 0,
  };

  private onPacket: (packet: ParsedSensorPacket, scenario: SimulationScenario) => void;

  constructor(onPacket: (packet: ParsedSensorPacket, scenario: SimulationScenario) => void) {
    this.onPacket = onPacket;
  }

  public getState(): SimulationState {
    return { ...this.state };
  }

  public start(shipmentId: string, deviceId: string, scenario: SimulationScenario = 'normal'): SimulationState {
    this.state.active = true;
    this.state.shipmentId = shipmentId;
    this.state.deviceId = deviceId;
    this.setScenario(scenario);

    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => {
      this.emitNextTick();
    }, 1000);

    // Emit immediate tick for responsive UI feedback
    this.emitNextTick();
    return this.getState();
  }

  public stop(): SimulationState {
    this.state.active = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    return this.getState();
  }

  public setScenario(scenario: SimulationScenario): SimulationState {
    this.state.scenario = scenario;
    this.state.ticksInScenario = 0;
    if (scenario === 'normal') {
      this.tempBase = 4.8;
    }
    return this.getState();
  }

  public triggerOnce(scenario: SimulationScenario): SimulationState {
    if (!this.state.active) {
      return this.start(this.state.shipmentId, this.state.deviceId, scenario);
    }
    this.setScenario(scenario);
    this.emitNextTick();
    return this.getState();
  }

  private interpolateRoute(): { lat: number; lng: number } {
    const idx = Math.floor(this.routeProgress) % (ROUTE_WAYPOINTS.length - 1);
    const frac = this.routeProgress - Math.floor(this.routeProgress);
    const [lat1, lng1] = ROUTE_WAYPOINTS[idx];
    const [lat2, lng2] = ROUTE_WAYPOINTS[idx + 1];
    return {
      lat: Number((lat1 + (lat2 - lat1) * frac).toFixed(6)),
      lng: Number((lng1 + (lng2 - lng1) * frac).toFixed(6)),
    };
  }

  private emitNextTick(): void {
    this.state.counter += 1;
    this.state.ticksInScenario += 1;
    const t = this.state.ticksInScenario;
    const scenario = this.state.scenario;

    // Advance route gently unless stationary/theft/gps_loss
    if (scenario === 'normal' || scenario === 'temp_excursion' || scenario === 'excessive_vibration') {
      this.routeProgress = (this.routeProgress + 0.018) % (ROUTE_WAYPOINTS.length - 1);
    }

    let pos = this.interpolateRoute();
    let speed = 34 + Math.sin(this.state.counter * 0.25) * 4.5;
    let temp: number | null = 4.8 + Math.sin(this.state.counter * 0.2) * 0.35;
    let tempOK = true;
    let ax: number | null = 0.01 + (Math.random() - 0.5) * 0.03;
    let ay: number | null = -0.02 + (Math.random() - 0.5) * 0.03;
    let az: number | null = 0.99 + (Math.random() - 0.5) * 0.03;
    let gx: number | null = (Math.random() - 0.5) * 1.4;
    let gy: number | null = (Math.random() - 0.5) * 1.4;
    let gz: number | null = (Math.random() - 0.5) * 1.2;
    let mpuOK = true;
    let hall: number | null = 0; // Magnet detected -> closed
    let c3Connected = true;
    let gpsValid = true;
    let satellites: number | null = 8;
    let altitude: number | null = 920.4;
    let gpsAgeMs: number | null = 420;

    switch (scenario) {
      case 'normal':
        break;

      case 'temp_excursion':
        this.tempBase = Math.min(12.4, 8.2 + t * 0.45);
        temp = Number((this.tempBase + (Math.random() - 0.5) * 0.15).toFixed(2));
        break;

      case 'container_open':
        hall = 1; // Magnet removed -> open
        break;

      case 'sudden_impact':
        if (t <= 3) {
          ax = 2.45;
          ay = -1.95;
          az = 2.65;
          gx = 48.0;
          gy = -35.0;
          gz = 22.0;
        }
        break;

      case 'excessive_vibration':
        ax = 0.48 * Math.sin(t * 2.7);
        ay = -0.44 * Math.cos(t * 3.1);
        az = 1.0 + 0.62 * Math.sin(t * 4.2);
        gx = 18 * Math.sin(t * 2.1);
        gy = -16 * Math.cos(t * 2.4);
        break;

      case 'gps_loss':
        gpsValid = false;
        satellites = 1;
        altitude = null;
        gpsAgeMs = 14500;
        break;

      case 'sensor_disconnect':
        c3Connected = false;
        temp = null;
        tempOK = false;
        ax = null;
        ay = null;
        az = null;
        gx = null;
        gy = null;
        gz = null;
        mpuOK = false;
        hall = null;
        break;

      case 'suspected_theft':
        // Multi-indicator theft scenario: unauthorized opening + geofence jump + movement + rotation
        hall = 1;
        pos = {
          lat: Number((13.065 + t * 0.0012).toFixed(6)), // Outside 6.5km Bengaluru geofence
          lng: Number((77.695 + t * 0.0011).toFixed(6)),
        };
        speed = 54.5;
        gx = 82.5;
        gy = -48.0;
        gz = 64.0;
        ax = 1.35;
        ay = -0.95;
        az = 2.15;
        temp = Number((7.6 + t * 0.25).toFixed(2));
        break;
    }

    const accelMag =
      ax !== null && ay !== null && az !== null
        ? Number(Math.sqrt(ax * ax + ay * ay + az * az).toFixed(4))
        : null;
    const gyroMag =
      gx !== null && gy !== null && gz !== null
        ? Number(Math.sqrt(gx * gx + gy * gy + gz * gz).toFixed(4))
        : null;

    const packet: ParsedSensorPacket = {
      device_id: this.state.deviceId,
      counter: this.state.counter,
      temperature: temp !== null ? Number(temp.toFixed(2)) : null,
      tempOK,
      ax: ax !== null ? Number(ax.toFixed(3)) : null,
      ay: ay !== null ? Number(ay.toFixed(3)) : null,
      az: az !== null ? Number(az.toFixed(3)) : null,
      accel_magnitude: accelMag,
      gx: gx !== null ? Number(gx.toFixed(2)) : null,
      gy: gy !== null ? Number(gy.toFixed(2)) : null,
      gz: gz !== null ? Number(gz.toFixed(2)) : null,
      gyro_magnitude: gyroMag,
      mpuOK,
      hall,
      container_open: hall === null ? null : hall === 1,
      c3_connected: c3Connected,
      latitude: gpsValid ? pos.lat : null,
      longitude: gpsValid ? pos.lng : null,
      gps_valid: gpsValid,
      satellites,
      altitude: gpsValid ? altitude : null,
      speed: gpsValid ? Number(Math.max(0, speed).toFixed(1)) : null,
      gps_age_ms: gpsAgeMs,
      recorded_at: new Date().toISOString(),
      format: 'simulation',
    };

    this.onPacket(packet, scenario);
  }
}

