import { corsHeaders } from "https://esm.sh/@supabase/supabase-js@2.95.0/cors";

interface SimRequest {
  disaster: 'flood' | 'earthquake' | 'cyclone' | 'fire';
  location: { lat: number; lng: number; name?: string };
  horizonHours: number;
  intensity?: number; // 1-10
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const { disaster, location, horizonHours, intensity = 6 } = (await req.json()) as SimRequest;
    const LOVABLE_API_KEY = Deno.env.get('LOVABLE_API_KEY');
    if (!LOVABLE_API_KEY) throw new Error('LOVABLE_API_KEY not set');

    const sys = `You are an expert disaster response analyst. Given a simulated ${disaster} scenario, produce concise, structured emergency guidance for civilians and responders in India. Be specific, actionable, and prioritized.`;

    const user = `Disaster: ${disaster.toUpperCase()}
Epicenter / origin: lat ${location.lat.toFixed(4)}, lng ${location.lng.toFixed(4)} ${location.name ? `(${location.name})` : ''}
Forecast horizon: ${horizonHours} hours
Estimated intensity: ${intensity}/10

Return a JSON object with:
- summary: one-line risk assessment
- riskLevel: "low" | "moderate" | "high" | "severe"
- affectedPopulation: rough estimate (string, e.g. "~12,000")
- recommendations: array of 4-6 short actionable steps (verb-led)
- evacuate: boolean (true if civilians should leave)
- safeDirection: cardinal direction recommendation (e.g. "Move NE, away from low-lying terrain")
- emergencySteps: array of 3 immediate actions for the first hour`;

    const resp = await fetch('https://ai.gateway.lovable.dev/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${LOVABLE_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'google/gemini-2.5-flash',
        messages: [
          { role: 'system', content: sys },
          { role: 'user', content: user },
        ],
        tools: [{
          type: 'function',
          function: {
            name: 'emit_assessment',
            description: 'Return the structured disaster assessment',
            parameters: {
              type: 'object',
              properties: {
                summary: { type: 'string' },
                riskLevel: { type: 'string', enum: ['low', 'moderate', 'high', 'severe'] },
                affectedPopulation: { type: 'string' },
                recommendations: { type: 'array', items: { type: 'string' } },
                evacuate: { type: 'boolean' },
                safeDirection: { type: 'string' },
                emergencySteps: { type: 'array', items: { type: 'string' } },
              },
              required: ['summary', 'riskLevel', 'affectedPopulation', 'recommendations', 'evacuate', 'safeDirection', 'emergencySteps'],
              additionalProperties: false,
            },
          },
        }],
        tool_choice: { type: 'function', function: { name: 'emit_assessment' } },
      }),
    });

    if (resp.status === 429) {
      return new Response(JSON.stringify({ error: 'Rate limited, try again shortly.' }), { status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    if (resp.status === 402) {
      return new Response(JSON.stringify({ error: 'AI credits exhausted. Add funds in Workspace > Usage.' }), { status: 402, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    if (!resp.ok) {
      const txt = await resp.text();
      console.error('Gateway error', resp.status, txt);
      return new Response(JSON.stringify({ error: 'AI gateway error' }), { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    const data = await resp.json();
    const args = data.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments;
    const assessment = args ? JSON.parse(args) : null;
    if (!assessment) throw new Error('No assessment returned');

    return new Response(JSON.stringify({ assessment }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (e) {
    console.error('disaster-simulator error', e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : 'Unknown error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
