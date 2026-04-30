CREATE OR REPLACE FUNCTION public.notify_sos_push()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  body JSONB;
  loc JSONB;
  loc_text TEXT;
  user_ids UUID[];
BEGIN
  loc := NEW.location;
  loc_text := COALESCE(
    loc->>'address',
    CONCAT(loc->>'lat', ', ', loc->>'lng'),
    'unknown location'
  );

  IF NEW.assigned_volunteer_id IS NOT NULL THEN
    user_ids := ARRAY[NEW.assigned_volunteer_id];
  ELSE
    user_ids := ARRAY[]::UUID[];
  END IF;

  body := jsonb_build_object(
    'title', '🚨 New SOS Request',
    'body', 'Distress signal received at ' || loc_text,
    'roles', jsonb_build_array('admin', 'operator'),
    'user_ids', to_jsonb(user_ids),
    'data', jsonb_build_object(
      'sos_id', NEW.id::text,
      'click_url', '/'
    )
  );

  PERFORM extensions.http_post(
    url := 'https://nkxqgcavjyefjwendbly.supabase.co/functions/v1/send-push-notification',
    headers := jsonb_build_object('Content-Type', 'application/json'),
    body := body
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Never block SOS creation if push fails
  RAISE WARNING 'notify_sos_push failed: %', SQLERRM;
  RETURN NEW;
END;
$$;