import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { MapPin, MapPinOff, Loader2, RefreshCw } from 'lucide-react';

interface LocationTrackerProps {
  className?: string;
}

export function LocationTracker({ className }: LocationTrackerProps) {
  const [isConnected, setIsConnected] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [assignmentId, setAssignmentId] = useState<string | null>(null);
  const watchIdRef = useRef<number | null>(null);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  const currentAssignmentRef = useRef<string | null>(null);

  const updateLocation = useCallback(async (position: GeolocationPosition, opts?: { forceNew?: boolean }) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const location = {
      lat: position.coords.latitude,
      lng: position.coords.longitude,
    };

    // If we already have an in-memory assignment for this session, just update it
    if (!opts?.forceNew && currentAssignmentRef.current) {
      await supabase
        .from('volunteer_assignments')
        .update({ current_location: location })
        .eq('id', currentAssignmentRef.current);
      return;
    }

    // Always create a fresh assignment row when starting/reconnecting
    const { data: newAssignment } = await supabase
      .from('volunteer_assignments')
      .insert({
        volunteer_id: user.id,
        status: 'active',
        current_location: location,
        assigned_at: new Date().toISOString(),
      })
      .select('id')
      .single();

    if (newAssignment) {
      currentAssignmentRef.current = newAssignment.id;
      setAssignmentId(newAssignment.id);
    }
  }, []);

  const startTracking = useCallback(async (): Promise<boolean> => {
    if (!navigator.geolocation) {
      toast.error('Geolocation is not supported by your browser');
      return false;
    }

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      toast.error('Please sign in to share your location');
      return false;
    }

    return new Promise<boolean>((resolve) => {
      navigator.geolocation.getCurrentPosition(
        async (position) => {
          // Force a fresh assignment row for this session
          await updateLocation(position, { forceNew: true });

          const watchId = navigator.geolocation.watchPosition(
            (pos) => updateLocation(pos),
            (error) => {
              console.error('Location error:', error);
              toast.error('Failed to get location');
            },
            { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 }
          );

          watchIdRef.current = watchId;
          setIsConnected(true);
          resolve(true);
        },
        (error) => {
          if (error.code === error.PERMISSION_DENIED) {
            toast.error('Location permission denied. Please allow location access.');
          } else {
            toast.error('Failed to get your location');
          }
          resolve(false);
        },
        { enableHighAccuracy: true, timeout: 10000 }
      );
    });
  }, [updateLocation]);

  const stopTracking = useCallback(async () => {
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }

    const idToClose = currentAssignmentRef.current;
    if (idToClose) {
      await supabase
        .from('volunteer_assignments')
        .update({ status: 'idle', current_location: null })
        .eq('id', idToClose);
    }

    currentAssignmentRef.current = null;
    setAssignmentId(null);
    setIsConnected(false);
  }, []);

  const handleConnect = useCallback(async () => {
    setIsConnecting(true);
    const ok = await startTracking();
    setIsConnecting(false);
    if (ok) toast.success('Live location connected! You are now visible on the map.');
  }, [startTracking]);

  const handleDisconnect = useCallback(async () => {
    await stopTracking();
    toast.success('Location disconnected. You are no longer visible on the map.');
  }, [stopTracking]);

  const handleReconnect = useCallback(async () => {
    setIsConnecting(true);
    await stopTracking();
    const ok = await startTracking();
    setIsConnecting(false);
    if (ok) toast.success('Live location refreshed — fresh session started.');
  }, [startTracking, stopTracking]);

  return (
    <div className={`flex flex-wrap gap-2 ${className ?? ''}`}>
      <Button
        variant={isConnected ? 'destructive' : 'default'}
        size="sm"
        onClick={isConnected ? handleDisconnect : handleConnect}
        disabled={isConnecting}
      >
        {isConnecting ? (
          <>
            <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            Working...
          </>
        ) : isConnected ? (
          <>
            <MapPinOff className="h-4 w-4 mr-2" />
            Disconnect
          </>
        ) : (
          <>
            <MapPin className="h-4 w-4 mr-2" />
            Connect Location
          </>
        )}
      </Button>

      <Button
        variant="outline"
        size="sm"
        onClick={handleReconnect}
        disabled={isConnecting}
        title="Stop and restart tracking with a fresh session"
      >
        <RefreshCw className={`h-4 w-4 mr-2 ${isConnecting ? 'animate-spin' : ''}`} />
        Reconnect Live Location
      </Button>
    </div>
  );
}
