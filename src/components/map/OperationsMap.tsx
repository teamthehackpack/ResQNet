import React, { useEffect, useMemo, useState, useRef } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Rectangle, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';

interface MapBounds {
  sw_lat: number;
  sw_lng: number;
  ne_lat: number;
  ne_lng: number;
}

interface MarkerData {
  id: string;
  lng: number;
  lat: number;
  type: 'vehicle' | 'shelter' | 'alert' | 'resource' | 'hazard' | 'volunteer';
  label: string;
}

interface VolunteerLocation {
  id: string;
  volunteer_id: string;
  current_location: { lat: number; lng: number } | null;
  status: string;
}

interface OperationsMapProps {
  markers?: MarkerData[];
  center?: { lat: number; lng: number };
  zoom?: number;
  bounds?: MapBounds | null;
  onBoundsChange?: (bounds: MapBounds) => void;
  isAdmin?: boolean;
  showGeofenceBoundary?: boolean;
  showVolunteers?: boolean;
}

const markerColors: Record<string, string> = {
  vehicle: '#00d9ff',
  shelter: '#22c55e',
  alert: '#f59e0b',
  resource: '#a855f7',
  hazard: '#ef4444',
  volunteer: '#ec4899',
};

const markerLabels: Record<string, string> = {
  vehicle: 'Vehicles',
  shelter: 'Shelters',
  alert: 'Alerts',
  resource: 'Resources',
  hazard: 'Q-Vision Hazards',
  volunteer: 'Volunteers',
};

function createColoredIcon(color: string): L.DivIcon {
  return L.divIcon({
    className: 'custom-leaflet-marker',
    html: `<div style="width:18px;height:18px;border-radius:50%;background:${color};border:2px solid #fff;box-shadow:0 0 8px ${color}aa;"></div>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  });
}

function BoundsTracker({ onBoundsChange, enabled }: { onBoundsChange?: (b: MapBounds) => void; enabled: boolean }) {
  const map = useMap();
  useEffect(() => {
    if (!enabled || !onBoundsChange) return;
    const handler = () => {
      const b = map.getBounds();
      onBoundsChange({
        sw_lat: b.getSouth(),
        sw_lng: b.getWest(),
        ne_lat: b.getNorth(),
        ne_lng: b.getEast(),
      });
    };
    map.on('moveend', handler);
    map.on('zoomend', handler);
    return () => {
      map.off('moveend', handler);
      map.off('zoomend', handler);
    };
  }, [map, onBoundsChange, enabled]);
  return null;
}

function FitBounds({ bounds }: { bounds: MapBounds | null | undefined }) {
  const map = useMap();
  const fittedRef = useRef(false);
  useEffect(() => {
    if (!bounds || fittedRef.current) return;
    map.fitBounds([
      [bounds.sw_lat, bounds.sw_lng],
      [bounds.ne_lat, bounds.ne_lng],
    ]);
    fittedRef.current = true;
  }, [bounds, map]);
  return null;
}

export function OperationsMap({
  markers = [],
  center = { lat: 20.5937, lng: 78.9629 },
  zoom = 5,
  bounds,
  onBoundsChange,
  isAdmin = false,
  showGeofenceBoundary = false,
  showVolunteers = true,
}: OperationsMapProps) {
  const [volunteerLocations, setVolunteerLocations] = useState<VolunteerLocation[]>([]);

  useEffect(() => {
    if (!showVolunteers) return;

    const fetchVolunteers = async () => {
      const { data, error } = await supabase
        .from('volunteer_assignments')
        .select('id, volunteer_id, current_location, status')
        .not('current_location', 'is', null)
        .in('status', ['active', 'en_route', 'assigned']);
      if (!error && data) setVolunteerLocations(data as VolunteerLocation[]);
    };
    fetchVolunteers();

    const channel = supabase
      .channel('volunteer-locations')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'volunteer_assignments' },
        (payload) => {
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const newData = payload.new as VolunteerLocation;
            if (newData.current_location && ['active', 'en_route', 'assigned'].includes(newData.status)) {
              setVolunteerLocations(prev => {
                const existing = prev.findIndex(v => v.id === newData.id);
                if (existing >= 0) {
                  const updated = [...prev];
                  updated[existing] = newData;
                  return updated;
                }
                return [...prev, newData];
              });
            } else {
              setVolunteerLocations(prev => prev.filter(v => v.id !== newData.id));
            }
          } else if (payload.eventType === 'DELETE') {
            const oldData = payload.old as { id: string };
            setVolunteerLocations(prev => prev.filter(v => v.id !== oldData.id));
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [showVolunteers]);

  const volunteerMarkers: MarkerData[] = useMemo(
    () =>
      volunteerLocations
        .filter(v => v.current_location?.lat && v.current_location?.lng)
        .map(v => ({
          id: `volunteer-${v.id}`,
          lat: v.current_location!.lat,
          lng: v.current_location!.lng,
          type: 'volunteer' as const,
          label: `Volunteer (${v.status})`,
        })),
    [volunteerLocations]
  );

  const allMarkers = useMemo(() => [...markers, ...volunteerMarkers], [markers, volunteerMarkers]);

  const iconCache = useMemo(() => {
    const cache: Record<string, L.DivIcon> = {};
    Object.entries(markerColors).forEach(([k, c]) => {
      cache[k] = createColoredIcon(c);
    });
    return cache;
  }, []);

  const copyMapsLink = (lat: number, lng: number) => {
    const url = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
    navigator.clipboard.writeText(url).then(() => {
      toast.success('Google Maps link copied!');
    }).catch(() => window.open(url, '_blank'));
  };

  return (
    <div className="relative w-full h-full min-h-[300px]">
      <MapContainer
        center={[center.lat, center.lng]}
        zoom={zoom}
        scrollWheelZoom={true}
        style={{ width: '100%', height: '100%', background: '#0a0f19' }}
        className="rounded-lg"
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a> &copy; <a href="https://carto.com/">CARTO</a>'
          url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
        />

        <FitBounds bounds={bounds} />
        <BoundsTracker onBoundsChange={onBoundsChange} enabled={isAdmin && !!onBoundsChange} />

        {showGeofenceBoundary && bounds && (
          <Rectangle
            bounds={[
              [bounds.sw_lat, bounds.sw_lng],
              [bounds.ne_lat, bounds.ne_lng],
            ]}
            pathOptions={{
              color: '#00d9ff',
              weight: 3,
              opacity: 0.8,
              fillColor: '#00d9ff',
              fillOpacity: 0.1,
              dashArray: '6,6',
            }}
          />
        )}

        {allMarkers.map(marker => (
          <Marker
            key={marker.id}
            position={[marker.lat, marker.lng]}
            icon={iconCache[marker.type] || iconCache.vehicle}
          >
            <Popup>
              <div style={{ minWidth: 160 }}>
                <div style={{ fontWeight: 700, fontSize: 13 }}>{marker.label}</div>
                <div
                  style={{
                    marginTop: 3,
                    textTransform: 'capitalize',
                    color: markerColors[marker.type],
                    fontWeight: 600,
                  }}
                >
                  {marker.type}
                </div>
                <button
                  onClick={() => copyMapsLink(marker.lat, marker.lng)}
                  style={{
                    marginTop: 8,
                    padding: '6px 12px',
                    backgroundColor: '#00d9ff',
                    color: '#0a0f19',
                    border: 'none',
                    borderRadius: 4,
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: 'pointer',
                    width: '100%',
                  }}
                >
                  📋 Copy Google Maps Link
                </button>
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>

      {isAdmin && (
        <div className="absolute top-3 left-3 bg-primary/90 text-primary-foreground text-xs px-2 py-1 rounded z-[1000]">
          Pan/zoom to set operational area
        </div>
      )}

      {showVolunteers && !isAdmin && (
        <div className="absolute top-3 left-3 bg-background/90 backdrop-blur-sm rounded-lg px-3 py-2 border border-border/50 z-[1000] flex items-center gap-2">
          <span
            className="w-3 h-3 rounded-full border-2 border-white animate-pulse"
            style={{ backgroundColor: markerColors.volunteer }}
          />
          <span className="text-xs font-medium text-foreground">
            {volunteerMarkers.length} Volunteer{volunteerMarkers.length !== 1 ? 's' : ''} Online
          </span>
        </div>
      )}

      {allMarkers.length > 0 && (
        <div className="absolute bottom-3 right-3 bg-background/90 backdrop-blur-sm rounded-lg px-3 py-2 border border-border/50 z-[1000]">
          <p className="text-xs font-semibold text-foreground mb-2">Legend</p>
          <div className="space-y-1.5">
            {Object.entries(markerColors).map(([key, color]) => {
              const markersOfType = allMarkers.filter(m => m.type === key);
              const firstMarker = markersOfType[0];
              return (
                <div key={key} className="flex items-center gap-2">
                  <span
                    className="w-3 h-3 rounded-full border-2 border-white flex-shrink-0"
                    style={{ backgroundColor: color }}
                  />
                  <span className="text-xs text-muted-foreground">
                    {markerLabels[key]} {firstMarker ? `(${markersOfType.length})` : ''}
                  </span>
                </div>
              );
            })}
          </div>
          <p className="text-[10px] text-muted-foreground mt-2 pt-1 border-t border-border/50">
            {allMarkers.length} markers
          </p>
        </div>
      )}
    </div>
  );
}
