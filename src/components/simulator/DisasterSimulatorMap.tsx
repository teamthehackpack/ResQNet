import { useEffect, useMemo } from 'react';
import { MapContainer, TileLayer, Circle, Marker, Popup, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import 'leaflet.heat';

export type DisasterType = 'flood' | 'earthquake' | 'cyclone' | 'fire';

interface Props {
  center: { lat: number; lng: number };
  disaster: DisasterType;
  /** 0..1 progression through the simulation */
  progress: number;
  /** Max radius in meters at full progression */
  maxRadiusM: number;
  shelters?: { lat: number; lng: number; label: string }[];
  emergencyMode?: boolean;
  /** Multiplier for heatmap pixel radius (default 1) */
  radiusBoost?: number;
  /** Heatmap minimum opacity 0..1 (default 0.35) */
  opacity?: number;
}

const palette: Record<DisasterType, { core: string; mid: string; outer: string }> = {
  flood: { core: '#1d4ed8', mid: '#3b82f6', outer: '#60a5fa' },
  earthquake: { core: '#b45309', mid: '#f59e0b', outer: '#fbbf24' },
  cyclone: { core: '#6d28d9', mid: '#8b5cf6', outer: '#c4b5fd' },
  fire: { core: '#b91c1c', mid: '#ef4444', outer: '#fb923c' },
};

// Thermal gradients tuned per disaster (cold → hot). Keys are 0..1 stops.
const thermalGradients: Record<DisasterType, Record<number, string>> = {
  // Flood: cyan → blue → deep indigo core (cold thermal)
  flood: { 0.1: '#0c4a6e', 0.3: '#0284c7', 0.55: '#22d3ee', 0.75: '#a5f3fc', 0.95: '#ffffff' },
  // Earthquake: classic seismic heat (purple → red → yellow → white)
  earthquake: { 0.1: '#1e1b4b', 0.3: '#7c2d12', 0.55: '#dc2626', 0.75: '#f59e0b', 0.95: '#fef08a' },
  // Cyclone: violet → magenta → hot pink core
  cyclone: { 0.1: '#1e1b4b', 0.3: '#6d28d9', 0.55: '#a855f7', 0.75: '#ec4899', 0.95: '#fce7f3' },
  // Fire: deep red → orange → yellow → white-hot
  fire: { 0.1: '#450a0a', 0.3: '#b91c1c', 0.5: '#f97316', 0.7: '#facc15', 0.9: '#fef9c3', 1.0: '#ffffff' },
};

const epicenterIcon = L.divIcon({
  className: 'sim-epicenter',
  html: `<div style="width:18px;height:18px;border-radius:50%;background:#fff;border:3px solid #ef4444;box-shadow:0 0 14px #ef4444;"></div>`,
  iconSize: [18, 18],
  iconAnchor: [9, 9],
});

const shelterIcon = L.divIcon({
  className: 'sim-shelter',
  html: `<div style="width:14px;height:14px;border-radius:3px;background:#22c55e;border:2px solid #fff;box-shadow:0 0 10px #22c55eaa;"></div>`,
  iconSize: [14, 14],
  iconAnchor: [7, 7],
});

function Recenter({ center }: { center: { lat: number; lng: number } }) {
  const map = useMap();
  useEffect(() => {
    map.setView([center.lat, center.lng], map.getZoom(), { animate: true });
  }, [center.lat, center.lng, map]);
  return null;
}

interface ThermalProps {
  points: Array<[number, number, number]>;
  gradient: Record<number, string>;
  radius: number;
  blur: number;
  maxIntensity: number;
  minOpacity: number;
}

function ThermalLayer({ points, gradient, radius, blur, maxIntensity, minOpacity }: ThermalProps) {
  const map = useMap();
  useEffect(() => {
    const layer = (L as any).heatLayer(points, {
      radius,
      blur,
      maxZoom: 17,
      max: maxIntensity,
      gradient,
      minOpacity,
    }).addTo(map);
    return () => {
      map.removeLayer(layer);
    };
  }, [map, points, gradient, radius, blur, maxIntensity, minOpacity]);
  return null;
}

// Convert meters to approximate degrees of latitude
const metersToLatDeg = (m: number) => m / 111_320;


export function DisasterSimulatorMap({ center, disaster, progress, maxRadiusM, shelters = [], emergencyMode, radiusBoost = 1, opacity = 0.55 }: Props) {
  const colors = palette[disaster];
  const r = Math.max(50, maxRadiusM * progress);

  // Build a thermal point cloud sampled around the epicenter.
  // Disaster shape modifiers: cyclone elongates along a path, earthquake adds aftershock hotspots.
  const heatPoints = useMemo<Array<[number, number, number]>>(() => {
    const pts: Array<[number, number, number]> = [];
    const radiusDeg = metersToLatDeg(Math.max(r, 200));
    // Always include scorching epicenter
    pts.push([center.lat, center.lng, 1.0]);

    // Dense radial samples — intensity falls off with distance
    const rings = 6;
    const samplesPerRing = 18;
    for (let ring = 1; ring <= rings; ring++) {
      const t = ring / rings; // 0..1
      const intensity = Math.max(0.05, 1 - t * 0.95);
      for (let s = 0; s < samplesPerRing; s++) {
        const ang = (s / samplesPerRing) * Math.PI * 2;
        // Slight noise to avoid a perfectly clinical ring pattern
        const jitter = 0.85 + Math.random() * 0.3;
        const dLat = Math.cos(ang) * radiusDeg * t * jitter;
        const dLng = Math.sin(ang) * radiusDeg * t * jitter / Math.cos(center.lat * Math.PI / 180);
        pts.push([center.lat + dLat, center.lng + dLng, intensity]);
      }
    }

    // Disaster-specific shaping
    if (disaster === 'cyclone') {
      // Spiral arm trailing NE
      const arms = 24;
      for (let i = 0; i < arms; i++) {
        const t = i / arms;
        const ang = t * Math.PI * 3 + Math.PI / 4;
        const dist = radiusDeg * (0.3 + t * 1.4) * progress;
        pts.push([
          center.lat + Math.cos(ang) * dist,
          center.lng + Math.sin(ang) * dist / Math.cos(center.lat * Math.PI / 180),
          Math.max(0.2, 0.8 - t * 0.6),
        ]);
      }
    } else if (disaster === 'earthquake') {
      // Aftershock hotspots
      for (let i = 0; i < 5; i++) {
        const ang = Math.random() * Math.PI * 2;
        const dist = radiusDeg * (0.3 + Math.random() * 0.7);
        pts.push([
          center.lat + Math.cos(ang) * dist,
          center.lng + Math.sin(ang) * dist / Math.cos(center.lat * Math.PI / 180),
          0.7,
        ]);
      }
    } else if (disaster === 'fire') {
      // Wind-driven flame tongues
      for (let i = 0; i < 12; i++) {
        const ang = Math.PI / 6 + (Math.random() - 0.5) * 0.6;
        const dist = radiusDeg * (0.4 + Math.random() * 0.8);
        pts.push([
          center.lat + Math.cos(ang) * dist,
          center.lng + Math.sin(ang) * dist / Math.cos(center.lat * Math.PI / 180),
          0.85,
        ]);
      }
    }

    return pts;
  }, [center.lat, center.lng, r, disaster, progress]);

  // Heatmap radius in pixels grows with simulation progress, scaled by user boost
  const heatRadius = Math.max(8, Math.round((28 + 32 * Math.min(1, progress + 0.2)) * radiusBoost));
  const heatBlur = Math.round(heatRadius * 0.85);

  return (
    <div className="relative w-full thermal-map-wrapper" style={{ height: '520px' }}>
      <style>{`
        .thermal-map-wrapper .leaflet-tile-pane {
          /* Thermal imaging look: invert + hue-shift to deep blue, then layered warm tint */
          filter: invert(0.92) hue-rotate(180deg) saturate(1.6) contrast(1.15) brightness(0.85);
        }
        .thermal-map-wrapper .leaflet-container {
          background: #050814 !important;
        }
        .thermal-map-wrapper .leaflet-overlay-pane,
        .thermal-map-wrapper .leaflet-marker-pane,
        .thermal-map-wrapper .leaflet-tooltip-pane,
        .thermal-map-wrapper .leaflet-popup-pane,
        .thermal-map-wrapper .leaflet-heatmap-layer { filter: none !important; }
        .thermal-map-wrapper::after {
          content: '';
          position: absolute; inset: 0;
          background: radial-gradient(ellipse at center, rgba(255,80,0,0.05), rgba(0,0,40,0.35) 80%);
          pointer-events: none; z-index: 400;
          mix-blend-mode: screen;
        }
      `}</style>
      <MapContainer
        center={[center.lat, center.lng]}
        zoom={9}
        scrollWheelZoom
        style={{ width: '100%', height: '100%', background: '#050814' }}
        className="rounded-lg"
      >
        <TileLayer
          attribution='&copy; OSM &copy; CARTO • Thermal'
          url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
        />
        <Recenter center={center} />

        {/* Thermal heatmap overlay */}
        <ThermalLayer
          points={heatPoints}
          gradient={thermalGradients[disaster]}
          radius={heatRadius}
          blur={heatBlur}
          maxIntensity={1}
          minOpacity={opacity}
        />

        {/* Subtle outer boundary ring for context */}
        <Circle
          center={[center.lat, center.lng]}
          radius={r * 1.5}
          pathOptions={{ color: colors.outer, fillOpacity: 0, weight: 1, opacity: 0.5, dashArray: '4,6' }}
        />

        <Marker position={[center.lat, center.lng]} icon={epicenterIcon}>
          <Popup>Epicenter / Origin</Popup>
        </Marker>

        {shelters.map((s, i) => (
          <Marker key={i} position={[s.lat, s.lng]} icon={shelterIcon}>
            <Popup>{s.label}</Popup>
          </Marker>
        ))}
      </MapContainer>

      {emergencyMode && (
        <div className="absolute top-3 left-3 bg-destructive/90 text-destructive-foreground text-xs font-bold px-3 py-1.5 rounded-md z-[1000] animate-pulse">
          🚨 EMERGENCY MODE ACTIVE
        </div>
      )}

      <div className="absolute bottom-3 right-3 bg-background/90 backdrop-blur-sm rounded-lg px-3 py-2 border border-border/50 z-[1000] w-44">
        <p className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1.5">Thermal Intensity</p>
        <div
          className="h-2 w-full rounded-full"
          style={{
            background: `linear-gradient(to right, ${Object.entries(thermalGradients[disaster])
              .sort(([a], [b]) => Number(a) - Number(b))
              .map(([stop, color]) => `${color} ${Number(stop) * 100}%`)
              .join(', ')})`,
          }}
        />
        <div className="flex justify-between text-[9px] text-muted-foreground mt-1 font-mono">
          <span>COOL</span><span>HOT</span>
        </div>
      </div>
    </div>
  );
}
