import { GoogleGenAI, type GenerateContentParameters } from "@google/genai";
import { loadEnv } from "./env-loader.server.js";
import { getAiKey } from "./ai-keys.server.js";

loadEnv();

// Prioridade de modelos ativos e econômicos (evita modelos descontinuados como 1.5/2.0).
export const FREE_TIER_OPTIMAL_MODELS = [
  "gemini-helium",
  "gemini-3.5-flash-lite",
  "gemini-2.5-flash",
] as const;

// Registro em memória de modelos descontinuados ou temporariamente em cooldown
const deprecatedOrUnavailableModels = new Set<string>();
const modelCooldowns = new Map<string, number>();

function cleanApiKey(val: string | undefined | null): string | null {
  if (!val) return null;
  let cleaned = val.trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1);
  }
  cleaned = cleaned.trim();
  if (
    !cleaned ||
    cleaned === "undefined" ||
    cleaned === "null" ||
    cleaned === '""' ||
    cleaned === "''"
  ) {
    return null;
  }
  return cleaned;
}

export function isGeminiAuthError(err: unknown): boolean {
  const errMsg = String((err as any)?.message || err || "");
  const status = (err as any)?.status;
  return (
    status === 401 ||
    status === 403 ||
    errMsg.includes("401") ||
    errMsg.includes("403") ||
    errMsg.includes("UNAUTHENTICATED") ||
    errMsg.includes("ACCESS_TOKEN_TYPE_UNSUPPORTED") ||
    errMsg.includes("API_KEY_INVALID") ||
    errMsg.includes("API key not valid") ||
    errMsg.includes("PERMISSION_DENIED")
  );
}

export async function getCleanGeminiApiKey(): Promise<string> {
  // Segredo da tabela privada (service-role) ou ambiente do servidor.
  const apiKey = cleanApiKey(await getAiKey("GEMINI_API_KEY"));

  if (!apiKey) {
    throw new Error(
      "Chave GEMINI_API_KEY não configurada. Defina-a em private.ai_provider_keys ou nas variáveis de ambiente do servidor.",
    );
  }
  return apiKey;
}

export function getOptimalGeminiModels(): string[] {
  const now = Date.now();
  const available = FREE_TIER_OPTIMAL_MODELS.filter((model) => {
    if (deprecatedOrUnavailableModels.has(model)) return false;
    const cooldownUntil = modelCooldowns.get(model);
    if (cooldownUntil && now < cooldownUntil) return false;
    return true;
  });

  if (available.length === 0) {
    modelCooldowns.clear();
    return [...FREE_TIER_OPTIMAL_MODELS];
  }

  return available;
}

export interface SmartGeminiCallParams {
  contents: GenerateContentParameters["contents"];
  systemInstruction?: string;
  responseMimeType?: string;
  responseSchema?: unknown;
  maxOutputTokens?: number;
  temperature?: number;
}

function normalizeInteractionInput(contents: GenerateContentParameters["contents"]): unknown {
  if (typeof contents === "string") return contents;
  if (!Array.isArray(contents)) return contents;

  // Turno único do utilizador -> array simples de blocos de conteúdo
  if (contents.length === 1) {
    const only: any = contents[0];
    if (typeof only === "string") return only;
    const parts = Array.isArray(only?.parts) ? only.parts : [];
    if (parts.length > 0) {
      return parts.flatMap((p: any) => {
        if (typeof p === "string") return [{ type: "text", text: p }];
        if (p?.text) return [{ type: "text", text: String(p.text) }];
        if (p?.inlineData?.data) {
          return [
            {
              type: "image",
              mime_type: String(p.inlineData.mimeType || "image/jpeg"),
              data: String(p.inlineData.data),
            },
          ];
        }
        return [];
      });
    }
  }

  // Histórico multi-turno -> steps tipados para Interactions API
  const steps: any[] = [];
  for (const item of contents as any[]) {
    if (typeof item === "string") {
      steps.push({ type: "user_input", content: [{ type: "text", text: item }] });
      continue;
    }
    const role = item?.role === "model" || item?.role === "assistant" ? "model_output" : "user_input";
    const blocks = (Array.isArray(item?.parts) ? item.parts : []).flatMap((p: any) => {
      if (typeof p === "string") return [{ type: "text", text: p }];
      if (p?.text) return [{ type: "text", text: String(p.text) }];
      if (p?.inlineData?.data) {
        return [
          {
            type: "image",
            mime_type: String(p.inlineData.mimeType || "image/jpeg"),
            data: String(p.inlineData.data),
          },
        ];
      }
      return [];
    });
    if (blocks.length > 0) {
      steps.push({ type: role, content: blocks });
    }
  }
  return steps;
}

/**
 * Executa uma chamada à API do Gemini via Interactions API com failover automático
 * em caso de descontinuação (404) ou cota momentânea (429), e falha rápida em
 * erros de autenticação/chave (401/403) para evitar chamadas repetidas.
 */
export async function generateContentWithOptimalModel(
  params: SmartGeminiCallParams,
  preferredModel?: string,
) {
  const apiKey = await getCleanGeminiApiKey();
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });

  const modelsList = preferredModel
    ? [preferredModel, ...getOptimalGeminiModels().filter((m) => m !== preferredModel)]
    : getOptimalGeminiModels();

  const input = normalizeInteractionInput(params.contents);
  const responseFormat =
    params.responseMimeType === "application/json"
      ? {
          type: "text" as const,
          mime_type: "application/json" as const,
          ...(params.responseSchema ? { schema: params.responseSchema as any } : {}),
        }
      : undefined;

  let lastError: any = null;

  for (const model of modelsList) {
    try {
      console.log(`[Gemini Smart Client] Testando requisição com o modelo: ${model}`);

      const interaction = await (ai.interactions as any).create({
        model,
        input,
        store: false,
        ...(params.systemInstruction ? { system_instruction: params.systemInstruction } : {}),
        ...(responseFormat ? { response_format: responseFormat } : {}),
      });

      const text = interaction?.output_text ?? "";
      if (!text) {
        throw new Error("Resposta vazia do modelo Gemini.");
      }

      console.log(`[Gemini Smart Client] Sucesso com o modelo: ${model}`);
      return { response: { text }, modelUsed: model };
    } catch (err: any) {
      lastError = err;
      const errMsg = String(err?.message || err);

      // Erro de chave/autenticação é global: aborta o ciclo imediatamente
      // em vez de repetir a chamada em todos os modelos.
      if (isGeminiAuthError(err)) {
        console.warn(
          `[Gemini Smart Client] Falha de autenticação na chave GEMINI_API_KEY (401/403). Abortando tentativas nos restantes modelos.`,
        );
        throw new Error(
          "API_KEY_INVALID: A chave GEMINI_API_KEY não é válida ou não está configurada corretamente no servidor.",
        );
      }

      const isDeprecated =
        errMsg.includes("404") ||
        errMsg.includes("no longer available") ||
        errMsg.includes("NOT_FOUND") ||
        errMsg.includes("deprecated");
      const isQuotaExceeded =
        errMsg.includes("429") ||
        errMsg.includes("RESOURCE_EXHAUSTED") ||
        errMsg.includes("quota") ||
        errMsg.includes("rate limit");

      if (isDeprecated) {
        console.warn(
          `[Gemini Smart Client] Modelo ${model} indisponível (404). Desativando e pulando para o próximo...`,
        );
        deprecatedOrUnavailableModels.add(model);
      } else if (isQuotaExceeded) {
        console.warn(
          `[Gemini Smart Client] Cota atingida no modelo ${model}. Aplicando cooldown de 60s...`,
        );
        modelCooldowns.set(model, Date.now() + 60 * 1000);
      } else {
        console.warn(`[Gemini Smart Client] Erro com o modelo ${model}:`, errMsg.slice(0, 220));
      }
    }
  }

  throw (
    lastError ||
    new Error(
      "Não foi possível obter resposta dos modelos disponíveis da API Gemini. Tente novamente em alguns instantes.",
    )
  );
}
