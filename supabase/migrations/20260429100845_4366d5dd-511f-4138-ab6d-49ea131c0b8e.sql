-- Enable pg_net for HTTP calls from Postgres
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- Trigger function: notify on new SOS
CREATE OR REPLACE FUNCTION public.notify_sos_push()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  fn_url TEXT;
  service_key TEXT;
  body JSONB;
  loc JSONB;
  loc_text TEXT;
  user_ids UUID[];
BEGIN
  -- Read project-specific settings (set via ALTER DATABASE ... SET app.* = ...)
  fn_url := current_setting('app.push_fn_url', true);
  service_key := current_setting('app.service_role_key', true);

  IF fn_url IS NULL OR service_key IS NULL THEN
    RAISE WARNING 'notify_sos_push: app.push_fn_url or app.service_role_key not set';
    RETURN NEW;
  END IF;

  loc := NEW.location;
  loc_text := COALESCE(
    loc->>'address',
    CONCAT(loc->>'lat', ', ', loc->>'lng'),
    'unknown location'
  );

  -- Targets: assigned volunteer (if present) + all admins + operators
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
    url := fn_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || service_key
    ),
    body := body
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_sos_push ON public.sos_requests;
CREATE TRIGGER trg_notify_sos_push
AFTER INSERT ON public.sos_requests
FOR EACH ROW
EXECUTE FUNCTION public.notify_sos_push();