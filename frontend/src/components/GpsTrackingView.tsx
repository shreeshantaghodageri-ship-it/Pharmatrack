import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Crosshair,
  ExternalLink,
  MapPin,
  Satellite,
  ZoomIn,
  ZoomOut,
  Shield,
} from 'lucide-react';
import { Badge, Button, Card, CardContent, CardHeader, Input, Label } from './ui/primitives.tsx';
import { formatIST } from '../lib/utils.ts';
import type { Shipment, TelemetryPoint } from '../types/index.ts';

interface GpsTrackingViewProps {
  shipment: Shipment | null;
  telemetry: TelemetryPoint | null;
  history: TelemetryPoint[];
  gatewayOnline: boolean;
  onUpdateGeofence: (lat: number, lng: number, radiusM: number, destLat: number | null, destLng: number | null) => Promise<void>;
}

export function GpsTrackingView({
  shipment,
  telemetry,
  history,
  gatewayOnline,
  onUpdateGeofence,
}: GpsTrackingViewProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layersRef = useRef<L.LayerGroup | null>(null);

  const [geoLat, setGeoLat] = useState(String(shipment?.geofence_center_lat ?? 12.9716));
  const [geoLng, setGeoLng] = useState(String(shipment?.geofence_center_lng ?? 77.5946));
  const [geoRadius, setGeoRadius] = useState(String(shipment?.geofence_radius_m ?? 6500));
  const [destLat, setDestLat] = useState(shipment?.dest_lat ? String(shipment.dest_lat) : '');
  const [destLng, setDestLng] = useState(shipment?.dest_lng ? String(shipment.dest_lng) : '');
  const [savingGeo, setSavingGeo] = useState(false);

  useEffect(() => {
    if (shipment) {
      setGeoLat(String(shipment.geofence_center_lat ?? 12.9716));
      setGeoLng(String(shipment.geofence_center_lng ?? 77.5946));
      setGeoRadius(String(shipment.geofence_radius_m ?? 6500));
      setDestLat(shipment.dest_lat !== null ? String(shipment.dest_lat) : '');
      setDestLng(shipment.dest_lng !== null ? String(shipment.dest_lng) : '');
    }
  }, [shipment?.id]);

  // Filter strictly valid non-(0,0) coordinates
  const validTrail = useMemo(
    () =>
      history.filter(
        (p) =>
          p.gps_valid &&
          p.latitude !== null &&
          p.longitude !== null &&
          !(Math.abs(p.latitude) < 0.0001 && Math.abs(p.longitude) < 0.0001)
      ),
    [history]
  );

  const hasLiveFix = Boolean(
    gatewayOnline &&
      telemetry?.gps_valid &&
      telemetry.latitude !== null &&
      telemetry.longitude !== null &&
      !(Math.abs(telemetry.latitude) < 0.0001 && Math.abs(telemetry.longitude) < 0.0001)
  );

  const activeCoords = useMemo(() => {
    if (hasLiveFix && telemetry) {
      return {
        lat: telemetry.latitude as number,
        lng: telemetry.longitude as number,
        isLive: true,
        updatedAt: telemetry.recorded_at,
      };
    }
    if (
      telemetry?.last_known_latitude !== null &&
      telemetry?.last_known_latitude !== undefined &&
      telemetry?.last_known_longitude !== null &&
      telemetry?.last_known_longitude !== undefined
    ) {
      return {
        lat: telemetry.last_known_latitude,
        lng: telemetry.last_known_longitude,
        isLive: false,
        updatedAt: telemetry.last_known_location_at || telemetry.recorded_at,
      };
    }
    const lastValid = validTrail[validTrail.length - 1];
    if (lastValid && lastValid.latitude !== null && lastValid.longitude !== null) {
      return {
        lat: lastValid.latitude,
        lng: lastValid.longitude,
        isLive: false,
        updatedAt: lastValid.recorded_at,
      };
    }
    return null;
  }, [hasLiveFix, telemetry, validTrail]);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const initialCenter: [number, number] = activeCoords
      ? [activeCoords.lat, activeCoords.lng]
      : [shipment?.geofence_center_lat ?? 12.9716, shipment?.geofence_center_lng ?? 77.5946];

    const map = L.map(mapContainerRef.current, {
      center: initialCenter,
      zoom: 13,
      zoomControl: false,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layersRef.current = group;

    return () => {
      map.remove();
      mapRef.current = null;
      layersRef.current = null;
    };
  }, []);

  // Update markers, trail, geofence, destination
  useEffect(() => {
    const map = mapRef.current;
    const group = layersRef.current;
    if (!map || !group) return;

    group.clearLayers();

    // Geofence circle
    if (
      shipment?.geofence_center_lat !== null &&
      shipment?.geofence_center_lat !== undefined &&
      shipment?.geofence_center_lng !== null &&
      shipment?.geofence_center_lng !== undefined &&
      shipment.geofence_radius_m > 0
    ) {
      L.circle([shipment.geofence_center_lat, shipment.geofence_center_lng], {
        radius: shipment.geofence_radius_m,
        color: '#0d9488',
        weight: 1.5,
        dashArray: '6 4',
        fillColor: '#0d9488',
        fillOpacity: 0.08,
      })
        .bindPopup(`Authorized Geofence (${shipment.geofence_radius_m} m)`)
        .addTo(group);
    }

    // Destination marker
    if (
      shipment?.dest_lat !== null &&
      shipment?.dest_lat !== undefined &&
      shipment?.dest_lng !== null &&
      shipment?.dest_lng !== undefined
    ) {
      L.circleMarker([shipment.dest_lat, shipment.dest_lng], {
        radius: 8,
        color: '#0f172a',
        weight: 2,
        fillColor: '#334155',
        fillOpacity: 0.9,
      })
        .bindPopup(`Destination: ${shipment.destination}`)
        .addTo(group);
    }

    // Movement trail
    if (validTrail.length >= 2) {
      const latlngs = validTrail.map(
        (p) => [p.latitude as number, p.longitude as number] as [number, number]
      );
      L.polyline(latlngs, {
        color: '#0d9488',
        weight: 3,
        opacity: 0.8,
      }).addTo(group);
    }

    // Active or last-known shipment marker (never 0,0)
    if (activeCoords) {
      const markerColor = activeCoords.isLive ? '#0d9488' : '#d97706';
      L.circleMarker([activeCoords.lat, activeCoords.lng], {
        radius: 10,
        color: '#ffffff',
        weight: 3,
        fillColor: markerColor,
        fillOpacity: 1,
      })
        .bindPopup(
          `<strong>${shipment?.code || 'Shipment'}</strong><br/>${
            activeCoords.isLive ? 'Live GPS Fix' : 'Outdated Last Known Position'
          }<br/>${activeCoords.lat.toFixed(5)}, ${activeCoords.lng.toFixed(5)}`
        )
        .addTo(group);
    }
  }, [activeCoords, validTrail, shipment]);

  const handleRecenter = () => {
    if (!mapRef.current) return;
    if (activeCoords) {
      mapRef.current.setView([activeCoords.lat, activeCoords.lng], 14, { animate: true });
    } else if (shipment?.geofence_center_lat && shipment?.geofence_center_lng) {
      mapRef.current.setView([shipment.geofence_center_lat, shipment.geofence_center_lng], 12);
    }
  };

  const handleSaveGeofence = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingGeo(true);
    try {
      await onUpdateGeofence(
        Number(geoLat),
        Number(geoLng),
        Number(geoRadius),
        destLat ? Number(destLat) : null,
        destLng ? Number(destLng) : null
      );
    } finally {
      setSavingGeo(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Leaflet Map Card */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <div className="flex items-center gap-2">
              <MapPin className="h-4 w-4 text-teal-700 dark:text-teal-400" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Live Shipment Map (OpenStreetMap)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Coordinates (0, 0) are strictly filtered when GPS fix is unavailable
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              {activeCoords ? (
                <Badge variant={activeCoords.isLive ? 'normal' : 'warning'}>
                  {activeCoords.isLive ? 'LIVE GPS FIX' : 'OUTDATED LAST KNOWN POSITION'}
                </Badge>
              ) : (
                <Badge variant="unavailable">NO GPS COORDINATES</Badge>
              )}
              <Button size="sm" variant="outline" onClick={() => mapRef.current?.zoomIn()} title="Zoom in">
                <ZoomIn className="h-3.5 w-3.5" />
              </Button>
              <Button size="sm" variant="outline" onClick={() => mapRef.current?.zoomOut()} title="Zoom out">
                <ZoomOut className="h-3.5 w-3.5" />
              </Button>
              <Button size="sm" variant="outline" onClick={handleRecenter} title="Recenter map">
                <Crosshair className="h-3.5 w-3.5" />
                Recenter
              </Button>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <div className="relative h-[440px] w-full overflow-hidden rounded-b-lg">
              <div ref={mapContainerRef} className="h-full w-full" />
              {!activeCoords && (
                <div className="pointer-events-none absolute inset-x-4 bottom-4 z-[400] rounded-md border border-slate-200 bg-white/95 px-3 py-2 text-xs text-slate-700 shadow-sm dark:border-slate-700 dark:bg-slate-900/95 dark:text-slate-300">
                  No valid GPS fix received yet. Map shows configured geofence region without fabricating (0, 0) coordinates.
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* GPS Telemetry & Geofence Config */}
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Satellite className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  GPS Telemetry Details
                </h3>
              </div>
              <Badge variant={hasLiveFix ? 'normal' : activeCoords ? 'warning' : 'unavailable'}>
                {hasLiveFix ? 'Valid Fix' : activeCoords ? 'Stale / Lost' : 'No Fix'}
              </Badge>
            </CardHeader>
            <CardContent className="space-y-2.5 text-xs">
              <div className="flex justify-between border-b border-slate-100 pb-1.5 dark:border-slate-800">
                <span className="text-slate-500">Latitude</span>
                <span className="font-mono font-medium">
                  {activeCoords ? activeCoords.lat.toFixed(6) : 'Unavailable'}
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-100 pb-1.5 dark:border-slate-800">
                <span className="text-slate-500">Longitude</span>
                <span className="font-mono font-medium">
                  {activeCoords ? activeCoords.lng.toFixed(6) : 'Unavailable'}
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-100 pb-1.5 dark:border-slate-800">
                <span className="text-slate-500">Altitude</span>
                <span className="font-mono font-medium">
                  {hasLiveFix && telemetry?.altitude !== null ? `${telemetry!.altitude!.toFixed(1)} m` : 'Unavailable'}
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-100 pb-1.5 dark:border-slate-800">
                <span className="text-slate-500">Speed</span>
                <span className="font-mono font-medium">
                  {hasLiveFix && telemetry?.speed !== null ? `${telemetry!.speed!.toFixed(1)} km/h` : 'Unavailable'}
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-100 pb-1.5 dark:border-slate-800">
                <span className="text-slate-500">Satellites</span>
                <span className="font-mono font-medium">
                  {telemetry?.satellites !== null && telemetry?.satellites !== undefined
                    ? telemetry.satellites
                    : 'Unavailable'}
                </span>
              </div>
              <div className="flex justify-between pb-1">
                <span className="text-slate-500">Last Location Update</span>
                <span className="font-mono text-[11px] font-medium">
                  {activeCoords ? formatIST(activeCoords.updatedAt) : 'Unavailable'}
                </span>
              </div>

              {activeCoords && (
                <a
                  href={`https://maps.google.com/?q=${activeCoords.lat},${activeCoords.lng}`}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-medium text-teal-800 hover:bg-teal-100 dark:border-teal-900/60 dark:bg-teal-950/50 dark:text-teal-300"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open {activeCoords.isLive ? 'Live' : 'Last Known'} Position in Google Maps
                </a>
              )}
            </CardContent>
          </Card>

          {/* Geofence & Destination Configuration */}
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Geofence &amp; Destination
                </h3>
              </div>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSaveGeofence} className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label>Geofence Center Lat</Label>
                    <Input
                      type="number"
                      step="0.000001"
                      value={geoLat}
                      onChange={(e) => setGeoLat(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label>Geofence Center Lng</Label>
                    <Input
                      type="number"
                      step="0.000001"
                      value={geoLng}
                      onChange={(e) => setGeoLng(e.target.value)}
                    />
                  </div>
                </div>
                <div>
                  <Label>Authorized Radius (meters)</Label>
                  <Input
                    type="number"
                    min="100"
                    value={geoRadius}
                    onChange={(e) => setGeoRadius(e.target.value)}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label>Destination Lat (Optional)</Label>
                    <Input
                      type="number"
                      step="0.000001"
                      value={destLat}
                      onChange={(e) => setDestLat(e.target.value)}
                      placeholder="e.g. 12.9784"
                    />
                  </div>
                  <div>
                    <Label>Destination Lng (Optional)</Label>
                    <Input
                      type="number"
                      step="0.000001"
                      value={destLng}
                      onChange={(e) => setDestLng(e.target.value)}
                      placeholder="e.g. 77.6408"
                    />
                  </div>
                </div>
                <Button type="submit" variant="primary" size="sm" className="w-full" disabled={savingGeo || !shipment}>
                  {savingGeo ? 'Updating...' : 'Save Geofence & Destination'}
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Route History Table */}
      <Card>
        <CardHeader>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Recent Valid GPS Route History ({validTrail.length} waypoints)
          </h3>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          {validTrail.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No valid GPS waypoints recorded yet.
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Timestamp (IST)</th>
                  <th className="px-4 py-2.5 font-medium">Coordinates</th>
                  <th className="px-4 py-2.5 font-medium">Speed</th>
                  <th className="px-4 py-2.5 font-medium">Altitude</th>
                  <th className="px-4 py-2.5 font-medium">Satellites</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {validTrail
                  .slice(-15)
                  .reverse()
                  .map((p, idx) => (
                    <tr key={p.id || idx}>
                      <td className="px-4 py-2 font-mono">{formatIST(p.recorded_at)}</td>
                      <td className="px-4 py-2 font-mono">
                        {p.latitude?.toFixed(5)}, {p.longitude?.toFixed(5)}
                      </td>
                      <td className="px-4 py-2">
                        {p.speed !== null ? `${p.speed.toFixed(1)} km/h` : '—'}
                      </td>
                      <td className="px-4 py-2">
                        {p.altitude !== null ? `${p.altitude.toFixed(1)} m` : '—'}
                      </td>
                      <td className="px-4 py-2">{p.satellites ?? '—'}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

