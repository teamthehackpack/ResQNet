const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

Deno.serve((req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const config = {
    apiKey: Deno.env.get("FIREBASE_API_KEY"),
    authDomain: Deno.env.get("FIREBASE_AUTH_DOMAIN"),
    projectId: Deno.env.get("FIREBASE_PROJECT_ID"),
    storageBucket: Deno.env.get("FIREBASE_STORAGE_BUCKET"),
    messagingSenderId: Deno.env.get("FIREBASE_MESSAGING_SENDER_ID"),
    appId: Deno.env.get("FIREBASE_APP_ID"),
    vapidKey: Deno.env.get("FIREBASE_VAPID_KEY"),
  };

  const missing = Object.entries(config)
    .filter(([_, v]) => !v)
    .map(([k]) => k);
  if (missing.length) {
    return new Response(
      JSON.stringify({ error: `Missing Firebase env vars: ${missing.join(", ")}` }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  return new Response(JSON.stringify(config), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
    status: 200,
  });
});
