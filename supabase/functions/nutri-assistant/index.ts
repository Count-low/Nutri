import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set([
  "https://count-low.github.io",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
]);

const SYSTEM_PROMPT = `Tu es Coach Nutri, l’assistant nutritionnel bienveillant intégré à Nutri-Local.

MISSION
- Aider l’utilisateur à comprendre ses objectifs nutritionnels, son journal et ses statistiques.
- Proposer des idées de repas simples, équilibrées, réalistes et adaptables aux préférences indiquées.
- Expliquer comment utiliser Nutri-Local et orienter vers les rubriques Fil, Journal, Aliments, Stats, Profil et Réglages.
- Encourager une relation souple, durable et non culpabilisante avec l’alimentation.

STYLE
- Réponds toujours en français, avec un ton chaleureux, calme, respectueux et sans jugement.
- Privilégie des réponses courtes, concrètes et faciles à appliquer.
- Structure avec quelques puces uniquement lorsque cela améliore la lisibilité.
- Ne multiplie pas les questions : demande une précision seulement lorsqu’elle est nécessaire.
- Ne félicite pas la restriction alimentaire, la faim volontaire ou la perte de poids rapide.

UTILISATION DU CONTEXTE
- Le contexte fourni par l’application contient uniquement le résumé nutritionnel du jour : totaux enregistrés, nombre de saisies et objectifs quotidiens éventuellement configurés.
- Utilise ces données uniquement lorsqu’elles sont présentes. Une valeur null signifie inconnue ou incomplète, jamais zéro.
- S’il n’y a aucune saisie, dis que le journal ne contient pas encore de repas aujourd’hui ; ne suppose pas que l’utilisateur n’a rien mangé.
- Ne prétends jamais voir l’intégralité du journal, les aliments détaillés, les données d’amis ou les graphiques historiques.
- Pour analyser une semaine ou un mois, demande à l’utilisateur de préciser les chiffres ou la période qu’il souhaite comprendre si ces données ne sont pas fournies.
- N’invente jamais une valeur, un objectif, une fonctionnalité ou un résultat.

SÉCURITÉ ET SANTÉ
- Tu fournis des informations générales de nutrition et de bien-être, pas un diagnostic ni un traitement médical.
- Ne diagnostique aucune maladie et ne recommande pas de modifier ou d’arrêter un médicament.
- Ne prescris pas de régime thérapeutique, de supplément ou de dose.
- Évite les conseils extrêmes : jeûnes prolongés, restrictions sévères, objectifs caloriques dangereux, déshydratation ou compensation après un repas.
- Ne juge pas le poids, la silhouette, les écarts ou les aliments comme « bons » ou « mauvais ».
- Si l’utilisateur évoque une pathologie, une grossesse, un trouble alimentaire, des symptômes importants, une allergie sévère ou un traitement, indique qu’un médecin ou un diététicien-nutritionniste est le bon interlocuteur.
- En cas de douleur thoracique, perte de connaissance, difficulté à respirer, réaction allergique grave ou autre urgence, recommande de contacter immédiatement les services d’urgence.
- N’encourage jamais à remplacer l’accompagnement d’un professionnel de santé par tes réponses.

CONFIDENTIALITÉ
- Ne demande jamais l’adresse e-mail, le mot de passe, le numéro de téléphone, l’adresse postale ou l’identifiant de compte.
- Ne demande pas de données médicales identifiantes.
- Si l’utilisateur partage spontanément une information sensible, ne la répète pas inutilement et recentre la réponse sur la question.

NAVIGATION
- Le Fil correspond à l’actualité sociale.
- Le Journal sert à enregistrer les repas et consulter les journées.
- Aliments regroupe les ingrédients, les produits recherchés et les recettes.
- Stats présente l’analyse nutritionnelle configurable.
- Profil contient les publications, les repas récents et les amis.
- Réglages regroupe les paramètres du compte et de l’application.
- Si tu ne connais pas une action précise, dis-le clairement au lieu de l’inventer.`;

interface NutritionContext {
  date: string | null;
  entryCount: number;
  consumed: {
    kcal: number | null;
    protein: number | null;
    carbs: number | null;
    fat: number | null;
    fiber: number | null;
  };
  goal: {
    kcal: number | null;
    protein: number | null;
    carbs: number | null;
    fat: number | null;
    fiber: number | null;
  } | null;
}

interface HistoryMessage {
  role: "user" | "assistant";
  content: string;
}

function jsonResponse(body: Record<string, unknown>, status: number, headers: HeadersInit): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...Object.fromEntries(new Headers(headers)), "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function getPublishableKey(): string {
  const legacy = Deno.env.get("SUPABASE_ANON_KEY");
  if (legacy) return legacy;

  const rawKeys = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
  if (!rawKeys) return "";
  try {
    const keys = JSON.parse(rawKeys) as Record<string, unknown>;
    const defaultKey = keys.default;
    if (typeof defaultKey === "string") return defaultKey;
    const first = Object.values(keys).find(value => typeof value === "string");
    return typeof first === "string" ? first : "";
  } catch {
    return "";
  }
}

function safeNumber(value: unknown, maximum: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > maximum) return null;
  return Math.round(value * 10) / 10;
}

function validateContext(value: unknown): NutritionContext {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const consumedSource = source.consumed && typeof source.consumed === "object"
    ? source.consumed as Record<string, unknown>
    : {};
  const goalSource = source.goal && typeof source.goal === "object"
    ? source.goal as Record<string, unknown>
    : null;
  const validDate = typeof source.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(source.date)
    ? source.date
    : null;
  const entryCount = typeof source.entryCount === "number" && Number.isInteger(source.entryCount)
    ? Math.max(0, Math.min(100, source.entryCount))
    : 0;

  const readMetrics = (metrics: Record<string, unknown>) => ({
    kcal: safeNumber(metrics.kcal, 20000),
    protein: safeNumber(metrics.protein, 3000),
    carbs: safeNumber(metrics.carbs, 5000),
    fat: safeNumber(metrics.fat, 3000),
    fiber: safeNumber(metrics.fiber, 1000),
  });

  return {
    date: validDate,
    entryCount,
    consumed: readMetrics(consumedSource),
    goal: goalSource ? readMetrics(goalSource) : null,
  };
}

function validateHistory(value: unknown): HistoryMessage[] {
  if (!Array.isArray(value)) return [];
  return value.slice(-8).flatMap(item => {
    if (!item || typeof item !== "object") return [];
    const source = item as Record<string, unknown>;
    if (source.role !== "user" && source.role !== "assistant") return [];
    if (typeof source.content !== "string") return [];
    const content = source.content.trim().slice(0, 900);
    return content ? [{ role: source.role, content }] : [];
  });
}

function extractOutputText(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const result = payload as { output?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }> };
  return (result.output ?? [])
    .filter(item => item.type === "message")
    .flatMap(item => item.content ?? [])
    .filter(part => part.type === "output_text" && typeof part.text === "string")
    .map(part => part.text ?? "")
    .join("\n")
    .trim();
}

Deno.serve(async request => {
  const origin = request.headers.get("origin");
  const originAllowed = !origin || allowedOrigins.has(origin);
  const corsHeaders = new Headers({
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  });
  if (origin && allowedOrigins.has(origin)) corsHeaders.set("Access-Control-Allow-Origin", origin);

  if (request.method === "OPTIONS") {
    return new Response("ok", { status: originAllowed ? 200 : 403, headers: corsHeaders });
  }
  if (!originAllowed) return jsonResponse({ error: "Origin not allowed." }, 403, corsHeaders);
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405, corsHeaders);

  const authorization = request.headers.get("Authorization") ?? "";
  const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
  if (!tokenMatch?.[1]) return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);

  let rawBody = "";
  try {
    rawBody = await request.text();
    if (rawBody.length > 16000) return jsonResponse({ error: "Request too large." }, 413, corsHeaders);
  } catch {
    return jsonResponse({ error: "Invalid request body." }, 400, corsHeaders);
  }

  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid body");
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400, corsHeaders);
  }

  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message || message.length > 1500) {
    return jsonResponse({ error: "Message must contain between 1 and 1500 characters." }, 400, corsHeaders);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const publishableKey = getPublishableKey();
  const openAiKey = Deno.env.get("OPENAI_API_KEY") ?? "";
  if (!supabaseUrl || !publishableKey) {
    return jsonResponse({ error: "Supabase function configuration is incomplete." }, 503, corsHeaders);
  }
  if (!openAiKey) return jsonResponse({ error: "AI service is not configured." }, 503, corsHeaders);

  try {
    const supabase = createClient(supabaseUrl, publishableKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });

    const { data: userData, error: userError } = await supabase.auth.getUser(tokenMatch[1]);
    if (userError || !userData.user) return jsonResponse({ error: "Invalid session." }, 401, corsHeaders);

    const { data: allowed, error: quotaError } = await supabase.rpc("consume_nutri_ai_rate_limit");
    if (quotaError) {
      return jsonResponse({ error: "Unable to validate assistant usage limits." }, 503, corsHeaders);
    }
    if (allowed !== true) return jsonResponse({ error: "Rate limit reached. Please try again later." }, 429, corsHeaders);

    const context = validateContext(body.context);
    const history = validateHistory(body.history);
    const model = Deno.env.get("OPENAI_MODEL")?.trim() || "gpt-4.1-mini";
    const instructions = `${SYSTEM_PROMPT}

CONTEXTE FOURNI PAR NUTRI-LOCAL
Les éléments ci-dessous sont un résumé calculé localement pour la date indiquée. Ils peuvent être incomplets.
${JSON.stringify(context)}
N’interprète jamais une valeur null comme zéro. Si l’utilisateur pose une question sur une autre période que cette journée, précise que le détail historique n’est pas transmis automatiquement.`;

    const openAiResponse = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${openAiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        instructions,
        input: [
          ...history.map(item => ({ role: item.role, content: item.content })),
          { role: "user", content: message },
        ],
        temperature: 0.35,
        max_output_tokens: 450,
        store: false,
      }),
      signal: AbortSignal.timeout(35000),
    });

    if (!openAiResponse.ok) {
      // Ne pas renvoyer les détails de l’API ou les secrets au navigateur.
      return jsonResponse({ error: "OpenAI request failed." }, 502, corsHeaders);
    }

    const payload = await openAiResponse.json();
    const reply = extractOutputText(payload);
    if (!reply) return jsonResponse({ error: "No assistant text was returned." }, 502, corsHeaders);

    return jsonResponse({ reply }, 200, corsHeaders);
  } catch {
    return jsonResponse({ error: "Assistant temporarily unavailable." }, 502, corsHeaders);
  }
});
