const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { create, getNumericDate } from "https://deno.land/x/djwt@v3.0.2/mod.ts";

interface PushPayload {
  title: string;
  body: string;
  data?: Record<string, string>;
  user_ids?: string[];
  roles?: ("admin" | "operator" | "volunteer" | "user")[];
}

const PROJECT_ID = Deno.env.get("FIREBASE_PROJECT_ID")!;
const CLIENT_EMAIL = Deno.env.get("FIREBASE_SERVICE_ACCOUNT_CLIENT_EMAIL")!;
const PRIVATE_KEY = (Deno.env.get("FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY") ?? "").replace(/\\n/g, "\n");

async function importPrivateKey(pem: string): Promise<CryptoKey> {
  const pemContents = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, "")
    .replace(/-----END PRIVATE KEY-----/, "")
    .replace(/\s/g, "");
  const binaryDer = Uint8Array.from(atob(pemContents), (c) => c.charCodeAt(0));
  return await crypto.subtle.importKey(
    "pkcs8",
    binaryDer,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

async function getAccessToken(): Promise<string> {
  const key = await importPrivateKey(PRIVATE_KEY);
  const jwt = await create(
    { alg: "RS256", typ: "JWT" },
    {
      iss: CLIENT_EMAIL,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      exp: getNumericDate(3600),
      iat: getNumericDate(0),
    },
    key,
  );

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Token exchange failed: ${JSON.stringify(data)}`);
  return data.access_token;
}

async function sendToToken(accessToken: string, token: string, payload: PushPayload) {
  const res = await fetch(
    `https://fcm.googleapis.com/v1/projects/${PROJECT_ID}/messages:send`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: {
          token,
          notification: { title: payload.title, body: payload.body },
          data: payload.data ?? {},
          webpush: {
            fcm_options: { link: payload.data?.click_url ?? "/" },
          },
        },
      }),
    },
  );
  const text = await res.text();
  return { ok: res.ok, status: res.status, body: text };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const payload = (await req.json()) as PushPayload;
    if (!payload.title || !payload.body) {
      return new Response(JSON.stringify({ error: "title and body required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // Resolve target user ids
    let userIds = payload.user_ids ?? [];
    if (payload.roles?.length) {
      const { data: roleRows, error: roleErr } = await supabase
        .from("user_roles")
        .select("user_id")
        .in("role", payload.roles);
      if (roleErr) throw roleErr;
      userIds = [...new Set([...userIds, ...(roleRows ?? []).map((r) => r.user_id)])];
    }

    if (!userIds.length) {
      return new Response(JSON.stringify({ sent: 0, message: "no targets" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: tokenRows, error: tokErr } = await supabase
      .from("fcm_tokens")
      .select("token, user_id")
      .in("user_id", userIds);
    if (tokErr) throw tokErr;

    if (!tokenRows?.length) {
      return new Response(JSON.stringify({ sent: 0, message: "no devices" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const accessToken = await getAccessToken();
    const results = await Promise.all(
      tokenRows.map((r) => sendToToken(accessToken, r.token, payload)),
    );

    // Clean up invalid tokens
    const invalid: string[] = [];
    results.forEach((res, i) => {
      if (!res.ok && (res.status === 404 || res.status === 400)) {
        invalid.push(tokenRows[i].token);
      }
    });
    if (invalid.length) {
      await supabase.from("fcm_tokens").delete().in("token", invalid);
    }

    return new Response(
      JSON.stringify({
        sent: results.filter((r) => r.ok).length,
        failed: results.filter((r) => !r.ok).length,
        cleaned: invalid.length,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (e) {
    console.error("send-push-notification error", e);
    return new Response(
      JSON.stringify({ error: e instanceof Error ? e.message : String(e) }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
