-- Remove FCM tokens table (Firebase push)
DROP TABLE IF EXISTS public.fcm_tokens CASCADE;

-- Rebuild SOS notify function without Firebase push call
CREATE OR REPLACE FUNCTION public.notify_sos_push()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  -- Firebase push removed; rely on Supabase realtime for SOS alerts.
  RETURN NEW;
END;
$function$;