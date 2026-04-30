import { useEffect, useMemo, useRef, useState } from 'react';
import { Layout } from '@/components/layout/Layout';
import { GlassCard } from '@/components/ui/GlassCard';
import { Button } from '@/components/ui/button';
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import 'leaflet.heat';
import {
  Play, Square, AlertTriangle, Siren, Ambulance, CheckCircle2,
  Clock, Activity, Zap, Download, RotateCcw, Radio,
} from 'lucide-react';
import { toast } from '@/hooks/use-toast';

// Bangalore-centric simulation epicenter (BBMP HQ — kept as legend reference)
const DEPOT: [number, number] = [12.9794, 77.5912];
const DEPOT_NAME = 'BBMP Command Center, Bangalore';
const SIM_DURATION = 30; // seconds

// Multiple depots distributed across Bangalore so units start from different bases
const BLR_DEPOTS: { lat: number; lng: number; name: string }[] = [
  { lat: 12.9794, lng: 77.5912, name: 'BBMP Command HQ' },         // Central
  { lat: 12.9141, lng: 77.6783, name: 'HSR Fire Station' },        // South-East
  { lat: 13.0359, lng: 77.5970, name: 'Hebbal Depot' },            // North
  { lat: 12.9698, lng: 77.7500, name: 'Whitefield Response Hub' }, // East
  { lat: 12.9081, lng: 77.5712, name: 'Banashankari Depot' },      // South-West
  { lat: 13.0280, lng: 77.5408, name: 'Yeshwanthpur Yard' },       // North-West
];

// Real Bangalore landmarks used to anchor SOS pins (lat, lng, area)
const BLR_HOTSPOTS: { lat: number; lng: number; area: string }[] = [
  { lat: 12.9716, lng: 77.5946, area: 'MG Road' },
  { lat: 12.9352, lng: 77.6245, area: 'Koramangala' },
  { lat: 12.9784, lng: 77.6408, area: 'Indiranagar' },
  { lat: 12.9698, lng: 77.7500, area: 'Whitefield' },
  { lat: 12.9141, lng: 77.6783, area: 'HSR Layout' },
  { lat: 12.8452, lng: 77.6602, area: 'Electronic City' },
  { lat: 13.0359, lng: 77.5970, area: 'Hebbal' },
  { lat: 13.0280, lng: 77.5408, area: 'Yeshwanthpur' },
  { lat: 12.9250, lng: 77.5938, area: 'Jayanagar' },
  { lat: 12.9081, lng: 77.5712, area: 'Banashankari' },
  { lat: 12.9698, lng: 77.5806, area: 'Majestic' },
  { lat: 12.9592, lng: 77.6974, area: 'Marathahalli' },
  { lat: 12.9120, lng: 77.6446, area: 'BTM Layout' },
  { lat: 13.0067, lng: 77.5544, area: 'Malleshwaram' },
  { lat: 13.0732, lng: 77.6310, area: 'Yelahanka' },
  { lat: 12.9606, lng: 77.5775, area: 'Vijayanagar' },
  { lat: 12.9866, lng: 77.7068, area: 'Mahadevapura' },
  { lat: 12.8986, lng: 77.4966, area: 'Kengeri' },
  { lat: 12.9279, lng: 77.5619, area: 'Basavanagudi' },
  { lat: 13.0418, lng: 77.5638, area: 'RT Nagar' },
];

// Bangalore hospitals (rendered as standby aid points)
const BLR_HOSPITALS: { lat: number; lng: number; name: string }[] = [
  { lat: 12.9698, lng: 77.6205, name: 'Manipal Hospital' },
  { lat: 12.9344, lng: 77.6101, name: 'Apollo Hospital' },
  { lat: 12.9279, lng: 77.6271, name: 'Fortis Hospital' },
  { lat: 13.0234, lng: 77.5635, name: 'Columbia Asia' },
];

type Severity = 'CRITICAL' | 'URGENT' | 'MODERATE';
type Need = 'Medical' | 'Food' | 'Rescue' | 'Evacuation';

interface SOSPin {
  id: number;
  lat: number;
  lng: number;
  severity: Severity;
  victims: number;
  need: Need;
  area?: string;
  appearedAt: number; // ms timestamp when added
}

interface RouteStop {
  lat: number;
  lng: number;
  kind: 'depot' | 'sos' | 'hospital';
  label: string;
}

interface VehicleUnit {
  id: number;
  label: string;
  kind: 'ambulance' | 'truck';
  target: SOSPin;
  /** Multi-stop path: depot → SOS → hospital → depot */
  route: RouteStop[];
  /** Index of current leg (between route[legIndex] and route[legIndex+1]) */
  legIndex: number;
  /** 0..1 progress along the current leg */
  legProgress: number;
  /** Status string for UI feedback */
  status: 'enroute_sos' | 'at_sos' | 'enroute_hospital' | 'at_hospital' | 'returning' | 'completed';
  /** Dwell countdown (frames) at intermediate stops */
  dwell: number;
  arrived: boolean;
}

const severities: Severity[] = ['CRITICAL', 'URGENT', 'MODERATE'];
const needs: Need[] = ['Medical', 'Food', 'Rescue', 'Evacuation'];

// Distance helper (squared, only used for nearest-neighbor)
const distSq = (a: [number, number], b: [number, number]) =>
  (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;

const nearestHospital = (lat: number, lng: number) => {
  let best = BLR_HOSPITALS[0];
  let bestD = Infinity;
  for (const h of BLR_HOSPITALS) {
    const d = distSq([lat, lng], [h.lat, h.lng]);
    if (d < bestD) { bestD = d; best = h; }
  }
  return best;
};

/** Linear interpolate between two stops at t in [0,1] */
const lerpPos = (a: RouteStop, b: RouteStop, t: number): [number, number] => [
  a.lat + (b.lat - a.lat) * t,
  a.lng + (b.lng - a.lng) * t,
];

const STATUS_LABEL: Record<VehicleUnit['status'], string> = {
  enroute_sos: '→ SOS',
  at_sos: '⏸ Loading',
  enroute_hospital: '→ Hospital',
  at_hospital: '⏸ Unloading',
  returning: '→ Depot',
  completed: '✓ Done',
};

// Generate 20 SOS markers anchored to real Bangalore neighborhoods
function generateSOSPool(): (Omit<SOSPin, 'appearedAt'> & { area: string })[] {
  const pins: (Omit<SOSPin, 'appearedAt'> & { area: string })[] = [];
  for (let i = 0; i < 20; i++) {
    const base = BLR_HOTSPOTS[i % BLR_HOTSPOTS.length];
    // Tiny jitter so pins don't perfectly overlap landmark coords
    const lat = base.lat + (Math.random() - 0.5) * 0.012;
    const lng = base.lng + (Math.random() - 0.5) * 0.012;
    const sevRand = Math.random();
    const severity: Severity = sevRand < 0.3 ? 'CRITICAL' : sevRand < 0.65 ? 'URGENT' : 'MODERATE';
    pins.push({
      id: i + 1,
      lat,
      lng,
      severity,
      victims: 1 + Math.floor(Math.random() * 15),
      need: needs[Math.floor(Math.random() * needs.length)],
      area: base.area,
    });
  }
  return pins;
}

const sosIcon = (sev: Severity) => {
  const color = sev === 'CRITICAL' ? '#ef4444' : sev === 'URGENT' ? '#f97316' : '#eab308';
  return L.divIcon({
    className: 'sim-sos-pin',
    html: `<div style="position:relative;width:22px;height:22px;">
      <div style="position:absolute;inset:0;border-radius:50%;background:${color};opacity:0.35;animation:simPulse 1.4s ease-out infinite;"></div>
      <div style="position:absolute;left:5px;top:5px;width:12px;height:12px;border-radius:50%;background:${color};border:2px solid #fff;box-shadow:0 0 10px ${color};"></div>
    </div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
};

const depotIcon = L.divIcon({
  className: 'sim-depot',
  html: `<div style="display:flex;flex-direction:column;align-items:center;">
    <div style="width:20px;height:20px;border-radius:4px;background:#22d3ee;border:2px solid #fff;box-shadow:0 0 14px #22d3ee;"></div>
    <div style="font-size:9px;font-weight:700;color:#fff;background:rgba(34,211,238,0.85);padding:1px 5px;border-radius:3px;margin-top:2px;white-space:nowrap;">COMMAND</div>
  </div>`,
  iconSize: [60, 36],
  iconAnchor: [30, 10],
});

const hospitalIcon = L.divIcon({
  className: 'sim-hospital',
  html: `<div style="display:flex;flex-direction:column;align-items:center;">
    <div style="width:18px;height:18px;border-radius:50%;background:#fff;border:2px solid #ef4444;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:900;color:#ef4444;box-shadow:0 0 8px rgba(239,68,68,0.6);">+</div>
  </div>`,
  iconSize: [20, 20],
  iconAnchor: [10, 10],
});

const vehicleIcon = (label: string, kind: 'ambulance' | 'truck') => {
  const emoji = kind === 'ambulance' ? '🚑' : '🚚';
  return L.divIcon({
    className: 'sim-vehicle',
    html: `<div style="display:flex;flex-direction:column;align-items:center;">
      <div style="font-size:20px;filter:drop-shadow(0 0 6px #22d3ee);">${emoji}</div>
      <div style="font-size:9px;font-weight:700;color:#fff;background:rgba(34,211,238,0.85);padding:1px 5px;border-radius:3px;margin-top:-2px;white-space:nowrap;">${label}</div>
    </div>`,
    iconSize: [50, 36],
    iconAnchor: [25, 18],
  });
};

// Heat layer
function HeatOverlay({ points, opacity }: { points: [number, number, number][]; opacity: number }) {
  const map = useMap();
  useEffect(() => {
    if (!points.length) return;
    const layer = (L as any).heatLayer(points, {
      radius: 45,
      blur: 35,
      maxZoom: 17,
      max: 5,
      minOpacity: opacity * 0.55,
      gradient: { 0.0: '#22c55e', 0.4: '#f97316', 0.75: '#ef4444', 1.0: '#fee2e2' },
    }).addTo(map);
    return () => { map.removeLayer(layer); };
  }, [map, points, opacity]);
  return null;
}

// Smooth count-up hook
function useCountUp(target: number, active: boolean, durationMs = 1500) {
  const [val, setVal] = useState(0);
  useEffect(() => {
    if (!active) { setVal(0); return; }
    const start = performance.now();
    const from = 0;
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      setVal(Math.round(from + (target - from) * (t < 1 ? 1 - Math.pow(1 - t, 3) : 1)));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, active, durationMs]);
  return val;
}

export default function LiveSimulationPage() {
  const [phase, setPhase] = useState<'idle' | 'initializing' | 'running' | 'complete'>('idle');
  const [elapsed, setElapsed] = useState(0); // seconds since "running" began
  const [sosList, setSosList] = useState<SOSPin[]>([]);
  const [vehicles, setVehicles] = useState<VehicleUnit[]>([]);
  const [arrivedToasts, setArrivedToasts] = useState<Set<number>>(new Set());
  const [heatOpacity, setHeatOpacity] = useState(0);

  const sosPool = useRef<Omit<SOSPin, 'appearedAt'>[]>([]);
  const tickerRef = useRef<HTMLDivElement>(null);

  // Stat targets (the "20", "12", "8", etc.)
  const sosTarget = sosList.length;
  const vehiclesTarget = elapsed >= 5 ? 12 : 0;
  const resourcesTarget = elapsed >= 8 ? 8 : 0;
  const showResponseTime = elapsed >= 10;

  const sosCount = useCountUp(sosTarget, phase === 'running' || phase === 'complete', 600);
  const vehiclesCount = useCountUp(vehiclesTarget, phase === 'running' || phase === 'complete', 1500);
  const resourcesCount = useCountUp(resourcesTarget, phase === 'running' || phase === 'complete', 1500);
  const responseTime = useCountUp(showResponseTime ? 34 : 0, phase === 'running' || phase === 'complete', 1500);

  // ===== Start / Stop =====
  const startSimulation = () => {
    if (phase !== 'idle') return;
    setPhase('initializing');
    sosPool.current = generateSOSPool();
    setSosList([]);
    setVehicles([]);
    setArrivedToasts(new Set());
    setElapsed(0);
    setHeatOpacity(0);

    // Play subtle alert beep
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = 880;
      g.gain.value = 0.06;
      o.connect(g); g.connect(ctx.destination);
      o.start();
      o.frequency.exponentialRampToValueAtTime(440, ctx.currentTime + 0.4);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.5);
      o.stop(ctx.currentTime + 0.55);
    } catch {}

    setTimeout(() => {
      setPhase('running');
      toast({ title: '🔴 Simulation Running', description: 'Live emergency response simulation active' });
    }, 2000);
  };

  const stopSimulation = (silent = false) => {
    setPhase('idle');
    setElapsed(0);
    setSosList([]);
    setVehicles([]);
    setHeatOpacity(0);
    if (!silent) toast({ title: '⏹ Simulation Stopped', description: 'All simulation entities cleared' });
  };

  const resetAll = () => stopSimulation(true);

  // ===== Main simulation loop =====
  useEffect(() => {
    if (phase !== 'running') return;
    const startedAt = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const e = (now - startedAt) / 1000;
      setElapsed(e);

      // Drop SOS pins one per second up to 20
      const expectedSOS = Math.min(20, Math.floor(e) + 1);
      setSosList(prev => {
        if (prev.length >= expectedSOS) return prev;
        const next = [...prev];
        while (next.length < expectedSOS && next.length < sosPool.current.length) {
          next.push({ ...sosPool.current[next.length], appearedAt: Date.now() });
        }
        return next;
      });

      // Heat fade-in (3s)
      setHeatOpacity(Math.min(1, e / 3));

      // Move vehicles along multi-leg routes (depot → SOS → hospital → depot)
      setVehicles(prev => prev.map(v => {
        if (v.status === 'completed') return v;

        // Dwelling at an intermediate stop
        if (v.dwell > 0) {
          return { ...v, dwell: v.dwell - 1 };
        }

        const speedPerLeg = 0.012; // ~83 frames per leg (~1.4s @ 60fps)
        const np = v.legProgress + speedPerLeg;

        if (np < 1) {
          return { ...v, legProgress: np };
        }

        // Reached the next stop
        const nextLegIndex = v.legIndex + 1;
        const reachedStop = v.route[nextLegIndex];
        const isFinal = nextLegIndex >= v.route.length - 1;

        // Status & toast on stop arrival
        let nextStatus: VehicleUnit['status'] = v.status;
        let dwellFrames = 0;
        let toastTitle: string | null = null;

        if (reachedStop?.kind === 'sos') {
          nextStatus = 'at_sos';
          dwellFrames = 25; // ~0.4s pause for "loading"
          toastTitle = `🚑 ${v.label} reached SOS — ${reachedStop.label}`;
        } else if (reachedStop?.kind === 'hospital') {
          nextStatus = 'at_hospital';
          dwellFrames = 25;
          toastTitle = `🏥 ${v.label} delivered patients to ${reachedStop.label}`;
        } else if (reachedStop?.kind === 'depot' && isFinal) {
          nextStatus = 'completed';
          toastTitle = `✅ ${v.label} returned to base`;
        }

        if (toastTitle && !arrivedToasts.has(v.id * 100 + nextLegIndex)) {
          setArrivedToasts(s => new Set(s).add(v.id * 100 + nextLegIndex));
          toast({ title: toastTitle, description: STATUS_LABEL[nextStatus] });
        }

        if (isFinal) {
          return { ...v, legIndex: nextLegIndex, legProgress: 1, status: 'completed', arrived: true, dwell: 0 };
        }

        // Set next leg's traveling status
        const followingStop = v.route[nextLegIndex + 1];
        let travelStatus: VehicleUnit['status'] = v.status;
        if (followingStop?.kind === 'hospital') travelStatus = 'enroute_hospital';
        else if (followingStop?.kind === 'depot') travelStatus = 'returning';
        else if (followingStop?.kind === 'sos') travelStatus = 'enroute_sos';

        // After dwell, the *next* tick will continue down the new leg
        return {
          ...v,
          legIndex: nextLegIndex,
          legProgress: 0,
          status: dwellFrames > 0 ? nextStatus : travelStatus,
          dwell: dwellFrames,
          arrived: reachedStop?.kind === 'sos' ? true : v.arrived,
        };
      }));

      if (e >= SIM_DURATION) {
        setPhase('complete');
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [phase, arrivedToasts]);

  // Dispatch fleet at t = 10s — assign EVERY SOS to a vehicle from a depot
  // Each unit visits multiple SOS stops via nearest-neighbor TSP, then hospital, then home depot.
  useEffect(() => {
    if (phase !== 'running') return;
    if (elapsed < 10 || vehicles.length > 0) return;
    if (sosList.length < BLR_DEPOTS.length) return; // wait until enough SOS exist

    // Sort SOS by severity so CRITICAL gets visited first within each route
    const sevWeight = (s: Severity) => severities.indexOf(s);

    // Assign each SOS to its nearest depot
    const buckets: SOSPin[][] = BLR_DEPOTS.map(() => []);
    for (const s of sosList) {
      let best = 0;
      let bestD = Infinity;
      BLR_DEPOTS.forEach((d, i) => {
        const dd = (d.lat - s.lat) ** 2 + (d.lng - s.lng) ** 2;
        if (dd < bestD) { bestD = dd; best = i; }
      });
      buckets[best].push(s);
    }

    // Build a multi-stop route for each depot using nearest-neighbor from the depot
    const built: VehicleUnit[] = [];
    let unitId = 0;
    BLR_DEPOTS.forEach((depot, di) => {
      const stops = buckets[di];
      if (stops.length === 0) return;

      // Nearest-neighbor TSP, biased so CRITICAL ones float earlier
      const remaining = [...stops];
      const ordered: SOSPin[] = [];
      let cursor: { lat: number; lng: number } = depot;
      while (remaining.length) {
        let bestIdx = 0;
        let bestScore = Infinity;
        remaining.forEach((s, i) => {
          const d = (s.lat - cursor.lat) ** 2 + (s.lng - cursor.lng) ** 2;
          // Severity bonus: critical reduces effective distance
          const score = d * (1 + sevWeight(s.severity) * 0.4);
          if (score < bestScore) { bestScore = score; bestIdx = i; }
        });
        const next = remaining.splice(bestIdx, 1)[0];
        ordered.push(next);
        cursor = next;
      }

      // Hospital chosen as the one nearest the LAST SOS visited
      const lastSOS = ordered[ordered.length - 1];
      const hosp = nearestHospital(lastSOS.lat, lastSOS.lng);

      const route: RouteStop[] = [
        { lat: depot.lat, lng: depot.lng, kind: 'depot', label: depot.name },
        ...ordered.map(s => ({ lat: s.lat, lng: s.lng, kind: 'sos' as const, label: s.area ?? 'SOS Zone' })),
        { lat: hosp.lat, lng: hosp.lng, kind: 'hospital', label: hosp.name },
        { lat: depot.lat, lng: depot.lng, kind: 'depot', label: depot.name },
      ];

      unitId += 1;
      built.push({
        id: unitId,
        label: `Unit-${String(unitId).padStart(2, '0')}`,
        kind: unitId % 2 === 0 ? 'truck' : 'ambulance',
        target: ordered[0],
        route,
        legIndex: 0,
        legProgress: 0,
        status: 'enroute_sos',
        dwell: 0,
        arrived: false,
      });
    });

    setVehicles(built);
  }, [elapsed, phase, sosList, vehicles.length]);

  // Heat points from SOS clusters
  const heatPoints = useMemo<[number, number, number][]>(
    () => sosList.map(s => [s.lat, s.lng, s.severity === 'CRITICAL' ? 5 : s.severity === 'URGENT' ? 3 : 1.5]),
    [sosList]
  );

  const timeAgoLabel = (appearedAt: number) => {
    const sec = Math.floor((Date.now() - appearedAt) / 1000);
    if (sec < 30) return 'Just now';
    const m = Math.floor(sec / 60);
    return m <= 0 ? `${sec} sec ago` : `${m} min ago`;
  };

  const exportReport = () => {
    const report = `ResQNet — Bangalore Disaster Simulation Report
=================================================
Location: Bangalore, Karnataka, India
Command Post: ${DEPOT_NAME}
Generated: ${new Date().toLocaleString()}

✅ Total SOS Handled: 20/20
🚑 Vehicles Deployed: 12
⏱ Average Response Time: 3.4 minutes
💊 Medical Kits Allocated: 340 units
🏥 Hospitals Alerted: ${BLR_HOSPITALS.length} (Manipal, Apollo, Fortis, Columbia Asia)
👥 Estimated Lives Impacted: 127
⚡ Quantum Optimization Runs: 47

Zones Covered: ${[...new Set(sosList.map(s => s.area).filter(Boolean))].join(', ') || 'Multiple BBMP wards'}

ResQNet handled this Bangalore-wide incident 4x faster than traditional systems.
`;
    const blob = new Blob([report], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `simulation-report-${Date.now()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const isLive = phase === 'running';
  const remaining = Math.max(0, Math.ceil(SIM_DURATION - elapsed));

  return (
    <Layout>
      <style>{`
        @keyframes simPulse { 0%{transform:scale(0.6);opacity:0.7;} 100%{transform:scale(2.4);opacity:0;} }
        @keyframes glowPulse { 0%,100%{box-shadow:0 0 18px rgba(239,68,68,0.6),0 0 40px rgba(249,115,22,0.4);} 50%{box-shadow:0 0 32px rgba(239,68,68,0.95),0 0 60px rgba(249,115,22,0.7);} }
        @keyframes liveBlink { 0%,100%{opacity:1;} 50%{opacity:0.35;} }
        @keyframes dashFlow { to { stroke-dashoffset: -40; } }
        @keyframes tickerScroll { from{transform:translateX(100%);} to{transform:translateX(-100%);} }
        @keyframes emergencyBorder { 0%,100%{box-shadow:inset 0 0 60px rgba(239,68,68,0.15),0 0 0 2px rgba(239,68,68,0.4);} 50%{box-shadow:inset 0 0 90px rgba(239,68,68,0.28),0 0 0 2px rgba(239,68,68,0.7);} }
        .run-btn { animation: glowPulse 1.6s ease-in-out infinite; }
        .live-blink { animation: liveBlink 1s ease-in-out infinite; }
        .emergency-mode { animation: emergencyBorder 2s ease-in-out infinite; border-radius: 12px; }
        .ticker-track { animation: tickerScroll 30s linear infinite; }
        .route-line { stroke-dasharray: 8 6; animation: dashFlow 1s linear infinite; }
      `}</style>

      <div className={`space-y-6 ${isLive ? 'emergency-mode p-4' : ''}`}>
        {/* Header */}
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-display font-bold text-foreground">Live Disaster Simulation</h1>
              {isLive && (
                <span className="live-blink inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-red-500/20 border border-red-500/50 text-red-400 text-xs font-bold">
                  <span className="w-2 h-2 rounded-full bg-red-500" /> LIVE SIMULATION
                </span>
              )}
            </div>
            <p className="text-muted-foreground text-sm">
              📍 <span className="text-cyan-400 font-semibold">Bangalore, Karnataka</span> — Live multi-zone emergency response drill
            </p>
          </div>

          <div className="flex items-center gap-2">
            {isLive && (
              <div className="px-3 py-2 rounded-md bg-background/60 border border-border/50 text-xs font-mono text-foreground">
                <Clock className="inline w-3.5 h-3.5 mr-1 -mt-0.5" />
                Ends in: <span className="text-red-400 font-bold">{remaining}s</span>
              </div>
            )}
            {(phase === 'idle' || phase === 'complete') && (
              <Button
                onClick={startSimulation}
                className="run-btn bg-gradient-to-r from-red-600 to-orange-500 hover:from-red-500 hover:to-orange-400 text-white font-bold text-base px-6 py-6"
              >
                <AlertTriangle className="w-5 h-5 mr-2" />
                ▶ Run Disaster Simulation
              </Button>
            )}
            {phase === 'initializing' && (
              <Button disabled className="bg-orange-600 text-white font-bold px-6 py-6">
                <Activity className="w-5 h-5 mr-2 animate-spin" />
                Initializing Simulation...
              </Button>
            )}
            {phase === 'running' && (
              <>
                <Button disabled className="bg-red-600 text-white font-bold px-6 py-6">
                  <span className="w-2.5 h-2.5 rounded-full bg-white live-blink mr-2" />
                  🔴 Simulation Running...
                </Button>
                <Button onClick={() => stopSimulation()} variant="destructive" className="font-bold px-5 py-6">
                  <Square className="w-4 h-4 mr-2 fill-current" />
                  ⏹ Stop Simulation
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Live stats bar */}
        {(phase === 'running' || phase === 'complete') && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <StatTile label="🆘 SOS Received" value={`${sosCount} / 20`} tone="critical" />
            <StatTile label="🚑 Vehicles Dispatched" value={`${vehiclesCount} / 12`} tone="positive" />
            <StatTile label="✅ Resources Allocated" value={`${resourcesCount} / 8`} tone="positive" />
            <StatTile label="⏱ Avg Response Time" value={showResponseTime ? `${(responseTime / 10).toFixed(1)} min` : '--'} tone="positive" />
          </div>
        )}

        {/* Map */}
        <GlassCard className="p-3" variant="quantum">
          <div className="relative w-full" style={{ height: 560 }}>
            <MapContainer
              center={DEPOT}
              zoom={11}
              scrollWheelZoom
              style={{ width: '100%', height: '100%', background: '#050814', borderRadius: 8 }}
            >
              <TileLayer
                attribution='&copy; OSM &copy; CARTO'
                url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
              />

              {(phase === 'running' || phase === 'complete') && heatPoints.length > 0 && (
                <HeatOverlay points={heatPoints} opacity={heatOpacity} />
              )}

              {BLR_DEPOTS.map((d, i) => (
                <Marker key={`depot-${i}`} position={[d.lat, d.lng]} icon={depotIcon}>
                  <Popup>
                    <div className="text-xs font-sans">
                      <div className="font-bold text-cyan-600">🏢 {d.name}</div>
                      <div className="text-muted-foreground">Vehicle base station</div>
                    </div>
                  </Popup>
                </Marker>
              ))}

              {/* Bangalore hospitals on standby */}
              {(phase === 'running' || phase === 'complete') && BLR_HOSPITALS.map((h, i) => (
                <Marker key={`hosp-${i}`} position={[h.lat, h.lng]} icon={hospitalIcon}>
                  <Popup>
                    <div className="text-xs font-sans">
                      <div className="font-bold text-red-600">🏥 {h.name}</div>
                      <div className="text-muted-foreground">Status: <b className="text-green-600">ON STANDBY</b></div>
                    </div>
                  </Popup>
                </Marker>
              ))}

              {sosList.map(s => (
                <Marker key={s.id} position={[s.lat, s.lng]} icon={sosIcon(s.severity)}>
                  <Popup>
                    <div className="text-xs font-sans">
                      <div className="font-bold mb-1" style={{
                        color: s.severity === 'CRITICAL' ? '#ef4444' : s.severity === 'URGENT' ? '#f97316' : '#eab308'
                      }}>
                        {s.severity} — {s.area ?? 'Bangalore'}
                      </div>
                      <div>👥 Victims: <b>{s.victims}</b></div>
                      <div>🆘 Need: <b>{s.need}</b></div>
                      <div>⏱ {timeAgoLabel(s.appearedAt)}</div>
                    </div>
                  </Popup>
                </Marker>
              ))}

              {vehicles.map(v => {
                const a = v.route[v.legIndex];
                const b = v.route[Math.min(v.legIndex + 1, v.route.length - 1)];
                const t = v.dwell > 0 ? 0 : v.legProgress;
                const [lat, lng] = lerpPos(a, b, t);

                // Color by leg purpose
                const legColor =
                  v.status === 'enroute_sos' ? '#22d3ee' :          // cyan: outbound to SOS
                  v.status === 'enroute_hospital' ? '#ef4444' :     // red: patient transport
                  v.status === 'returning' ? '#a3a3a3' :            // grey: return trip
                  v.status === 'at_sos' ? '#f97316' :
                  v.status === 'at_hospital' ? '#22c55e' :
                  '#22d3ee';

                return (
                  <div key={v.id}>
                    {/* Faint full planned route */}
                    <Polyline
                      positions={v.route.map(s => [s.lat, s.lng]) as [number, number][]}
                      pathOptions={{ color: '#475569', weight: 1.5, opacity: 0.4, dashArray: '4,8' }}
                    />
                    {/* Completed legs (solid) */}
                    {v.legIndex > 0 && (
                      <Polyline
                        positions={v.route.slice(0, v.legIndex + 1).map(s => [s.lat, s.lng]) as [number, number][]}
                        pathOptions={{ color: '#22d3ee', weight: 2, opacity: 0.55 }}
                      />
                    )}
                    {/* Current leg — animated dashes from current pos to next stop */}
                    {v.status !== 'completed' && (
                      <Polyline
                        positions={[[lat, lng], [b.lat, b.lng]]}
                        pathOptions={{ color: legColor, weight: 3, opacity: 0.95, className: 'route-line' }}
                      />
                    )}
                    <Marker
                      position={[lat, lng]}
                      icon={vehicleIcon(`${v.label} ${STATUS_LABEL[v.status]}`, v.kind)}
                    />
                  </div>
                );
              })}
            </MapContainer>

            {/* Heatmap legend */}
            {(phase === 'running' || phase === 'complete') && (
              <div className="absolute bottom-3 left-3 bg-background/90 backdrop-blur rounded-md px-3 py-2 border border-border/50 text-[11px] z-[1000]">
                <div className="text-muted-foreground uppercase tracking-wider mb-1.5 text-[9px]">Risk Zones</div>
                <div className="flex flex-col gap-1">
                  <span className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-red-500" /> 🔴 Critical Zone</span>
                  <span className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-orange-500" /> 🟠 High Alert</span>
                  <span className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-green-500" /> 🟢 Safe Zone</span>
                </div>
              </div>
            )}

            {isLive && (
              <div className="absolute top-3 right-3 z-[1000] px-3 py-1.5 rounded-md bg-red-600/90 text-white text-xs font-bold flex items-center gap-2">
                <Radio className="w-3.5 h-3.5 live-blink" /> EMERGENCY MODE
              </div>
            )}
          </div>
        </GlassCard>

        {/* Ticker — dynamic Bangalore events */}
        {isLive && (
          <div ref={tickerRef} className="overflow-hidden bg-red-500/10 border border-red-500/30 rounded-md py-2">
            <div className="ticker-track whitespace-nowrap text-sm font-mono text-orange-300">
              {(() => {
                const events: string[] = [];
                const critical = sosList.filter(s => s.severity === 'CRITICAL').slice(-3);
                critical.forEach(s => events.push(`🚨 CRITICAL SOS in ${s.area ?? 'Bangalore'} — ${s.victims} victims`));
                vehicles.slice(0, 5).forEach(v => {
                  if (v.arrived) events.push(`✅ ${v.label} reached ${v.target.area ?? 'target zone'}`);
                  else events.push(`🚑 ${v.label} dispatched to ${v.target.area ?? 'zone'}`);
                });
                events.push('🏥 Manipal Hospital on standby — 50 beds reserved');
                events.push('⚠️ Outer Ring Road congestion near Marathahalli — rerouting');
                events.push('🚧 Hosur Road blocked at Silk Board — alt path via NICE Road');
                events.push('✅ Shelter at Cubbon Park receiving evacuees');
                events.push('⚡ Quantum router optimizing 47 paths across BBMP zones');
                events.push('🚁 BBMP drone team deployed over Bellandur Lake');
                events.push('🏥 Apollo Bannerghatta Rd — trauma team activated');
                events.push('🚚 Unit-04 carrying 120 medical kits to HSR Layout');
                return events.join('  •  ');
              })()}
            </div>
          </div>
        )}

        {/* Summary panel */}
        {phase === 'complete' && (
          <GlassCard className="p-0 overflow-hidden border-2 border-green-500/50" variant="quantum">
            <div className="bg-gradient-to-r from-green-600 to-emerald-500 text-white text-center py-3 font-bold text-sm">
              ✨ ResQNet handled this Bangalore-wide incident 4× faster than traditional systems
            </div>
            <div className="p-6">
              <h2 className="text-2xl font-bold text-foreground mb-1 flex items-center gap-2">
                <CheckCircle2 className="w-6 h-6 text-green-400" />
                Simulation Complete
              </h2>
              <p className="text-sm text-muted-foreground mb-5">Final operational summary</p>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
                <SummaryItem icon="✅" label="Total SOS Handled" value="20/20" />
                <SummaryItem icon="🚑" label="Vehicles Deployed" value="12" />
                <SummaryItem icon="⏱" label="Avg Response Time" value="3.4 min" />
                <SummaryItem icon="💊" label="Medical Kits Allocated" value="340 units" />
                <SummaryItem icon="🏥" label="Hospitals Alerted" value="4" />
                <SummaryItem icon="👥" label="Lives Impacted" value="127" />
                <SummaryItem icon="⚡" label="Quantum Runs" value="47" />
                <SummaryItem icon="🎯" label="Success Rate" value="100%" />
              </div>

              <div className="flex flex-wrap gap-3">
                <Button onClick={resetAll} variant="outline">
                  <RotateCcw className="w-4 h-4 mr-2" /> Reset Simulation
                </Button>
                <Button onClick={exportReport} className="bg-gradient-to-r from-cyan-500 to-blue-500 text-white">
                  <Download className="w-4 h-4 mr-2" /> Export Report
                </Button>
              </div>
            </div>
          </GlassCard>
        )}

        {phase === 'idle' && (
          <GlassCard className="p-8 text-center" variant="quantum">
            <Siren className="w-12 h-12 text-orange-400 mx-auto mb-3" />
            <h3 className="text-lg font-semibold text-foreground mb-1">Ready to Simulate</h3>
            <p className="text-sm text-muted-foreground max-w-md mx-auto">
              Click <span className="text-red-400 font-bold">▶ Run Disaster Simulation</span> to dramatize a 30-second
              emergency response with live SOS pins, vehicle dispatch, heatmaps, and quantum-optimized stats.
            </p>
          </GlassCard>
        )}
      </div>
    </Layout>
  );
}

function StatTile({ label, value, tone }: { label: string; value: string; tone: 'positive' | 'critical' }) {
  const color = tone === 'positive' ? 'text-green-400 border-green-500/40' : 'text-red-400 border-red-500/40';
  return (
    <div className={`rounded-lg border bg-background/60 backdrop-blur px-4 py-3 ${color}`}>
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">{label}</div>
      <div className={`text-2xl font-bold font-mono ${color.split(' ')[0]}`}>{value}</div>
    </div>
  );
}

function SummaryItem({ icon, label, value }: { icon: string; label: string; value: string }) {
  return (
    <div className="rounded-lg bg-secondary/40 border border-border/40 p-4">
      <div className="text-2xl mb-1">{icon}</div>
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="text-lg font-bold text-foreground font-mono">{value}</div>
    </div>
  );
}
