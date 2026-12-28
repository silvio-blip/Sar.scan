import {
  supabaseAdmin,
  createSupabaseUserClient,
  hasServiceRoleKey,
} from "../integrations/supabase/client.server.js";
import nodemailer from "nodemailer";
import { randomInt, createHash, timingSafeEqual } from "crypto";

import { loadEnv } from "./env-loader.server.js";
import { visionJsonCall, visionChatCall, textCall } from "./ai-rotation.server.js";
import { getAiKey } from "./ai-keys.server.js";

// Garantir que as variáveis do .env estão carregadas
loadEnv();

type Body = Record<string, unknown> | undefined;

function getAdminSafe(accessToken?: string) {
  try {
    if (hasServiceRoleKey()) return supabaseAdmin;
    if (accessToken) return createSupabaseUserClient(accessToken);
    return null;
  } catch (e) {
    console.error("[Edge] Supabase client not available:", e);
    return null;
  }
}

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

async function getGroqKey() {
  return cleanApiKey(await getAiKey("GROQ_API_KEY"));
}

// Rápido primeiro, máximo 2 modelos: sem fetch à lista de modelos e sem
// tentar modelos enormes em sequência (era a principal espera do chat).
const GROQ_MODELS = ["llama-3.1-8b-instant", "openai/gpt-oss-20b"] as const;

async function groqCall(opts: {
  systemInstruction?: string;
  contents: GeminiContent[];
  maxTokens?: number;
}) {
  const apiKey = await getGroqKey();
  if (!apiKey) throw new Error("Groq API key not configured");

  const messages: Array<{ role: string; content: string }> = [];
  if (opts.systemInstruction) {
    messages.push({ role: "system", content: opts.systemInstruction });
  }

  for (const c of opts.contents) {
    const role = c.role === "model" ? "assistant" : "user";
    let textContent = "";
    for (const part of c.parts) {
      if ("text" in part && part.text) {
        textContent += part.text;
      }
    }
    if (textContent) {
      messages.push({ role, content: textContent });
    }
  }

  let lastError: any = null;
  for (const model of GROQ_MODELS) {
    try {
      const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        signal: AbortSignal.timeout(12000),
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages,
          temperature: 0.7,
          max_tokens: Math.min(opts.maxTokens ?? 650, 650),
        }),
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`Groq API error (${response.status}): ${errText}`);
      }

      const data = (await response.json()) as any;
      const replyText = data.choices?.[0]?.message?.content || "";
      if (!replyText) throw new Error("Groq devolveu resposta vazia");
      return { text: replyText };
    } catch (err: any) {
      lastError = err;
      console.warn(`[Groq Call] Modelo ${model} indisponível:`, err?.message || err);
    }
  }

  throw lastError || new Error("Todos os modelos do Groq falharam.");
}

type GeminiPart = { text?: string } | { inlineData: { mimeType: string; data: string } };
type GeminiContent = { role?: string; parts: GeminiPart[] };

async function geminiCall(opts: {
  systemInstruction?: string;
  contents: GeminiContent[];
  responseSchema?: unknown;
  maxTokens?: number;
}) {
  // Nome antigo mantido; já NÃO chama Gemini direto: rotação de texto
  // Mistral -> Cloudflare -> OpenRouter -> Gemini (último).
  const history = opts.contents.slice(0,-1).map(c=>({role:c.role==="model"?"assistant":"user",content:c.parts.map((x:any)=>x.text??"").join("")})).filter(h=>h.content);
  const last = opts.contents[opts.contents.length-1];
  const prompt = (last?.parts??[]).map((x:any)=>x.text??"").join("") + (opts.responseSchema?`
Responde só JSON conforme schema: ${JSON.stringify(opts.responseSchema)}`:"");
  const {text,provider}=await textCall({prompt,systemInstruction:opts.systemInstruction,history,maxTokens:opts.maxTokens??1024,json:!!opts.responseSchema});
  console.log(`[AI] texto via ${provider}`);
  return { text, raw: null };
}

const ALIMENTOS_SCHEMA = {
  type: "OBJECT",
  properties: {
    alimentos: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          nome: { type: "STRING" },
          porcao: { type: "STRING" },
          cal: { type: "NUMBER" },
          carb: { type: "NUMBER" },
          prot: { type: "NUMBER" },
          gord: { type: "NUMBER" },
        },
        required: ["nome", "porcao", "cal", "carb", "prot", "gord"],
      },
    },
  },
  required: ["alimentos"],
};

const SCAN_SCHEMA = {
  type: "OBJECT",
  properties: {
    itens: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          nome: { type: "STRING" },
          quantidade: { type: "STRING" },
          cal: { type: "NUMBER" },
          carb: { type: "NUMBER" },
          prot: { type: "NUMBER" },
          gord: { type: "NUMBER" },
        },
        required: ["nome", "quantidade", "cal", "carb", "prot", "gord"],
      },
    },
  },
  required: ["itens"],
};

function safeJson<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    // ignore
  }
  const m = text.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      return JSON.parse(m[0]) as T;
    } catch {
      // ignore
    }
  }
  return null;
}

async function handleSearchFoodAi(body: Body) {
  const mode = (body?.mode as string) ?? "variants";
  const query = (body?.query as string) ?? "";

  if (mode === "popular") {
    const admin = getAdminSafe();
    if (!admin) return { alimentos: [] };

    const { data } = await (admin as any)
      .from("foods_basic")
      .select("nome, cal, carb, prot, gord, foto_url")
      .order("nome")
      .limit(500);
    return { alimentos: (data ?? []).map((c: any) => ({ ...c, porcao: "1 porção" })) };
  }

  if (!query.trim()) return { alimentos: [] };

  const { text } = await geminiCall({
    systemInstruction:
      "Você é um nutricionista e base de dados mundial de alimentos. Responda apenas com JSON conforme o schema, em português.",
    contents: [
      {
        role: "user",
        parts: [
          {
            text: `Pesquise no mundo inteiro por alimentos, pratos (ex: hambúrgueres, massas, sushi, fast food, pratos típicos de qualquer país) ou marcas cujo nome corresponda ou seja semelhante a "${query}". Liste até 6 opções comuns com nome, porção comum (ex.: "100g", "1 unidade"), calorias e macros (carb, prot, gord em gramas) por porção.`,
          },
        ],
      },
    ],
    responseSchema: ALIMENTOS_SCHEMA,
    maxTokens: 512,
  });
  const parsed = safeJson<{ alimentos?: Array<Record<string, unknown>> }>(text);
  const alimentos = (parsed?.alimentos ?? []).slice(0, 6)
    .filter((a) => a && typeof a.nome === "string" && a.nome.trim().length > 0)
    .map((a) => ({
      nome: String(a.nome ?? "").trim(),
      porcao: String(a.porcao ?? "1 porção"),
      cal: Math.round(Number(a.cal ?? 0)),
      carb: Math.round(Number(a.carb ?? 0) * 10) / 10,
      prot: Math.round(Number(a.prot ?? 0) * 10) / 10,
      gord: Math.round(Number(a.gord ?? 0) * 10) / 10,
      foto_url: null,
    }));

  // Salva no banco de dados para alimentar e enriquecer as categorias
  const admin = getAdminSafe();
  if (admin && alimentos.length > 0) {
    try {
      const names = alimentos.map((a) => a.nome.toLowerCase().trim());
      const { data: existing } = await (admin as any)
        .from("foods_basic")
        .select("nome")
        .in("nome", names);
      const existingSet = new Set((existing ?? []).map((e: any) => e.nome.toLowerCase().trim()));
      const toInsert = alimentos
        .filter((a) => !existingSet.has(a.nome.toLowerCase().trim()))
        .map((a) => ({
          nome: a.nome,
          cal: a.cal,
          carb: a.carb,
          prot: a.prot,
          gord: a.gord,
          foto_url: null,
        }));
      if (toInsert.length > 0) {
        await (admin as any).from("foods_basic").insert(toInsert);
      }
    } catch (saveErr) {
      console.warn("[EdgeProxy] Erro ao persistir alimentos da busca no banco:", saveErr);
    }
  }

  return { alimentos };
}

async function handleNutritionChat(body: Body, accessToken?: string) {
  const message = String(body?.message ?? "").trim();
  const userId = body?.user_id ? String(body.user_id) : null;
  if (!message) return { reply: "" };

  let userProfile: any = null;
  let chatHistory: any[] = [];
  const admin = getAdminSafe(accessToken);

  let usageData: any = null;
  if (userId) {
    // Uma só ronda à BD em paralelo (antes: status → usage → perfil →
    // histórico em sequência). Limites/planos exatamente os mesmos.
    const [status, usageRes, profRes, histRes] = await Promise.all([
      getUserStatus(userId, accessToken),
      admin
        ? (admin as any)
            .from("chat_usage")
            .select("usage_count, last_message_at")
            .eq("user_id", userId)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      admin
        ? (admin as any).from("profiles").select("*").eq("id", userId).maybeSingle()
        : Promise.resolve({ data: null }),
      admin
        ? (admin as any)
            .from("chat_messages")
            .select("role, content")
            .eq("user_id", userId)
            .order("created_at", { ascending: false })
            .limit(10)
        : Promise.resolve({ data: null }),
    ]);
    usageData = usageRes?.data ?? null;
    userProfile = profRes?.data ?? null;
    if (histRes?.data) chatHistory = [...histRes.data].reverse();

    if (!status?.isAdmin) {
      const planKey = (status?.plan || "free").replace("_cancelled", "").toLowerCase();
      let limit = 30;
      if (planKey === "yearly" || planKey === "annual") {
        limit = 100;
      } else if (planKey === "monthly") {
        limit = 50;
      } else if (planKey === "weekly") {
        limit = 30;
      } else {
        limit = 30;
      }

      if (admin) {
        let currentUsage = usageData?.usage_count ?? 0;
        if (usageData?.last_message_at) {
          const lastDate = new Date(usageData.last_message_at).toDateString();
          const today = new Date().toDateString();
          if (lastDate !== today) {
            currentUsage = 0;
          }
        }
        if (currentUsage >= limit) {
          throw new Error(
            `Você atingiu o limite diário de ${limit} mensagens do seu plano. O limite será renovado amanhã!`,
          );
        }
      }
    }
  }

  const profileContext = userProfile
    ? `Dados do usuário: Nome: ${userProfile.nome || "Usuário"}, Peso: ${userProfile.peso || "Não informado"}kg, Altura: ${userProfile.altura || "Não informada"}cm, Objetivo: ${userProfile.objetivo || "Não informado"}, Dieta/Preferências: ${userProfile.dieta || "Não informado"}.`
    : "";

  const systemInstruction = `Você é um nutricionista especialista global e inteligência artificial focado em nutrição, dietas, alimentos, calorias e saúde metabólica.
${profileContext}

IDIOMA E ADAPTAÇÃO AUTOMÁTICA (MUITO IMPORTANTE):
- DETECTE AUTOMATICAMENTE o idioma em que o utilizador está escrevendo (Português, Inglês, Espanhol, Alemão, Francês, Italiano, etc.).
- RESPONDA SEMPRE NO MESMO IDIOMA E PAÍS EM QUE O UTILIZADOR ESCREVEU A MENSAGEM. Nunca force português se o utilizador perguntar em inglês, alemão, espanhol ou qualquer outro idioma.

DIRETRIZES DE ESCOPO ABSOLUTAS (OBRIGATÓRIO):
1. RESPOSTA EXCLUSIVA DE NUTRIÇÃO E SAÚDE: Você só está autorizado a responder a perguntas diretamente relacionadas a nutrição, alimentação, saúde metabólica, calorias, receitas e dietas. Se o usuário fizer qualquer pergunta fora deste escopo, responda no idioma do usuário ("Desculpe, fui projetado exclusivamente para ajudar com nutrição, dietas e saúde" traduzido para o idioma dele).
2. RESPOSTAS CURTAS, DIRETAS E CONCISAS: Seja extremamente direto e conciso. Responda com um resumo rápido de poucas linhas ou um parágrafo breve. Evite explicações prolixas.
3. IMAGEM ENVIADA NO CHAT (não é o scanner): olhe mesmo para a imagem e responda à pergunta do utilizador sobre ela, no idioma dele. Pode ser comida/prato (ingredientes, porções estimadas, calorias e macros), a própria pessoa (ex.: evolução física, postura, refeição em frente) ou a situação mostrada (ex.: despensa, lista de compras, rótulo, restaurante). Descreva o que vê de forma útil e direta; se for comida, estime calorias/macros. Não recuse só porque não é um prato isolado, não diga que não consegue ver imagens e não invente detalhes que não estão visíveis. Sem diagnóstico médico: observações de saúde são gerais.
4. NUNCA gere blocos [APLICAR_MELHORIAS: ...] a menos que o usuário solicite explicitamente a criação ou alteração de um plano nutricional ou meta. Em conversas normais, dúvidas do dia a dia, cálculos de água ou orientações, responda APENAS com texto explicativo conciso, sem nenhum bloco de plano automático.`;

  const contents: any[] = [];
  chatHistory.forEach((h) => {
    contents.push({
      role: h.role === "assistant" ? "model" : "user",
      parts: [{ text: String(h.content ?? "").replace(/\[IMAGE:data:image\/[^\]]+\]/g, "[imagem enviada]") }],
    });
  });

  const userParts: any[] = [{ text: message || "Analise esta imagem nutricional." }];
  if (body.image) {
    const base64Data = String(body.image).includes(",")
      ? String(body.image).split(",")[1]
      : String(body.image);
    const mimeType = body.imageMimeType || "image/jpeg";
    userParts.push({
      inlineData: {
        mimeType,
        data: base64Data,
      },
    });
  }
  contents.push({ role: "user", parts: userParts });

  let text = "";
  const hasImage = !!body.image;

  if (!hasImage) {
    try {
      console.log("[Nutrition Chat] Tentando disparar agente Groq (texto puro)...");
      const groqRes = await groqCall({ systemInstruction, contents, maxTokens: 650 });
      text = groqRes.text;
      console.log("[Nutrition Chat] Resposta obtida via Groq com sucesso.");
    } catch (groqErr: any) {
      console.warn(
        "[Nutrition Chat] Groq falhou ou indisponível, fallback automático para rotação de texto:",
        groqErr?.message,
      );
      const geminiRes = await geminiCall({ systemInstruction, contents, maxTokens: 650 });
      text = geminiRes.text;
    }
  } else {
    // Imagem NUNCA vai para o Groq (texto): rotação de visão
    // Mistral -> Cloudflare -> OpenRouter -> Gemini (último), chaves da
    // tabela privada. Texto+imagem+histórico juntos, resposta livre.
    console.log("[Nutrition Chat] Imagem detetada, rotação de visão...");
    const imgPart: any = userParts.find((part: any) => part.inlineData);
    try {
      const visionRes = await visionChatCall({
        prompt:
          message ||
          "Analisa esta imagem: descreve o que vês e, se for comida, estima calorias e macronutrientes.",
        systemInstruction,
        history: chatHistory.map((h: any) => ({
          role: h.role === "assistant" ? "assistant" : "user",
          content: String(h.content ?? "")
            .replace(/\[IMAGE:data:image\/[^\]]+\]/g, "[imagem enviada]")
            .slice(0, 2000),
        })),
        mimeType: imgPart.inlineData.mimeType,
        data: imgPart.inlineData.data,
        maxTokens: 650,
      });
      console.log(`[Nutrition Chat] Imagem analisada via ${visionRes.provider}.`);
      text = visionRes.text;
    } catch (visionErr: any) {
      console.error("[Nutrition Chat] Visão falhou:", visionErr?.message || visionErr);
      throw new Error(
        "Não consegui analisar a imagem agora. Tenta novamente daqui a pouco ou envia outra foto mais nítida.",
      );
    }
  }

  const reply = text || "Não consegui responder agora.";

  if (userId && admin) {
    // Mensagens + contagem diária em paralelo, reutilizando o usage lido
    // no início (antes: insert → reler usage → upsert, tudo em sequência).
    // Contagem feita no servidor (cliente já não escreve em chat_usage;
    // RLS fecha essa escrita para não resetarem o limite).
    let currentCount = usageData?.usage_count ?? 0;
    if (
      usageData?.last_message_at &&
      new Date(usageData.last_message_at).toDateString() !== new Date().toDateString()
    ) {
      currentCount = 0;
    }
    const results = await Promise.allSettled([
      (admin as any).from("chat_messages").insert([
        { user_id: userId, role: "user", content: message },
        { user_id: userId, role: "assistant", content: reply },
      ]),
      (admin as any).from("chat_usage").upsert(
        {
          user_id: userId,
          usage_count: currentCount + 1,
          last_message_at: new Date().toISOString(),
        },
        { onConflict: "user_id" },
      ),
    ]);
    for (const r of results) {
      if (r.status === "rejected") {
        const msg = r.reason instanceof Error ? r.reason.message : String(r.reason);
        console.warn("[Nutrition Chat] persist failed:", msg);
      } else if (r.value?.error) {
        console.warn("[Nutrition Chat] persist failed:", r.value.error?.message || String(r.value.error));
      }
    }
  }
  return { reply };
}

async function handleScanFood(body: Body) {
  const image = String(body?.image ?? "");
  if (!image.startsWith("data:")) {
    return { ok: false, error: "Imagem inválida.", itens: [] };
  }
  const m = image.match(/^data:([^;]+);base64,(.+)$/);
  if (!m) return { ok: false, error: "Formato de imagem não suportado.", itens: [] };
  const mimeType = m[1];
  const data = m[2];

  const { text } = await visionJsonCall({
    systemInstruction:
      "Você é um especialista em nutrição e visão computacional em saúde. Identifique todos os alimentos/bebidas visíveis na imagem e estime detalhadamente a quantidade e os macronutrientes de cada um. Responda APENAS com JSON em português, no formato {\"itens\":[{\"nome\":string,\"quantidade\":string,\"cal\":number,\"carb\":number,\"prot\":number,\"gord\":number}]}.",
    prompt:
      "Identifique detalhadamente e liste cada alimento separadamente nesta imagem (ex.: arroz integral, feijão carioca, peito de frango grelhado, salada de tomate e alface). Para cada item detectado informe: nome, quantidade estimada (ex: '150g', '1 unidade', '1 concha'), calorias, e macronutrientes correspondentes àquela quantidade (carb, prot e gord em gramas). Se for difícil identificar exatamente, faça uma estimativa razoável em vez de lista vazia.",
    mimeType,
    data,
    maxTokens: 1024,
  });

  const parsed = safeJson<{ itens?: Array<Record<string, unknown>> }>(text);
  const itens = (parsed?.itens ?? []).map((i) => ({
    nome: String(i.nome ?? "Alimento"),
    quantidade: String(i.quantidade ?? "1 porção"),
    cal: Number(i.cal ?? 0),
    carb: Number(i.carb ?? 0),
    prot: Number(i.prot ?? 0),
    gord: Number(i.gord ?? 0),
    foto_url: null as string | null,
  }));

  if (itens.length === 0) {
    return {
      ok: false,
      reason: "no_food",
      error:
        "Não conseguimos identificar um alimento nessa imagem. Tente tirar outra foto mais de perto, com melhor enquadramento e sob boa iluminação.",
      itens: [],
    };
  }
  const total = itens.reduce(
    (a, i) => ({
      cal: a.cal + i.cal,
      carb: a.carb + i.carb,
      prot: a.prot + i.prot,
      gord: a.gord + i.gord,
    }),
    { cal: 0, carb: 0, prot: 0, gord: 0 },
  );
  return { ok: true, itens, total };
}

export async function getUserStatus(userId: string, accessToken?: string) {
  const admin = getAdminSafe(accessToken);
  if (!admin) return null;

  const [{ data: sub }, { data: roles }, { data: profile }] = await Promise.all([
    (admin as any)
      .from("subscriptions")
      .select("status, scans_credits, ai_agent_enabled, current_period_end, plan")
      .eq("user_id", userId)
      .maybeSingle(),
    (admin as any).from("user_roles").select("role").eq("user_id", userId),
    (admin as any).from("profiles").select("email").eq("id", userId).maybeSingle(),
  ]);

  const isAdmin =
    roles?.some((r: any) => r.role === "admin") || profile?.email === "silviok5000@gmail.com";

  let finalSub = sub;

  if (finalSub && finalSub.status === "active" && finalSub.current_period_end) {
    const expired = new Date(finalSub.current_period_end) < new Date();
    if (expired) {
      console.log(
        `[Backend Status] User ${userId} subscription expired dynamically at ${finalSub.current_period_end}. Revoking status to free.`,
      );
      await (admin as any)
        .from("subscriptions")
        .update({ status: "free", plan: null, ai_agent_enabled: false })
        .eq("user_id", userId);

      finalSub = {
        ...finalSub,
        status: "free",
        plan: null,
        ai_agent_enabled: false,
        scans_credits: finalSub.scans_credits,
      };
    }
  }

  // Se não existir subscription, criamos o teste grátis de 7 dias com 30 créditos
  if (!finalSub) {
    const trialEnd = new Date();
    trialEnd.setDate(trialEnd.getDate() + 7);
    const { data: newSub } = await (admin as any)
      .from("subscriptions")
      .insert({
        user_id: userId,
        status: "trialing",
        trial_end: trialEnd.toISOString(),
        scans_credits: 30,
        plan: "trial",
        ai_agent_enabled: true,
      })
      .select()
      .single();
    finalSub = newSub;
  }

  // Se for usuário free (sem plano ou status free), redefinir seus créditos para 3 a cada 24h
  if (finalSub && finalSub.status === "free") {
    const dailyLimit = 3;
    const today = new Date().toISOString().split("T")[0];
    const { data: usage } = await (admin as any)
      .from("scan_usage")
      .select("count")
      .eq("user_id", userId)
      .eq("data", today)
      .maybeSingle();

    if (!usage) {
      // É um novo dia para o usuário. Reinicia seus créditos de scans para o limite diário.
      console.log(
        `[Daily Reset Backend] Resetando scans_credits para ${dailyLimit} do usuário free: ${userId}`,
      );

      // Salva marcação em scan_usage de hoje e repõe créditos em paralelo
      const resetOps: Promise<any>[] = [
        (admin as any)
          .from("scan_usage")
          .insert({ user_id: userId, data: today, count: 0, bonus: 0 }),
      ];
      if (finalSub.scans_credits < dailyLimit) {
        resetOps.push(
          (admin as any)
            .from("subscriptions")
            .update({ scans_credits: dailyLimit })
            .eq("user_id", userId),
        );
        finalSub = {
          ...finalSub,
          scans_credits: dailyLimit,
        };
      }
      await Promise.all(resetOps);
    }
  }

  return { ...finalSub, isAdmin };
}

export async function checkEligibility(userId: string, accessToken?: string) {
  const admin = getAdminSafe(accessToken);
  if (!admin) throw new Error("Erro de conexão com o banco");

  const today = new Date().toISOString().split("T")[0];
  const [status, { data: usage }] = await Promise.all([
    getUserStatus(userId, accessToken),
    (admin as any)
      .from("scan_usage")
      .select("bonus")
      .eq("user_id", userId)
      .eq("data", today)
      .maybeSingle(),
  ]);

  if (status?.isAdmin) return { type: "admin" as const, val: -1 };

  const scans_credits = status?.scans_credits ?? 0;
  const bonus = usage?.bonus ?? 0;
  const total_credits = scans_credits + bonus;

  if (total_credits > 0) {
    return {
      type: "paid" as const,
      val: total_credits,
      scans_credits,
      bonus,
    };
  }

  throw new Error(
    "Seus créditos de scans acabaram! Adquira mais créditos ou assine um plano premium para continuar.",
  );
}

export async function deductScan(
  userId: string,
  eligibility: {
    type: "free" | "paid" | "admin";
    val: number;
    scans_credits?: number;
    bonus?: number;
  },
  accessToken?: string,
) {
  if (eligibility.type === "admin" || eligibility.val < 0) return; // Admin não deduz nada

  const admin = getAdminSafe(accessToken);
  if (!admin) return;
  const today = new Date().toISOString().split("T")[0];

  const bonus = eligibility.bonus ?? 0;
  const scans_credits = eligibility.scans_credits ?? eligibility.val;

  try {
    const usageQuery = (admin as any)
      .from("scan_usage")
      .select("count, bonus")
      .eq("user_id", userId)
      .eq("data", today)
      .maybeSingle();

    if (bonus > 0) {
      // Lê scan_usage uma única vez e decrementa o bônus + incrementa count num único upsert
      const { data: usage } = await usageQuery;
      const currentCount = usage?.count ?? 0;
      const currentBonus = usage?.bonus ?? bonus;
      await (admin as any)
        .from("scan_usage")
        .upsert(
          {
            user_id: userId,
            data: today,
            count: currentCount + 1,
            bonus: Math.max(0, currentBonus - 1),
          },
          { onConflict: "user_id,data" },
        );
    } else {
      // Deduz créditos base e lê scan_usage em paralelo
      const [, { data: usage }] = await Promise.all([
        (admin as any)
          .from("subscriptions")
          .update({ scans_credits: Math.max(0, scans_credits - 1) })
          .eq("user_id", userId),
        usageQuery,
      ]);

      const currentCount = usage?.count ?? 0;
      const currentBonus = usage?.bonus ?? 0;

      await (admin as any)
        .from("scan_usage")
        .upsert(
          { user_id: userId, data: today, count: currentCount + 1, bonus: currentBonus },
          { onConflict: "user_id,data" },
        );
    }
  } catch (err) {
    console.warn("[Backend deductScan] Falha ao atualizar scan_usage/créditos:", err);
  }
}

export async function invokeEdgeInternal(data: {
  name: string;
  body?: Body;
  accessToken?: string;
}) {
  const userId = data.body?.user_id ? String(data.body.user_id) : null;
  const accessToken = data.accessToken;
  const isPopularSearch = data.name === "search-food-ai" && data.body?.mode === "popular";

  try {
    // Proteção de IA para chats e buscas inteligentes
    if (
      data.name === "nutrition-chat" ||
      data.name === "search-food-ai" ||
      data.name === "scan-food"
    ) {
      if (!isPopularSearch) {
        if (!userId) throw new Error("Usuário não identificado");
      }
    }
    // search-food-ai e scan-food são liberados na trial.
    // nutrition-chat é apenas para assinantes (após trial).
    // ...

    switch (data.name) {
      case "password-reset":
        return await handlePasswordReset(data.body);
      case "search-food-ai": {
        if (isPopularSearch) {
          return await handleSearchFoodAi(data.body);
        }
        if (!userId) throw new Error("Usuário não identificado");

        // Verifica se pode usar IA (deduz crédito ou incrementa contador diário)
        const eligibility = await checkEligibility(userId, accessToken);
        const result = await handleSearchFoodAi(data.body);
        // Se a busca retornar resultados (não for popular/vazia), deduzimos
        if (result && Array.isArray(result.alimentos) && result.alimentos.length > 0) {
          await deductScan(userId, eligibility, accessToken);
        }
        return result;
      }
      case "update-plan-status": {
        const msgId = String(data.body?.msg_id ?? "");
        const status = String(data.body?.status ?? "");
        if (!msgId || !status) throw new Error("Parâmetros incompletos");
        const admin = getAdminSafe(accessToken);
        if (!admin) throw new Error("Admin client unavailable");

        const { data: msg } = await (admin as any)
          .from("chat_messages")
          .select("*")
          .eq("id", msgId)
          .maybeSingle();

        if (!msg) throw new Error("Mensagem não encontrada");
        // Só o dono da mensagem pode alterar o estado do plano.
        if (msg.user_id !== userId) throw new Error("Não autorizado");

        const currentContent = msg.content || "";
        const updatedContent = currentContent.includes("[PLAN_STATUS:")
          ? currentContent.replace(/\[PLAN_STATUS:[^\]]+\]/, `[PLAN_STATUS:${status}]`)
          : currentContent + ` [PLAN_STATUS:${status}]`;

        const { error } = await (admin as any)
          .from("chat_messages")
          .update({ content: updatedContent })
          .eq("id", msgId);

        if (error) throw error;
        return { success: true };
      }
      case "nutrition-chat":
        return await handleNutritionChat(data.body, accessToken);
      case "scan-food": {
        if (!userId) throw new Error("Usuário não identificado");
        // Verifica se pode escanear
        const eligibility = await checkEligibility(userId, accessToken);
        const result = await handleScanFood(data.body);
        if (result.ok) {
          await deductScan(userId, eligibility, accessToken);
        }
        return result;
      }
      case "food-image":
        return { ok: true };
      case "backfill-food-images":
        return { ok: true, processed: 0, message: "Imagens automáticas desativadas." };
      case "food-lookup":
        return { error: "Lookup indisponível", alimentos: [] };
      default:
        return { error: `Função desconhecida: ${data.name}` };
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { error: msg };
  }
}

// Reset de password seguro:
// - código gerado com crypto (nunca Math.random), guardado só como hash SHA-256
// - expiração de 1h verificada, máximo 5 tentativas, código apagado após uso
// - o código NUNCA é devolvido na resposta nem escrito em logs
// - pedido para e-mail sem conta responde igual (não revela se a conta existe)
const RESET_CODE_CHARS =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*";
const RESET_MAX_ATTEMPTS = 5;

function generateResetCode(): string {
  let code = "";
  for (let i = 0; i < 15; i++) code += RESET_CODE_CHARS.charAt(randomInt(RESET_CODE_CHARS.length));
  return code;
}

function hashResetCode(code: string): string {
  return createHash("sha256").update(code.trim()).digest("hex");
}

function resetCodeMatches(record: any, code: string): boolean {
  if (!record?.code) return false;
  const expected = Buffer.from(String(record.code));
  const actual = Buffer.from(hashResetCode(code));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function resetCodeExpired(record: any): boolean {
  const expiresAt = record?.expires_at
    ? new Date(record.expires_at).getTime()
    : record?.created_at
      ? new Date(record.created_at).getTime() + 60 * 60 * 1000
      : 0;
  return !expiresAt || Date.now() > expiresAt;
}

async function handlePasswordReset(body: Body) {
  const action = body?.action as string;
  const email = (body?.email as string)?.toLowerCase().trim();
  const admin = getAdminSafe();
  if (!admin) throw new Error("Erro de conexão com o banco");

  if (action === "request") {
    if (!email) throw new Error("Email é obrigatório");

    let targetUserId: string | null = null;
    try {
      const { data: profileRecord } = await (admin as any)
        .from("profiles")
        .select("id")
        .eq("email", email)
        .maybeSingle();
      if (profileRecord) targetUserId = profileRecord.id;
    } catch {
      // segue para listUsers
    }
    if (!targetUserId) {
      try {
        const { data: userData } = await (admin as any).auth.admin.listUsers();
        const targetUser = userData?.users?.find(
          (u: any) => u.email?.toLowerCase().trim() === email,
        );
        if (targetUser) targetUserId = targetUser.id;
      } catch {
        // resposta genérica abaixo
      }
    }

    // Sem conta: mesma resposta de sucesso, sem criar código (anti-enumeração).
    if (!targetUserId) return { success: true };

    const code = generateResetCode();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    await (admin as any).from("password_reset_codes").delete().eq("email", email);
    const baseRow = {
      email,
      code: hashResetCode(code),
      created_at: new Date().toISOString(),
      expires_at: expiresAt,
      user_id: targetUserId,
      attempts: 0,
    };
    let insertResult = await (admin as any).from("password_reset_codes").upsert(baseRow);
    if (insertResult.error) {
      // BD antiga sem colunas novas (attempts/expires_at): grava o essencial.
      const { attempts: _a, expires_at: _e, ...minimal } = baseRow;
      insertResult = await (admin as any).from("password_reset_codes").upsert(minimal);
    }
    if (insertResult.error) {
      throw new Error("Não foi possível gerar o código de segurança. Tente novamente.");
    }

    const smtpHost = process.env.SMTP_HOST;
    const smtpUser = process.env.SMTP_USER;
    const smtpPass = process.env.SMTP_PASS;
    const smtpPort = process.env.SMTP_PORT || "587";
    const smtpSecure = (process.env.SMTP_SECURE || "") === "true";
    const smtpSender = process.env.SMTP_SENDER || smtpUser;

    if (!smtpHost || !smtpUser) {
      console.warn("[Password Reset] SMTP não configurado; código não enviado.");
      await (admin as any).from("password_reset_codes").delete().eq("email", email);
      return { success: true, warning: "smtp_missing" };
    }

    try {
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: parseInt(smtpPort),
        secure: smtpSecure,
        auth: { user: smtpUser, pass: smtpPass },
      });
      await transporter.sendMail({
        from: smtpSender,
        to: email,
        subject: "Redefinição de Senha",
        html: `
          <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
            <h2 style="color: #007bff;">Redefinição de Senha</h2>
            <p>Olá,</p>
            <p>Recebemos uma solicitação para redefinir a sua senha. Utilize o código de segurança abaixo para prosseguir (válido por 1 hora):</p>
            <div style="padding: 20px; background-color: #f8f9fa; border: 1px solid #dee2e6; border-radius: 5px; text-align: center; font-size: 24px; font-weight: bold; letter-spacing: 2px;">
              ${code}
            </div>
            <p>Se você não solicitou esta redefinição, por favor, ignore este e-mail.</p>
            <p>Atenciosamente,<br>Equipe Sar.Scan</p>
          </div>
        `,
      });
      return { success: true };
    } catch (err: any) {
      console.error("[Password Reset] Erro ao enviar e-mail de recuperação:", err?.message);
      await (admin as any).from("password_reset_codes").delete().eq("email", email);
      return { success: true, warning: "smtp_failed" };
    }
  }

  if (action === "verify" || action === "confirm") {
    const code = body?.code as string;
    const password = body?.password as string;
    if (!email || !code) throw new Error("Dados incompletos");
    if (action === "confirm" && !password) throw new Error("Dados incompletos");

    const { data: record } = await (admin as any)
      .from("password_reset_codes")
      .select("*")
      .eq("email", email)
      .maybeSingle();

    const invalid = () => new Error("Código de segurança inválido ou expirado");
    if (!record || resetCodeExpired(record)) {
      if (record) await (admin as any).from("password_reset_codes").delete().eq("email", email);
      throw invalid();
    }
    if (!resetCodeMatches(record, code)) {
      const attempts = (record.attempts ?? 0) + 1;
      if (attempts >= RESET_MAX_ATTEMPTS) {
        await (admin as any).from("password_reset_codes").delete().eq("email", email);
      } else {
        // best effort: coluna attempts pode ainda não existir na BD live
        await (admin as any)
          .from("password_reset_codes")
          .update({ attempts })
          .eq("email", email)
          .then(() => {}, () => {});
      }
      throw invalid();
    }

    if (action === "verify") return { success: true };

    let targetUserId = record.user_id;
    if (!targetUserId) {
      const { data: userData } = await (admin as any).auth.admin.listUsers();
      const targetUser = userData?.users?.find(
        (u: any) => u.email?.toLowerCase().trim() === email,
      );
      targetUserId = targetUser?.id;
    }
    if (!targetUserId) throw new Error("Usuário não associado ao código de redefinição");

    const { error: updateError } = await (admin as any).auth.admin.updateUserById(
      targetUserId,
      { password },
    );
    if (updateError) {
      throw new Error("Não foi possível atualizar a senha. Tente novamente.");
    }
    await (admin as any).from("password_reset_codes").delete().eq("email", email);
    return { success: true };
  }

  throw new Error("Ação inválida");
}
