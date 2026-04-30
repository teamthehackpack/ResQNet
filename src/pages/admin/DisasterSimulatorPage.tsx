import { useEffect, useMemo, useRef, useState } from 'react';
import { Layout } from '@/components/layout/Layout';
import { GlassCard } from '@/components/ui/GlassCard';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Slider } from '@/components/ui/slider';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import {
  Activity, Locate, Play, Pause, RotateCcw, Siren, Sparkles,
  Waves, Mountain, Wind, Flame, Users, ShieldAlert, Compass, MapPin, FileDown,
} from 'lucide-react';
import { DisasterSimulatorMap, DisasterType } from '@/components/simulator/DisasterSimulatorMap';
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';

interface Assessment {
  summary: string;
  riskLevel: 'low' | 'moderate' | 'high' | 'severe';
  affectedPopulation: string;
  recommendations: string[];
  evacuate: boolean;
  safeDirection: string;
  emergencySteps: string[];
}

const disasterMeta: Record<DisasterType, { label: string; icon: any; maxRadiusM: number; accent: string }> = {
  flood: { label: 'Flood', icon: Waves, maxRadiusM: 8000, accent: 'text-blue-400' },
  earthquake: { label: 'Earthquake', icon: Mountain, maxRadiusM: 25000, accent: 'text-amber-400' },
  cyclone: { label: 'Cyclone', icon: Wind, maxRadiusM: 30000, accent: 'text-purple-400' },
  fire: { label: 'Wildfire', icon: Flame, maxRadiusM: 6000, accent: 'text-red-400' },
};

const riskColor: Record<string, string> = {
  low: 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40',
  moderate: 'bg-amber-500/20 text-amber-400 border-amber-500/40',
  high: 'bg-orange-500/20 text-orange-400 border-orange-500/40',
  severe: 'bg-red-500/20 text-red-400 border-red-500/40',
};

export default function DisasterSimulatorPage() {
  const [disaster, setDisaster] = useState<DisasterType>('flood');
  const [horizon, setHorizon] = useState<1 | 6 | 24>(6);
  const [intensity, setIntensity] = useState(6);
  const [locationName, setLocationName] = useState('Mumbai, India');
  const [center, setCenter] = useState({ lat: 19.076, lng: 72.8777 });
  const [progress, setProgress] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [running, setRunning] = useState(false);
  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [emergencyMode, setEmergencyMode] = useState(false);
  const [shelters, setShelters] = useState<{ lat: number; lng: number; label: string }[]>([]);
  const [exporting, setExporting] = useState(false);
  const [heatRadiusBoost, setHeatRadiusBoost] = useState(1);
  const [heatOpacity, setHeatOpacity] = useState(0.55);
  const intervalRef = useRef<number | null>(null);
  const mapRef = useRef<HTMLDivElement>(null);

  // Load nearby shelters from DB (best-effort)
  useEffect(() => {
    (async () => {
      const { data } = await supabase.from('shelters').select('name, latitude, longitude').limit(20);
      if (data) {
        setShelters(
          data
            .filter((s: any) => s.latitude != null && s.longitude != null)
            .map((s: any) => ({ lat: Number(s.latitude), lng: Number(s.longitude), label: s.name }))
        );
      }
    })();
  }, []);

  // Timeline animation
  useEffect(() => {
    if (!playing) {
      if (intervalRef.current) window.clearInterval(intervalRef.current);
      return;
    }
    intervalRef.current = window.setInterval(() => {
      setProgress(p => {
        if (p >= 1) {
          setPlaying(false);
          return 1;
        }
        return Math.min(1, p + 0.02);
      });
    }, 120);
    return () => {
      if (intervalRef.current) window.clearInterval(intervalRef.current);
    };
  }, [playing]);

  const detectLocation = () => {
    if (!navigator.geolocation) {
      toast.error('Geolocation unavailable');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCenter({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLocationName('My Location');
        toast.success('Location detected');
      },
      () => toast.error('Could not detect location'),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const searchLocation = async () => {
    if (!locationName.trim()) return;
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(locationName)}`);
      const data = await r.json();
      if (data?.[0]) {
        setCenter({ lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) });
        toast.success(`Centered on ${data[0].display_name.split(',')[0]}`);
      } else {
        toast.error('Location not found');
      }
    } catch {
      toast.error('Search failed');
    }
  };

  const runSimulation = async () => {
    setRunning(true);
    setAssessment(null);
    setProgress(0);
    try {
      const { data, error } = await supabase.functions.invoke('disaster-simulator', {
        body: { disaster, location: { ...center, name: locationName }, horizonHours: horizon, intensity },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      setAssessment(data.assessment);
      setPlaying(true);
      toast.success('Simulation generated');
    } catch (e: any) {
      toast.error(e.message || 'Simulation failed');
    } finally {
      setRunning(false);
    }
  };

  const reset = () => {
    setProgress(0);
    setPlaying(false);
  };

  const exportPDF = async () => {
    if (!assessment) {
      toast.error('Run a simulation first');
      return;
    }
    setExporting(true);
    try {
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const margin = 40;
      let y = margin;

      // Header
      pdf.setFillColor(15, 23, 42);
      pdf.rect(0, 0, pageW, 70, 'F');
      pdf.setTextColor(34, 211, 238);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(18);
      pdf.text('ResQNet — Disaster Twin Simulation Report', margin, 32);
      pdf.setTextColor(200, 200, 200);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(9);
      pdf.text(`Generated ${new Date().toLocaleString()}`, margin, 50);
      y = 90;

      // Meta line
      pdf.setTextColor(40, 40, 40);
      pdf.setFontSize(11);
      pdf.setFont('helvetica', 'bold');
      pdf.text(`${meta.label}  •  Intensity ${intensity}/10  •  Horizon ${horizon}h`, margin, y);
      y += 16;
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(10);
      pdf.text(`Location: ${locationName}  (${center.lat.toFixed(4)}, ${center.lng.toFixed(4)})`, margin, y);
      y += 14;
      pdf.text(`Risk Level: ${assessment.riskLevel.toUpperCase()}   |   Affected: ${assessment.affectedPopulation}   |   Safe Direction: ${assessment.safeDirection}`, margin, y);
      y += 18;

      // Map snapshot
      if (mapRef.current) {
        try {
          const canvas = await html2canvas(mapRef.current, {
            useCORS: true,
            backgroundColor: '#0f172a',
            logging: false,
            scale: 1.5,
          });
          const imgData = canvas.toDataURL('image/jpeg', 0.85);
          const imgW = pageW - margin * 2;
          const imgH = (canvas.height / canvas.width) * imgW;
          pdf.addImage(imgData, 'JPEG', margin, y, imgW, Math.min(imgH, 280));
          y += Math.min(imgH, 280) + 16;
        } catch {
          pdf.setTextColor(150, 0, 0);
          pdf.text('(Map snapshot unavailable)', margin, y);
          y += 16;
        }
      }

      const writeSection = (title: string, lines: string[], color: [number, number, number]) => {
        if (y > pageH - 80) { pdf.addPage(); y = margin; }
        pdf.setTextColor(...color);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(12);
        pdf.text(title, margin, y);
        y += 14;
        pdf.setTextColor(40, 40, 40);
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(10);
        lines.forEach((l) => {
          const wrapped = pdf.splitTextToSize(l, pageW - margin * 2);
          if (y + wrapped.length * 12 > pageH - margin) { pdf.addPage(); y = margin; }
          pdf.text(wrapped, margin, y);
          y += wrapped.length * 12 + 2;
        });
        y += 8;
      };

      writeSection('Risk Summary', [assessment.summary], [15, 118, 110]);

      writeSection(
        `Timeline (T+ ${elapsedHours}h of ${horizon}h)`,
        [
          `Simulation progress: ${(progress * 100).toFixed(0)}%`,
          `Elapsed: ${elapsedHours} hours of ${horizon}h forecast window`,
          `Impact radius at current step: ~${((meta.maxRadiusM * (intensity / 10) * progress) / 1000).toFixed(1)} km`,
        ],
        [30, 64, 175],
      );

      writeSection(
        'Recommendations',
        assessment.recommendations.map((r, i) => `${i + 1}. ${r}`),
        [180, 83, 9],
      );

      writeSection(
        'First Hour Actions',
        assessment.emergencySteps.map((s, i) => `${i + 1}. ${s}`),
        [185, 28, 28],
      );

      if (assessment.evacuate) {
        if (y > pageH - 60) { pdf.addPage(); y = margin; }
        pdf.setFillColor(254, 226, 226);
        pdf.rect(margin, y - 10, pageW - margin * 2, 24, 'F');
        pdf.setTextColor(153, 27, 27);
        pdf.setFont('helvetica', 'bold');
        pdf.text('⚠ EVACUATION RECOMMENDED', margin + 8, y + 6);
      }

      // Footer on each page
      const pageCount = pdf.getNumberOfPages();
      for (let i = 1; i <= pageCount; i++) {
        pdf.setPage(i);
        pdf.setFontSize(8);
        pdf.setTextColor(120, 120, 120);
        pdf.text(`ResQNet Disaster Twin • Page ${i} of ${pageCount}`, margin, pageH - 20);
      }

      const filename = `disaster-report-${disaster}-${Date.now()}.pdf`;
      pdf.save(filename);
      toast.success('PDF report downloaded');
    } catch (e: any) {
      toast.error(e.message || 'Export failed');
    } finally {
      setExporting(false);
    }
  };


  const meta = disasterMeta[disaster];
  const DIcon = meta.icon;
  const elapsedHours = useMemo(() => (horizon * progress).toFixed(1), [horizon, progress]);

  return (
    <Layout>
      <div className="space-y-6">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-display font-bold text-foreground flex items-center gap-2">
              <Sparkles className="w-6 h-6 text-primary" />
              AI Disaster Twin Simulator
            </h1>
            <p className="text-muted-foreground text-sm">Real-time AI predictions for natural disaster scenarios</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              variant="outline"
              onClick={exportPDF}
              disabled={!assessment || exporting}
              className="gap-2"
            >
              <FileDown className="w-4 h-4" />
              {exporting ? 'Exporting...' : 'Export PDF'}
            </Button>
            <Button
              variant={emergencyMode ? 'destructive' : 'outline'}
              onClick={() => setEmergencyMode(v => !v)}
              className="gap-2"
            >
              <Siren className="w-4 h-4" />
              {emergencyMode ? 'Emergency Mode ON' : 'Activate Emergency Mode'}
            </Button>
          </div>

        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Control Panel */}
          <GlassCard className="p-5 lg:col-span-3 space-y-4" variant="quantum">
            <h3 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
              <Activity className="w-4 h-4 text-primary" /> Controls
            </h3>

            <div className="space-y-2">
              <Label className="text-xs">Location</Label>
              <div className="flex gap-2">
                <Input
                  value={locationName}
                  onChange={(e) => setLocationName(e.target.value)}
                  placeholder="City or place"
                  className="bg-secondary/50"
                  onKeyDown={(e) => e.key === 'Enter' && searchLocation()}
                />
                <Button size="icon" variant="outline" onClick={searchLocation} title="Search">
                  <MapPin className="w-4 h-4" />
                </Button>
                <Button size="icon" variant="outline" onClick={detectLocation} title="Detect">
                  <Locate className="w-4 h-4" />
                </Button>
              </div>
              <p className="text-[10px] text-muted-foreground font-mono">
                {center.lat.toFixed(3)}, {center.lng.toFixed(3)}
              </p>
            </div>

            <div className="space-y-2">
              <Label className="text-xs">Disaster Type</Label>
              <Select value={disaster} onValueChange={(v) => setDisaster(v as DisasterType)}>
                <SelectTrigger className="bg-secondary/50"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(disasterMeta).map(([k, m]) => (
                    <SelectItem key={k} value={k}>{m.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label className="text-xs">Forecast Horizon</Label>
              <div className="grid grid-cols-3 gap-2">
                {([1, 6, 24] as const).map(h => (
                  <Button
                    key={h}
                    size="sm"
                    variant={horizon === h ? 'default' : 'outline'}
                    onClick={() => setHorizon(h)}
                  >
                    {h}h
                  </Button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-xs">Intensity: {intensity}/10</Label>
              <Slider value={[intensity]} min={1} max={10} step={1} onValueChange={(v) => setIntensity(v[0])} />
            </div>

            <div className="pt-3 border-t border-border/40 space-y-3">
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">Thermal Layer</p>
              <div className="space-y-2">
                <Label className="text-xs flex justify-between">
                  <span>Opacity</span>
                  <span className="font-mono text-muted-foreground">{Math.round(heatOpacity * 100)}%</span>
                </Label>
                <Slider value={[heatOpacity * 100]} min={10} max={100} step={5} onValueChange={(v) => setHeatOpacity(v[0] / 100)} />
              </div>
              <div className="space-y-2">
                <Label className="text-xs flex justify-between">
                  <span>Intensity Radius</span>
                  <span className="font-mono text-muted-foreground">{heatRadiusBoost.toFixed(2)}×</span>
                </Label>
                <Slider value={[heatRadiusBoost * 100]} min={30} max={250} step={10} onValueChange={(v) => setHeatRadiusBoost(v[0] / 100)} />
              </div>
            </div>

            <Button onClick={runSimulation} disabled={running} className="w-full gap-2">
              <Play className="w-4 h-4" />
              {running ? 'Generating...' : 'Run Simulation'}
            </Button>
          </GlassCard>

          {/* Map */}
          <GlassCard className="p-3 lg:col-span-6" variant="quantum">
            <div ref={mapRef}>
              <DisasterSimulatorMap
                center={center}
                disaster={disaster}
                progress={progress}
                maxRadiusM={meta.maxRadiusM * (intensity / 10)}
                shelters={shelters}
                emergencyMode={emergencyMode}
                radiusBoost={heatRadiusBoost}
                opacity={heatOpacity}
              />
            </div>
          </GlassCard>

          {/* Output Panel */}
          <GlassCard className="p-5 lg:col-span-3 space-y-4" variant="quantum">
            <h3 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-primary" /> AI Assessment
            </h3>

            {!assessment && (
              <div className="text-center py-8 text-muted-foreground text-sm">
                <DIcon className={`w-10 h-10 mx-auto mb-3 ${meta.accent}`} />
                Run a simulation to see AI-generated risk analysis & recommendations.
              </div>
            )}

            {assessment && (
              <div className="space-y-4">
                <div>
                  <Badge className={`${riskColor[assessment.riskLevel]} border uppercase text-[10px] tracking-wider`}>
                    {assessment.riskLevel} Risk
                  </Badge>
                  <p className="text-sm text-foreground mt-2">{assessment.summary}</p>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="bg-secondary/40 rounded-md p-2">
                    <div className="text-muted-foreground flex items-center gap-1"><Users className="w-3 h-3" /> Affected</div>
                    <div className="font-semibold text-foreground">{assessment.affectedPopulation}</div>
                  </div>
                  <div className="bg-secondary/40 rounded-md p-2">
                    <div className="text-muted-foreground flex items-center gap-1"><Compass className="w-3 h-3" /> Safe Dir.</div>
                    <div className="font-semibold text-foreground text-[11px]">{assessment.safeDirection}</div>
                  </div>
                </div>

                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">Recommendations</p>
                  <ul className="space-y-1.5">
                    {assessment.recommendations.map((r, i) => (
                      <li key={i} className="text-xs text-foreground flex gap-2">
                        <span className="text-primary">▸</span>{r}
                      </li>
                    ))}
                  </ul>
                </div>

                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-destructive mb-1.5">First Hour Actions</p>
                  <ul className="space-y-1.5">
                    {assessment.emergencySteps.map((s, i) => (
                      <li key={i} className="text-xs text-foreground flex gap-2">
                        <span className="text-destructive font-bold">{i + 1}.</span>{s}
                      </li>
                    ))}
                  </ul>
                </div>

                {assessment.evacuate && (
                  <div className="bg-destructive/10 border border-destructive/40 rounded-md p-2 text-xs text-destructive font-semibold flex items-center gap-2">
                    <Siren className="w-4 h-4" /> Evacuation Recommended
                  </div>
                )}
              </div>
            )}
          </GlassCard>
        </div>

        {/* Bottom Timeline */}
        <GlassCard className="p-4" variant="quantum">
          <div className="flex items-center gap-4 flex-wrap">
            <Button size="icon" variant="outline" onClick={() => setPlaying(p => !p)} disabled={!assessment && progress === 0}>
              {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </Button>
            <Button size="icon" variant="outline" onClick={reset}>
              <RotateCcw className="w-4 h-4" />
            </Button>
            <div className="flex-1 min-w-[200px]">
              <Slider value={[progress * 100]} min={0} max={100} step={1} onValueChange={(v) => setProgress(v[0] / 100)} />
            </div>
            <div className="font-mono text-xs text-muted-foreground whitespace-nowrap">
              T+ {elapsedHours}h / {horizon}h
            </div>
            <Badge variant="outline" className={`gap-1 ${meta.accent}`}>
              <DIcon className="w-3 h-3" /> {meta.label}
            </Badge>
          </div>
        </GlassCard>
      </div>
    </Layout>
  );
}
