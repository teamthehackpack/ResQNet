import React, { useState, useEffect, useCallback } from 'react';
import { MapContainer, TileLayer, Marker, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MapPinOff, RefreshCw, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface VolunteerMiniMapProps {
  className?: string;
}

type LocationStatus = 'loading' | 'success' | 'error' | 'denied' | 'unavailable';

const pulsingIcon = L.divIcon({
  className: 'volunteer-pulse-marker',
  html: `<div style="width:20px;height:20px;border-radius:50%;background:#ec4899;border:3px solid #fff;box-shadow:0 0 0 6px rgba(236,72,153,0.3);"></div>`,
  iconSize: [20, 20],
  iconAnchor: [10, 10],
});

function Recenter({ position }: { position: { lat: number; lng: number } }) {
  const map = useMap();
  useEffect(() => {
    map.setView([position.lat, position.lng]);
  }, [position, map]);
  return null;
}

export function VolunteerMiniMap({ className }: VolunteerMiniMapProps) {
  const [currentLocation, setCurrentLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [locationStatus, setLocationStatus] = useState<LocationStatus>('loading');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [retryCount, setRetryCount] = useState(0);

  const fetchLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setLocationStatus('unavailable');
      setErrorMessage('Geolocation is not supported by your browser');
      return;
    }
    setLocationStatus('loading');
    setErrorMessage('');
    navigator.geolocation.getCurrentPosition(
      position => {
        setCurrentLocation({ lat: position.coords.latitude, lng: position.coords.longitude });
        setLocationStatus('success');
      },
      error => {
        switch (error.code) {
          case error.PERMISSION_DENIED:
            setLocationStatus('denied');
            setErrorMessage('Location permission denied. Please allow location access.');
            break;
          case error.POSITION_UNAVAILABLE:
            setLocationStatus('error');
            setErrorMessage('Location unavailable. Check GPS or try again.');
            break;
          case error.TIMEOUT:
            setLocationStatus('error');
            setErrorMessage('Location request timed out. Tap retry.');
            break;
          default:
            setLocationStatus('error');
            setErrorMessage('Unable to fetch location.');
        }
      },
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 30000 }
    );
  }, []);

  useEffect(() => {
    fetchLocation();
  }, [fetchLocation, retryCount]);

  useEffect(() => {
    if (locationStatus !== 'success' || !navigator.geolocation) return;
    const watchId = navigator.geolocation.watchPosition(
      position => {
        setCurrentLocation({ lat: position.coords.latitude, lng: position.coords.longitude });
      },
      err => console.error('watch err', err),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 }
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [locationStatus]);

  if (locationStatus === 'loading') {
    return (
      <div className={`flex flex-col items-center justify-center bg-secondary/30 rounded-lg border border-border/30 ${className}`}>
        <Loader2 className="w-8 h-8 text-primary animate-spin mb-2" />
        <p className="text-sm text-muted-foreground">Fetching your location...</p>
      </div>
    );
  }

  if (locationStatus !== 'success' || !currentLocation) {
    return (
      <div className={`flex flex-col items-center justify-center bg-secondary/30 rounded-lg border border-border/30 p-4 ${className}`}>
        <MapPinOff className="w-8 h-8 text-muted-foreground mb-2" />
        <p className="text-sm text-muted-foreground text-center">
          {locationStatus === 'denied' ? 'Location Access Denied' : 'Location Not Available'}
        </p>
        <p className="text-xs text-muted-foreground text-center mt-1 max-w-[200px]">
          {errorMessage || 'Enable location to see your position'}
        </p>
        {locationStatus !== 'denied' && (
          <Button variant="outline" size="sm" onClick={() => setRetryCount(c => c + 1)} className="mt-3">
            <RefreshCw className="w-3 h-3 mr-1.5" />
            Retry
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className={`relative rounded-lg overflow-hidden border border-border/50 ${className}`}>
      <MapContainer
        center={[currentLocation.lat, currentLocation.lng]}
        zoom={16}
        scrollWheelZoom={false}
        dragging={false}
        zoomControl={false}
        doubleClickZoom={false}
        style={{ width: '100%', height: '100%', background: '#0a0f19' }}
      >
        <TileLayer
          attribution='&copy; OSM &copy; CARTO'
          url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
        />
        <Recenter position={currentLocation} />
        <Marker position={[currentLocation.lat, currentLocation.lng]} icon={pulsingIcon} />
      </MapContainer>

      <div className="absolute bottom-2 left-2 right-2 bg-background/90 backdrop-blur-sm rounded px-2 py-1 text-xs z-[1000]">
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">Your Location</span>
          <span className="font-mono text-foreground">
            {currentLocation.lat.toFixed(5)}, {currentLocation.lng.toFixed(5)}
          </span>
        </div>
      </div>

      <div className="absolute top-2 right-2 flex items-center gap-1.5 bg-background/90 backdrop-blur-sm rounded-full px-2 py-1 z-[1000]">
        <span className="relative flex h-2 w-2">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-success opacity-75"></span>
          <span className="relative inline-flex rounded-full h-2 w-2 bg-success"></span>
        </span>
        <span className="text-xs text-success font-medium">Live</span>
      </div>
    </div>
  );
}
