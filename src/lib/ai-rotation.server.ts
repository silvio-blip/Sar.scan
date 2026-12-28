import { createHash } from "crypto";
import { loadEnv } from "./env-loader.server.js";
import { generateContentWithOptimalModel } from "./gemini-client.server.js";
import { getAiKey } from "./ai-keys.server.js";

loadEnv();

/**
 * Rotação de IA gratuita para scan de imagem (só servidor).
 * Ordem: Mistral → Cloudflare Workers AI → OpenRouter :free → Gemini.
 * Chave em falta = salta para o próximo sem partir. Gemini só entra se
 * GEMINI_API_KEY estiver configurada (plano pago em produção; o free
 * não pode servir utilizadores EEA pelos termos da Google).
 * Chatbot de texto continua no Groq (edge-proxy.server.ts).
 */

function cleanKey(val: string | undefined | null): string | null {
  if (!val) return null;
  let v = val.trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    v = v.slice(1, -1).trim();
  }
  return v && v !== "undefined" && v !== "null" ? v : null;
}

const cooldownUntil = new Map<string, number>();

function isAuthErrorMessage(msg: string): boolean {
  const lower = msg.toLowerCase();
  return (
    lower.includes("api_key_invalid") ||
    lower.includes("api key not valid") ||
    lower.includes("access_token_type_unsupported") ||
    lower.includes("unauthenticated") ||
    lower.includes("permission_denied") ||
    lower.includes("http 401") ||
    lower.includes("http 403")
  );
}

function formatProviderErr(err: unknown): string {
  const e = err as { message?: string; cause?: { message?: string } };
  const base = String(e?.message || err || "");
  const cause = e?.cause?.message ? ` (${e.cause.message})` : "";
  return `${base}${cause}`.replace(/\s+/g, " ").trim().slice(0, 180);
}

// Cache em memória de pratos repetidos (mesma imagem+prompt): poupa cota.
// Em serverless é por instância; foods_basic já guarda alimentos da busca.
const cache = new Map<string, { text: string; provider: string; model: string; at: number }>();
const CACHE_MAX = 200;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export interface VisionCallParams {
  prompt: string;
  systemInstruction?: string;
  mimeType: string;
  /** base64 sem prefixo data: */
  data: string;
  maxTokens?: number;
  /** true (scanner) força JSON; false (chatbot) resposta conversacional livre. */
  json?: boolean;
  /** Histórico textual da conversa (chatbot com imagem). */
  history?: Array<{ role: string; content: string }>;
}

export interface VisionCallResult {
  text: string;
  provider: string;
  model: string;
  cached: boolean;
}

async function openAiCompatibleVision(opts: {
  url: string;
  apiKey: string;
  model: string;
  params: VisionCallParams;
  extraHeaders?: Record<string, string>;
  timeoutMs?: number;
}): Promise<string> {
  const { params } = opts;
  const messages: unknown[] = [];
  if (params.systemInstruction) {
    messages.push({ role: "system", content: params.systemInstruction });
  }
  for (const h of params.history ?? []) {
    if (h.content) messages.push({ role: h.role === "assistant" ? "assistant" : "user", content: h.content });
  }
  messages.push({
    role: "user",
    content: [
      { type: "text", text: params.prompt },
      {
        type: "image_url",
        image_url: { url: `data:${params.mimeType};base64,${params.data}` },
      },
    ],
  });

  const res = await fetch(opts.url, {
    signal: AbortSignal.timeout(opts.timeoutMs ?? 15000),
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${opts.apiKey}`,
      ...opts.extraHeaders,
    },
    body: JSON.stringify({
      model: opts.model,
      messages,
      temperature: params.json === false ? 0.4 : 0.2,
      max_tokens: params.maxTokens ?? 1024,
      ...(params.json === false ? {} : { response_format: { type: "json_object" } }),
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status}: ${errText.slice(0, 300)}`);
  }
  const json = (await res.json()) as any;
  const text = json.choices?.[0]?.message?.content ?? "";
  if (!text) throw new Error("Resposta vazia do fornecedor.");
  return typeof text === "string" ? text : JSON.stringify(text);
}

interface Provider {
  name: string;
  model: () => Promise<string>;
  configured: () => Promise<boolean>;
  call: (params: VisionCallParams) => Promise<string>;
}

const providers: Provider[] = [
  {
    name: "mistral",
    model: async () => (await getAiKey("MISTRAL_VISION_MODEL")) || "mistral-small-latest",
    configured: async () => !!(await getAiKey("MISTRAL_API_KEY")),
    call: async (params) =>
      openAiCompatibleVision({
        url: "https://api.mistral.ai/v1/chat/completions",
        timeoutMs: 12000,
        apiKey: (await getAiKey("MISTRAL_API_KEY"))!,
        model: (await getAiKey("MISTRAL_VISION_MODEL")) || "mistral-small-latest",
        params,
      }),
  },
  {
    name: "cloudflare",
    model: async () =>
      (await getAiKey("CLOUDFLARE_VISION_MODEL")) ||
      "@cf/meta/llama-4-scout-17b-16e-instruct",
    configured: async () =>
      !!(await getAiKey("CLOUDFLARE_API_TOKEN")) &&
      !!(await getAiKey("CLOUDFLARE_ACCOUNT_ID")),
    call: async (params) =>
      openAiCompatibleVision({
        url: `https://api.cloudflare.com/client/v4/accounts/${await getAiKey(
          "CLOUDFLARE_ACCOUNT_ID",
        )}/ai/v1/chat/completions`,
        timeoutMs: 12000,
        apiKey: (await getAiKey("CLOUDFLARE_API_TOKEN"))!,
        model:
          (await getAiKey("CLOUDFLARE_VISION_MODEL")) ||
          "@cf/meta/llama-4-scout-17b-16e-instruct",
        params,
      }),
  },
  {
    name: "openrouter",
    model: async () =>
      (await getAiKey("OPENROUTER_VISION_MODEL")) || "google/gemma-3-27b-it:free",
    configured: async () => !!(await getAiKey("OPENROUTER_API_KEY")),
    call: async (params) =>
      openAiCompatibleVision({
        url: "https://openrouter.ai/api/v1/chat/completions",
        timeoutMs: 15000,
        apiKey: (await getAiKey("OPENROUTER_API_KEY"))!,
        model:
          (await getAiKey("OPENROUTER_VISION_MODEL")) || "google/gemma-3-27b-it:free",
        params,
        extraHeaders: { "X-Title": "Sar Scan" },
      }),
  },
  {
    name: "gemini",
    model: async () => "gemini (rotação interna)",
    configured: async () => !!(await getAiKey("GEMINI_API_KEY")),
    call: async (params) => {
      const { response } = await Promise.race([
        generateContentWithOptimalModel({
        contents: [
          ...(params.history ?? [])
            .filter((h) => h.content)
            .map((h) => ({
              role: h.role === "assistant" ? "model" : "user",
              parts: [{ text: h.content }],
            })),
          {
            role: "user",
            parts: [
              { text: params.prompt },
              { inlineData: { mimeType: params.mimeType, data: params.data } },
            ],
          },
        ],
        systemInstruction: params.systemInstruction,
        responseMimeType: params.json === false ? undefined : "application/json",
        maxOutputTokens: params.maxTokens ?? 1024,
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("gemini timeout 15s")), 15000),
        ),
      ]);
      const text = response.text ?? "";
      if (!text) throw new Error("Resposta vazia do Gemini.");
      return text;
    },
  },
];

/** Chatbot com imagem: mesma rotação de visão, resposta livre (não JSON). */
export async function visionChatCall(params: VisionCallParams): Promise<VisionCallResult> {
  return visionJsonCall({ ...params, json: false });
}

export async function visionJsonCall(params: VisionCallParams): Promise<VisionCallResult> {
  const cacheKey = createHash("sha256")
    .update(params.data)
    .update(params.prompt)
    .update(params.systemInstruction ?? "")
    .digest("hex");
  const useCache = params.json !== false;
  const hit = useCache ? cache.get(cacheKey) : undefined;
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return { text: hit.text, provider: hit.provider, model: hit.model, cached: true };
  }

  const errors: string[] = [];
  const available: Provider[] = [];
  for (const provider of providers) {
    if (!(await provider.configured())) continue;
    const until = cooldownUntil.get(provider.name) ?? 0;
    if (Date.now() < until) {
      errors.push(`${provider.name}: em cooldown`);
      continue;
    }
    available.push(provider);
  }

  const attempt = async (provider: Provider) => {
    try {
      const text = await provider.call(params);
      const modelName = await provider.model();
      console.log(`[AI Rotation] Scan via ${provider.name} (${modelName})`);
      if (useCache && cache.size >= CACHE_MAX) {
        const oldest = cache.keys().next().value;
        if (oldest) cache.delete(oldest);
      }
      if (useCache) cache.set(cacheKey, {
        text,
        provider: provider.name,
        model: modelName,
        at: Date.now(),
      });
      return { text, provider: provider.name, model: modelName, cached: false };
    } catch (err: any) {
      const msg = formatProviderErr(err);
      errors.push(`${provider.name}: ${msg.slice(0, 160)}`);
      if (isAuthErrorMessage(msg)) {
        cooldownUntil.set(provider.name, Date.now() + 5 * 60 * 1000);
      } else if (msg.includes("429") || msg.toLowerCase().includes("rate limit")) {
        cooldownUntil.set(provider.name, Date.now() + 60 * 1000);
      }
      console.warn(`[AI Rotation] ${provider.name} falhou, próximo fornecedor:`, msg);
      throw err;
    }
  };

  if (available.length) {
    // Scan (JSON): hedge — se um fornecedor demorar >7s, arranca o próximo
    // em paralelo e ganha o primeiro a responder. Chat com imagem: sequencial.
    const hedgeMs = params.json === false ? 0 : 7000;
    const attempts = available.map(
      (provider, i) =>
        new Promise<VisionCallResult>((resolve, reject) => {
          setTimeout(() => attempt(provider).then(resolve, reject), i * hedgeMs);
        }),
    );
    try {
      return await Promise.any(attempts);
    } catch {
      // todos falharam: cai para o erro agregado abaixo
    }
  }
  throw new Error(
    errors.length
      ? `Todos os fornecedores de IA falharam (${errors.join(" | ")}). Tente novamente em alguns instantes.`
      : "Nenhum fornecedor de IA configurado. Defina MISTRAL_API_KEY, CLOUDFLARE_API_TOKEN+CLOUDFLARE_ACCOUNT_ID, OPENROUTER_API_KEY ou GEMINI_API_KEY na tabela privada private.ai_provider_keys ou nas variáveis de ambiente do servidor.",
  );
}


/** Texto (chat/busca): Mistral -> Cloudflare -> OpenRouter -> Gemini. */
export async function textCall(params: {
  prompt: string;
  systemInstruction?: string;
  history?: Array<{ role: string; content: string }>;
  maxTokens?: number;
  json?: boolean;
}): Promise<{ text: string; provider: string }> {
  const msgs: any[] = [];
  if (params.systemInstruction) msgs.push({ role: "system", content: params.systemInstruction });
  for (const h of params.history ?? []) {
    if (h.content) msgs.push({ role: h.role === "assistant" ? "assistant" : "user", content: h.content });
  }
  msgs.push({ role: "user", content: params.prompt });

  const provs = [
    {
      name: "groq",
      key: "GROQ_API_KEY" as const,
      url: "https://api.groq.com/openai/v1/chat/completions",
      model: "llama-3.1-8b-instant",
    },
    {
      name: "mistral",
      key: "MISTRAL_API_KEY" as const,
      url: "https://api.mistral.ai/v1/chat/completions",
      model: "mistral-small-latest",
    },
    {
      name: "cloudflare",
      key: "CLOUDFLARE_API_TOKEN" as const,
      url: "",
      model: "@cf/meta/llama-4-scout-17b-16e-instruct",
    },
    {
      name: "openrouter",
      key: "OPENROUTER_API_KEY" as const,
      url: "https://openrouter.ai/api/v1/chat/completions",
      model: "google/gemma-3-27b-it:free",
    },
  ];
  const errors: string[] = [];

  for (const pr of provs) {
    const key = await getAiKey(pr.key);
    if (!key) {
      errors.push(`${pr.name}: sem chave`);
      continue;
    }
    const until = cooldownUntil.get(`text:${pr.name}`) ?? 0;
    if (Date.now() < until) {
      errors.push(`${pr.name}: em cooldown`);
      continue;
    }
    let url = pr.url;
    if (pr.name === "cloudflare") {
      const acc = await getAiKey("CLOUDFLARE_ACCOUNT_ID");
      if (!acc) {
        errors.push("cloudflare: sem account");
        continue;
      }
      url = `https://api.cloudflare.com/client/v4/accounts/${acc}/ai/v1/chat/completions`;
    }
    try {
      const res = await fetch(url, {
        method: "POST",
        signal: AbortSignal.timeout(18000),
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model: pr.model,
          messages: msgs,
          temperature: 0.4,
          max_tokens: params.maxTokens ?? 1024,
          ...(params.json ? { response_format: { type: "json_object" } } : {}),
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const j: any = await res.json();
      const text = j.choices?.[0]?.message?.content ?? "";
      if (!text) throw new Error("resposta vazia");
      console.log(`[AI Rotation] Texto via ${pr.name}`);
      return { text: typeof text === "string" ? text : JSON.stringify(text), provider: pr.name };
    } catch (e: any) {
      const msg = formatProviderErr(e);
      if (isAuthErrorMessage(msg)) {
        cooldownUntil.set(`text:${pr.name}`, Date.now() + 5 * 60 * 1000);
      } else if (msg.includes("429") || msg.toLowerCase().includes("rate limit")) {
        cooldownUntil.set(`text:${pr.name}`, Date.now() + 60 * 1000);
      }
      errors.push(`${pr.name}: ${msg.slice(0, 160)}`);
      console.warn("[AI Rotation] texto", pr.name, "falhou, próximo fornecedor:", msg);
    }
  }

  // Gemini como fallback final se chave existir e não estiver em cooldown de auth
  const geminiCooldown = cooldownUntil.get("text:gemini") ?? 0;
  if (Date.now() < geminiCooldown) {
    errors.push("gemini: em cooldown (chave inválida/não configurada)");
  } else if (await getAiKey("GEMINI_API_KEY")) {
    try {
      const { response } = await generateContentWithOptimalModel({
        contents: [
          ...(params.history ?? [])
            .filter((h) => h.content)
            .map((h) => ({
              role: h.role === "assistant" ? "model" : "user",
              parts: [{ text: h.content }],
            })),
          { role: "user", parts: [{ text: params.prompt }] },
        ],
        systemInstruction: params.systemInstruction,
        responseMimeType: params.json ? "application/json" : undefined,
        maxOutputTokens: params.maxTokens ?? 1024,
      });
      const text = response.text ?? "";
      if (text) {
        console.log("[AI Rotation] Texto via gemini");
        return { text, provider: "gemini" };
      }
      errors.push("gemini: vazio");
    } catch (e: any) {
      const msg = formatProviderErr(e);
      if (isAuthErrorMessage(msg)) {
        cooldownUntil.set("text:gemini", Date.now() + 5 * 60 * 1000);
      }
      errors.push(`gemini: ${msg.slice(0, 160)}`);
    }
  } else {
    errors.push("gemini: sem chave");
  }

  throw new Error(`Todos os fornecedores de IA falharam (${errors.join(" | ")})`);
}
