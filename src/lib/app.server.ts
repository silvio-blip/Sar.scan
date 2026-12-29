import express from "express";
import { GoogleGenAI } from "@google/genai";
import { loadEnv } from "./env-loader.server.js";
import { invokeEdgeInternal, checkEligibility, deductScan } from "./edge-proxy.server.js";
import {
  createStripePaymentIntentInternal,
  createStripeSetupIntentInternal,
  deleteStripePaymentMethodInternal,
  listStripeCountryMethodsInternal,
  listStripePaymentMethodsInternal,
  setDefaultStripePaymentMethodInternal,
  syncStripePlansInternal,
  verifyStripePaymentIntentInternal,
  verifyStripeSessionInternal,
} from "./stripe.server.js";
import { handleStripeWebhook } from "./stripe.webhook.js";
import {
  verifyGooglePlayPurchaseInternal,
  cancelSubscriptionInternal,
  handlePlayRtdnInternal,
  syncSubscriptionStatusInternal,
  reactivateSubscriptionInternal,
} from "./google-play.server.js";
import { applyCampaignBonusInternal } from "./campaign.server.js";
import {
  supabaseAdmin,
  createSupabaseUserClient,
  hasServiceRoleKey,
} from "../integrations/supabase/client.server.js";
import { visionJsonCall } from "./ai-rotation.server.js";
import { scanQueue } from "./scan-queue.server.js";
import { requireUser, isAdminUser } from "./auth.server.js";
import { sendFcmPush, type PushType } from "./push.server.js";
import { sendWebPush, vapidPublicKey } from "./webpush.server.js";
import { processAccountDeletions } from "./account-deletion.server.js";

loadEnv();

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

function formatAiError(err: any): string {
  const raw = (err?.message || String(err || "")).toLowerCase();
  if (
    raw.includes("quota") ||
    raw.includes("resource_exhausted") ||
    raw.includes("429") ||
    raw.includes("rate_limit") ||
    raw.includes("ratelimit") ||
    raw.includes("limit") ||
    raw.includes("exceeded") ||
    raw.includes("cota") ||
    raw.includes("custo")
  ) {
    return "O limite de uso ou de custos da Inteligência Artificial foi atingido temporariamente. Por favor, tente novamente mais tarde ou atualize seu plano.";
  }
  if (
    raw.includes("overloaded") ||
    raw.includes("unavailable") ||
    raw.includes("503") ||
    raw.includes("timed out") ||
    raw.includes("timeout")
  ) {
    return "A Inteligência Artificial está temporariamente sobrecarregada no momento. Por favor, tente novamente em alguns instantes.";
  }
  if (
    raw.includes("api_key") ||
    raw.includes("api key") ||
    raw.includes("unauthenticated") ||
    raw.includes("access_token_type_unsupported") ||
    raw.includes("permission_denied") ||
    raw.includes("invalid argument") ||
    raw.includes("http 401") ||
    raw.includes("http 403")
  ) {
    return "Erro de configuração da chave de API da Inteligência Artificial. Verifica as chaves em Settings > Secrets.";
  }
  if (
    raw.includes("request was cancelled") ||
    raw.includes("fetch failed") ||
    raw.includes("aborted")
  ) {
    return "A ligação foi interrompida antes de concluir. Por favor, tenta novamente.";
  }
  return (
    err?.message || "Ocorreu um erro ao processar a solicitação com a Inteligência Artificial."
  );
}

export function createApiApp() {
  const app = express();

  // CORS restrito a origens conhecidas (web, prévia configurada e Capacitor).
  // Antes refletia qualquer origem com credentials.
  const allowedOrigins = new Set(
    [
      "http://localhost:3000",
      "http://127.0.0.1:3000",
      "https://localhost",
      "capacitor://localhost",
      "https://sar-scan.vercel.app",
      process.env.PUBLIC_APP_URL,
      ...(process.env.CORS_ALLOWED_ORIGINS || "").split(","),
    ]
      .map((o) => (o || "").trim().replace(/\/$/, ""))
      .filter(Boolean),
  );
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const host = (req.headers["x-forwarded-host"] || req.headers.host || "")
      .toString()
      .split(",")[0]
      .trim();
    const isSameHost =
      Boolean(origin && host) &&
      (origin === `https://${host}` || origin === `http://${host}`);
    if (origin && (isSameHost || allowedOrigins.has(origin.replace(/\/$/, "")))) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Credentials", "true");
    }
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, X-Requested-With, stripe-signature",
    );
    if (req.method === "OPTIONS") {
      res.sendStatus(204);
      return;
    }
    next();
  });

  app.use(
    express.json({
      limit: "12mb",
      verify: (req: any, _res, buf) => {
        req.rawBody = buf;
      },
    }),
  );

  // Erros de body SEMPRE em JSON amigável — nunca HTML/texto do Express
  // (era o "Unexpected token 'R', Request Entity..." no cliente).
  app.use((err: any, _req: any, res: any, next: any) => {
    if (err?.type === "entity.too.large" || err?.status === 413) {
      return res.status(413).json({
        error: "A imagem é muito pesada. Envia uma foto mais leve e tenta outra vez.",
      });
    }
    if (err?.type === "entity.parse.failed" || err instanceof SyntaxError) {
      return res.status(400).json({ error: "Pedido inválido. Tenta outra vez." });
    }
    return next(err);
  });

  // Todos os endpoints sensíveis exigem sessão Supabase válida; o
  // utilizador vem do token, nunca de user_id no body.
  const authOr401 = async (req: any, res: any) => {
    try {
      return await requireUser(req);
    } catch {
      res.status(401).json({ error: "Unauthorized: Invalid session." });
      return null;
    }
  };

  // Health check
  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", timestamp: new Date().toISOString() });
  });

  // Endpoints da Fila Inteligente de Processamento (Queue)
  app.post("/api/queue/enqueue", async (req, res) => {
    const user = await authOr401(req, res);
    if (!user) return;
    try {
      const { type = "food_scan", payload } = req.body || {};
      const userId = user.id;
      if (!payload) {
        return res.status(400).json({ error: "Payload da requisição não fornecido." });
      }

      const queueInfo = scanQueue.enqueue(type, payload, userId);
      res.json({
        success: true,
        ...queueInfo,
      });
    } catch (err: any) {
      console.error("[Queue API] Erro ao enfileirar:", err);
      res.status(500).json({ error: err.message || "Erro ao adicionar à fila." });
    }
  });

  app.get("/api/queue/status/:jobId", async (req, res) => {
    const user = await authOr401(req, res);
    if (!user) return;
    try {
      const { jobId } = req.params;
      // Só o dono do job pode ver o resultado.
      if (scanQueue.getJobOwner(jobId) !== user.id) {
        return res.status(404).json({ error: "Job não encontrado ou expirado." });
      }
      const statusInfo = scanQueue.getJobStatus(jobId);
      if (!statusInfo) {
        return res.status(404).json({ error: "Job não encontrado ou expirado." });
      }
      res.json(statusInfo);
    } catch (err: any) {
      console.error("[Queue API] Erro ao consultar status:", err);
      res.status(500).json({ error: err.message || "Erro ao consultar status da fila." });
    }
  });

  app.get("/api/queue/overview", async (req, res) => {
    const user = await authOr401(req, res);
    if (!user) return;
    if (!(await isAdminUser(user.id))) {
      return res.status(403).json({ error: "Forbidden" });
    }
    res.json(scanQueue.getOverview());
  });

  // Proxy for invokeEdge / gemini-scan
  app.post("/api/gemini-scan", async (req, res) => {
    const user = await authOr401(req, res);
    if (!user) return;
    try {
      const {
        base64Data: rawBase64Data,
        deduct_on_fail: deductOnFail,
        hand_calibration: handCalibration,
      } = req.body || {};
      const userId = user.id;

      let eligibility: any = null;
      let userProfileContext = "";
      if (userId) {
        const db = hasServiceRoleKey()
          ? supabaseAdmin
          : createSupabaseUserClient(user.accessToken);
        const [eligRes, profileRes] = await Promise.allSettled([
          checkEligibility(userId, user.accessToken),
          db
            .from("profiles")
            .select("objetivo, peso, altura")
            .eq("id", userId)
            .maybeSingle(),
        ]);

        if (eligRes.status === "rejected") {
          const eligErr: any = eligRes.reason;
          return res.status(402).json({ error: eligErr?.message || "Créditos insuficientes." });
        }
        eligibility = eligRes.value;

        if (profileRes.status === "fulfilled" && profileRes.value?.data) {
          const profile = profileRes.value.data;
          userProfileContext = `
Dados e Perfil do Utilizador:
- Objetivo principal: ${profile.objetivo || "manter"} (opções: perder gordura, manter, ganhar massa)
- Peso atual: ${profile.peso || "não informado"} kg
- Altura: ${profile.altura || "não informado"} cm
`;
        } else if (profileRes.status === "rejected") {
          console.warn(
            "[Server] Falha ao buscar perfil para análise nutricional personalizada:",
            profileRes.reason,
          );
        }
      }

      const parts = (rawBase64Data || "").split(",");
      const base64Data = parts.length > 1 ? parts[1] : parts[0];
      const mimeTypeMatch = parts.length > 1 ? parts[0].match(/:(.*?);/) : null;
      const mimeType = mimeTypeMatch ? mimeTypeMatch[1] : "image/jpeg";

      let handCalibrationInstruction = "";
      if (handCalibration && Number(handCalibration.comprimento_cm) > 0) {
        handCalibrationInstruction = `
INSTRUÇÃO ESPECIAL DE ALTA PRECISÃO MÉTRICA COM MÃO BIOMÉTRICA:
O utilizador possui uma calibração biométrica da sua mão VALIDADA E REGISTRADA no sistema:
- Comprimento da mão do utilizador (do pulso até a ponta do dedo médio): ${handCalibration.comprimento_cm} cm
- Largura da palma do utilizador (transversal): ${handCalibration.largura_palma_cm || 8.0} cm
- Objeto de referência utilizado na calibração: ${handCalibration.objeto_referencia || "cartão"}

DIRETRIZ DE VISÃO ESPACIAL 3D:
Verifique atentamente se a mão humana do utilizador está visível na imagem (ao lado do prato, segurando o prato/recipiente ou próxima aos alimentos).
- Se a mão ESTIVER VISÍVEL: Use as medidas anatômicas calibradas acima como régua biométrica de escala real no espaço 3D para calcular o diâmetro, altura, volume em cm³ e o peso exato em gramas dos alimentos com máxima precisão. No campo "calibrado_por_mao", retorne true.
- Se a mão NÃO estiver visível: Estime as porções visualmente pelo tamanho do prato ou recipientes convencionais e defina "calibrado_por_mao": false.
`;
      } else {
        handCalibrationInstruction = `
INSTRUÇÃO IMPORTANTE DE ESCALA:
O utilizador NÃO POSSUI calibração biométrica de mão registrada no sistema.
REGRA ABSOLUTA: Caso qualquer mão humana apareça na foto (segurando o prato, talher ou descansando na mesa), IGNORE-A TOTALMENTE para fins de calibração métrica e NÃO tente deduzir medidas anatômicas da mão. Calcule as porções e gramas exclusivamente com base no tamanho convencional do prato, taça, talher ou embalagem. No campo "calibrado_por_mao", você DEVE OBRIGATORIAMENTE retornar false.
`;
      }

      const promptText = `Analisa cuidadosamente esta imagem de comida no contexto do perfil e objetivos do utilizador.
${userProfileContext}
${handCalibrationInstruction}

REGRAS DE PRECISÃO ABSOLUTA:
1. Identifica cada alimento, bebida ou acompanhamento REALMENTE visível na imagem com nome específico em português (ex.: "Arroz branco cozido", "Peito de frango grelhado", "Feijão preto"). Nunca inventes itens invisíveis nem genéricos como "Comida" ou "Refeição".
2. Estima porções realistas em gramas ou unidades e calcula calorias e macros coerentes com a quantidade (1g proteína ≈ 4 kcal, 1g carb ≈ 4 kcal, 1g gordura ≈ 9 kcal).
3. Se houver comida visível — mesmo que parcial, simples ou em iluminação média — lista todos os alimentos identificados e NÃO digas que não há alimento.
4. SOMENTE se a imagem NÃO contiver nenhum alimento ou bebida visível (ex.: pessoa, roupa, chão, parede, objeto aleatório ou foto preta/ilegível), retorna obrigatoriamente "itens": []. Nunca cries itens placeholder como "Nenhum alimento", "Sem alimentos", "Não detectado" ou similares.

Retorna UM OBJETO JSON ESTRITAMENTE, sem texto extra, markdown ou explicações fora do JSON.
O formato deve ser exatamente:
{
  "itens": [
    { 
      "nome": "string",
      "quantidade": "string (ex: 100g, 1 unidade)",
      "cal": number, 
      "carb": number, 
      "prot": number, 
      "gord": number 
    }
  ],
  "calibrado_por_mao": boolean,
  "feedback_meta": "1 frase curta em PT: impacto na meta + 1 recomendação prática."
}`;

      const { text: textoIA, provider: modelUsed } = await visionJsonCall({ prompt: promptText, mimeType, data: base64Data, maxTokens: 512 });

      console.log(`[gemini-scan] Sucesso utilizando modelo: ${modelUsed}`);

      let textoFinal = textoIA || "";
      let hasFoods = false;
      try {
        const cleanJson = textoFinal.replace(/```json\n?|\n?```/g, "").trim();
        const jsonMatch = cleanJson.match(/\{[\s\S]*\}/);
        const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : cleanJson);
        const list = Array.isArray(parsed?.itens)
          ? parsed.itens
          : Array.isArray(parsed?.items)
            ? parsed.items
            : [];

        const invalidPattern =
          /^(nenhum|nada|vazio|desconhecido|alimento|comida|refei[çc][ãa]o|item|n\/a|none|unknown|food|meal)$|não detectad|nao detectad|no food|not detected|sem alimento|invis[íi]vel|aus[êe]ncia|aucun aliment|introuvable|indefinido|ileg[íi]vel|placeholder/i;

        // Filtrar itens de ausência, ambíguos ou com valores inválidos
        const realFoods = list
          .filter((item: any) => {
            if (!item || typeof item.nome !== "string") return false;
            const name = item.nome.trim();
            if (name.length < 2 || invalidPattern.test(name)) return false;
            const cal = Number(item.cal);
            const carb = Number(item.carb);
            const prot = Number(item.prot);
            const gord = Number(item.gord);
            return (
              Number.isFinite(cal) &&
              cal >= 0 &&
              cal <= 6000 &&
              Number.isFinite(carb) &&
              carb >= 0 &&
              Number.isFinite(prot) &&
              prot >= 0 &&
              Number.isFinite(gord) &&
              gord >= 0
            );
          })
          .map((item: any) => ({
            ...item,
            nome: String(item.nome).trim(),
            quantidade: String(item.quantidade || "1 porção").trim(),
            cal: Math.max(0, Math.round(Number(item.cal))),
            carb: Math.max(0, Math.round(Number(item.carb) * 10) / 10),
            prot: Math.max(0, Math.round(Number(item.prot) * 10) / 10),
            gord: Math.max(0, Math.round(Number(item.gord) * 10) / 10),
          }));

        if (realFoods.length > 0) {
          hasFoods = true;
          const negativeMeta =
            typeof parsed.feedback_meta === "string" &&
            /nenhum alimento|não foi detectado|nao foi detectado|no food|not detected|aucun aliment|não há comida|sem alimento/i.test(
              parsed.feedback_meta,
            );
          parsed.itens = realFoods;
          delete parsed.items;
          if (negativeMeta) {
            parsed.feedback_meta = `Detectei ${realFoods.map((i: any) => i.nome).join(", ")}. Ajusta as porções se necessário.`;
          }
          textoFinal = JSON.stringify(parsed);
        }
      } catch (err) {
        console.warn("[Server] Parsing response text failed:", err);
      }

      if (userId && eligibility) {
        if (hasFoods || deductOnFail) {
          console.log(
            `[Billing] Debitando scan do utilizador ${userId}. Motivo: hasFoods=${hasFoods}, deductOnFail=${deductOnFail}`,
          );
          await deductScan(userId, eligibility, user.accessToken);
        }
      }

      res.json({ result: textoFinal });
    } catch (error: any) {
      console.error("[Server] /api/gemini-scan error:", error);
      res.status(500).json({ error: formatAiError(error) });
    }
  });

  // Endpoint de Calibração Biométrica da Mão
  app.post("/api/calibrate-hand", async (req, res) => {
    const user = await authOr401(req, res);
    if (!user) return;
    try {
      const { base64Data: rawBase64Data, reference_type: referenceType = "card" } =
        req.body || {};

      if (!rawBase64Data) {
        return res.status(400).json({ sucesso: false, erro: "Imagem não fornecida." });
      }

      const parts = (rawBase64Data || "").split(",");
      const base64Data = parts.length > 1 ? parts[1] : parts[0];
      const mimeTypeMatch = parts.length > 1 ? parts[0].match(/:(.*?);/) : null;
      const mimeType = mimeTypeMatch ? mimeTypeMatch[1] : "image/jpeg";

      const promptCalib = `Você é um sistema especialista em visão computacional biométrica, medição óptica e calibração espacial de alta precisão.
O utilizador capturou uma foto de sua mão aberta/espalmada sobre uma superfície plana ao lado de um objeto de referência do tipo: "${referenceType}".

Dimensões físicas padronizadas dos objetos de referência:
- "card": Cartão Plástico Padrão ISO (Crédito, Débito, ID, Cidadão) -> Largura exata = 85.60 mm (8.56 cm), Altura = 53.98 mm (5.40 cm).
- "coin_2eur": Moeda de 2 Euros -> Diâmetro exato = 25.75 mm (2.575 cm).
- "coin_1real": Moeda de 1 Real Brasileiro -> Diâmetro exato = 27.00 mm (2.70 cm).
- "coin_1eur": Moeda de 1 Euro -> Diâmetro exato = 23.25 mm (2.325 cm).
- "bottle_cap": Tampa de garrafa PET padrão -> Diâmetro = 28.00 mm (2.80 cm).
- "ruler": Régua ou fita métrica com graduação em centímetros/milímetros.

INSTRUÇÕES DE ANÁLISE:
1. Detecte o objeto de referência na imagem e meça seus pixels de largura/diâmetro para definir a relação Pixels por Milímetro (PPM).
2. Detecte a mão humana aberta do usuário posicionada no mesmo plano focal.
3. Meça com precisão biométrica em centímetros (com uma casa decimal):
   - "comprimento_cm": Distância linear do início do pulso (vinco da base da mão) até o ápice da ponta do dedo médio (geralmente entre 15.5 cm e 22.0 cm para adultos).
   - "largura_palma_cm": Largura transversal da palma medida na base dos nós dos dedos (geralmente entre 6.8 cm e 9.8 cm).
   - "largura_indicador_cm": Largura média do dedo indicador (geralmente entre 1.6 cm e 2.3 cm).
4. Verifique a coerência anatômica da mão humana.
5. Calcule um índice de confiança da detecção (0 a 100%).

Retorne ESTRITAMENTE um objeto JSON no seguinte formato (sem blocos de código markdown desnecessários):
{
  "sucesso": true,
  "comprimento_cm": 18.5,
  "largura_palma_cm": 8.2,
  "largura_indicador_cm": 1.9,
  "objeto_detectado": "Cartão Bancário",
  "confianca_percentual": 96,
  "mensagem": "Calibração concluída com altíssima precisão! A sua mão mede 18.5 cm de comprimento e 8.2 cm de largura.",
  "dicas": [
    "Ao escanear um prato de comida, posicione sua mão aberta ao lado do prato para que a IA use a sua escala real.",
    "Mantenha a câmera paralela ao prato (ângulo superior) para garantir máxima precisão das gramas."
  ]
}

Se a mão ou o objeto não puderem ser identificados com segurança, faltar algum elemento ou a imagem estiver inadequada, retorne ESTRITAMENTE:
{
  "sucesso": false,
  "motivo_falha": "objeto_ausente" | "mao_ausente" | "imagem_escura" | "mao_fechada" | "objeto_errado" | "distancia_incorreta" | "outro",
  "titulo_erro": "Título curto e claro em português (ex: 'Cartão não encontrado na imagem', 'Mão fora do enquadramento', 'Imagem muito escura ou borrada')",
  "erro": "Explicação detalhada e amigável em português (PT) sobre exatamente o que impediu a verificação da mão (ex: 'Não encontramos o cartão de referência ao lado da sua mão', 'A mão precisa estar aberta sobre a mesa para calcularmos os dedos', etc.)",
  "dica_correcao": "Orientação prática e direta de como posicionar a mão e o objeto na próxima foto para dar certo."
}`;

      const { text: textoIA, provider: modelUsed } = await visionJsonCall({ prompt: promptCalib, mimeType, data: base64Data, maxTokens: 1024 });

      console.log(`[calibrate-hand] Sucesso utilizando modelo: ${modelUsed}`);

      const responseText = textoIA || "";
      const cleanJson = responseText.replace(/```json\n?|\n?```/g, "").trim();
      const parsedResult = JSON.parse(cleanJson);

      res.json(parsedResult);
    } catch (err: any) {
      console.error("[Server] /api/calibrate-hand error:", err);
      res.status(500).json({
        sucesso: false,
        erro: formatAiError(err),
      });
    }
  });

  // Edge function proxy
  app.post("/api/edge", async (req, res) => {
    try {
      console.log("[Server] /api/edge received request:", req.body?.name);
      // password-reset é público por desenho (código enviado por e-mail);
      // todas as outras funções exigem sessão e o user_id é o do token.
      let accessToken: string | undefined;
      if (req.body?.name !== "password-reset") {
        const user = await authOr401(req, res);
        if (!user) return;
        accessToken = user.accessToken;
        req.body = {
          ...req.body,
          body: { ...(req.body?.body || {}), user_id: user.id },
        };
      }
      const result = await invokeEdgeInternal({ ...req.body, accessToken });
      res.json(result);
    } catch (error: unknown) {
      console.error("[Server] /api/edge error:", error);
      const msg = formatAiError(error);
      res.status(500).json({ error: msg });
    }
  });

  // Notifications
  app.post("/api/notifications/send", async (req, res) => {
    const user = await authOr401(req, res);
    if (!user) return;
    try {
      const { targetUserId, title, body, data, customData } = req.body || {};
      if (targetUserId !== user.id && !(await isAdminUser(user.id, user.accessToken))) {
        return res
          .status(403)
          .json({ error: "Só pode enviar notificações para si próprio." });
      }
      const fcmPayloadData = data || customData || {};
      if (!targetUserId) {
        return res.status(400).json({ error: "O campo targetUserId é obrigatório." });
      }

      console.log(
        `[Push] Tentando enviar notificação para utilizador ${targetUserId}: ${title} - ${body}`,
      );

      const admin = supabaseAdmin;
      if (!admin) {
        return res.status(500).json({ error: "Supabase Admin não disponível." });
      }

      const { data: recipientProfile, error: profileError } = await (admin as any)
        .from("profiles")
        .select("fcm_token, nome")
        .eq("id", targetUserId)
        .maybeSingle();

      if (profileError || !recipientProfile) {
        console.error("[Push] Erro ao buscar perfil do destinatário:", profileError);
        return res.status(404).json({ error: "Perfil do destinatário não encontrado." });
      }

      const fcmToken = recipientProfile.fcm_token;
      if (!fcmToken) {
        console.warn(`[Push] Utilizador ${targetUserId} não tem FCM token cadastrado.`);
        return res.json({
          success: false,
          message: "Destinatário não tem fcm_token registrado no perfil.",
        });
      }

      const type = (fcmPayloadData.type as PushType) || "bell";
      const sent = await sendFcmPush({
        token: fcmToken,
        title: title || "Sar Scan",
        body: body || "",
        type,
        url: typeof fcmPayloadData.url === "string" ? fcmPayloadData.url : "/",
        data: Object.fromEntries(
          Object.entries(fcmPayloadData).map(([k, v]) => [k, String(v)]),
        ),
      });
      if (!sent.configured) {
        return res.json({ success: false, message: "Push Firebase não configurado: falta FIREBASE_SERVICE_ACCOUNT_JSON na BD privada Supabase." });
      }
      const fcmResultLog = sent;
      res.json({ success: true, fcmResult: fcmResultLog });
    } catch (error: unknown) {
      console.error("[Push] Erro crítico no envio da notificação:", error);
      const msg = error instanceof Error ? error.message : "Erro desconhecido";
      res.status(500).json({ error: msg });
    }
  });

  // Web Push: chave pública VAPID (BD privada) + guardar subscrição.
  app.get("/api/push/vapid-public", async (req, res) => {
    const user = await authOr401(req, res);
    if (!user) return;
    const key = await vapidPublicKey();
    if (!key) return res.status(503).json({ error: "VAPID não configurado." });
    res.json({ key });
  });
  app.post("/api/push/subscribe", async (req, res) => {
    const user = await authOr401(req, res);
    if (!user) return;
    const sub = req.body?.subscription;
    if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth)
      return res.status(400).json({ error: "Subscrição inválida." });
    try {
      const parsed = new URL(String(sub.endpoint));
      const host = parsed.hostname.toLowerCase();
      const allowedHost =
        host === "fcm.googleapis.com" ||
        host.endsWith(".googleapis.com") ||
        host.endsWith(".push.services.mozilla.com") ||
        host.endsWith(".push.apple.com") ||
        host.endsWith(".notify.windows.com");
      if (parsed.protocol !== "https:" || !allowedHost) {
        return res.status(400).json({ error: "Endpoint push não permitido." });
      }
    } catch {
      return res.status(400).json({ error: "Endpoint push inválido." });
    }
    const admin = supabaseAdmin as any;
    if (!admin) return res.status(500).json({ error: "Supabase Admin não disponível." });
    const { error } = await admin.from("push_tokens").upsert(
      { user_id: user.id, token: JSON.stringify(sub), platform: "web" },
      { onConflict: "user_id,token" },
    );
    if (error) return res.status(500).json({ error: "Não consegui guardar a subscrição." });
    res.json({ success: true });
  });

  // Relay efémero para figurinhas, GIFs e fotos: passa pelo servidor / Storage
  // apenas durante a entrega e é apagado mal os destinatários confirmam
  // (ou ao expirar), sem entulhar a base de dados.
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  type TransientStickerEntry = {
    id: string;
    conversationId: string;
    senderId: string;
    name: string;
    kind: "sticker" | "photo";
    src: string;
    storagePath?: string;
    allowedMembers: Set<string>;
    pendingRecipients: Set<string>;
    hasExplicitRecipients: boolean;
    expiresAt: number;
  };
  const transientStickerRelay = new Map<string, TransientStickerEntry>();
  const STICKER_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
  const STORAGE_PATH_RE = /^[0-9a-f-]{36}\/chat-media\/[a-zA-Z0-9_.-]{4,96}$/i;
  const STICKER_DATA_RE = /^data:image\/(?:webp|png|jpeg|gif);base64,[A-Za-z0-9+/=]+$/;
  const STICKER_TTL_MS = 24 * 60 * 60 * 1000;
  const MAX_RELAY_STICKERS = 1000;
  const pruneStickerRelay = () => {
    const now = Date.now();
    for (const [k, v] of transientStickerRelay.entries()) {
      if (v.expiresAt <= now) transientStickerRelay.delete(k);
    }
    while (transientStickerRelay.size > MAX_RELAY_STICKERS) {
      const oldest = transientStickerRelay.keys().next().value;
      if (!oldest) break;
      transientStickerRelay.delete(oldest);
    }
  };

  app.post("/api/community/stickers", async (req, res) => {
    const user = await authOr401(req, res);
    if (!user) return;
    try {
      const { id, conversationId, name, src, kind, storagePath } = req.body || {};
      const mediaKind: "sticker" | "photo" = kind === "photo" ? "photo" : "sticker";
      const maxLen = mediaKind === "photo" ? 4_500_000 : 3_000_000;
      if (typeof id !== "string" || !STICKER_ID_RE.test(id)) {
        return res.status(400).json({ error: "ID de mídia inválido." });
      }
      if (typeof conversationId !== "string" || !UUID_RE.test(conversationId)) {
        return res.status(400).json({ error: "conversationId inválido." });
      }
      const validStoragePath =
        typeof storagePath === "string" && STORAGE_PATH_RE.test(storagePath) ? storagePath : undefined;
      if (!validStoragePath && (typeof src !== "string" || src.length > maxLen || !STICKER_DATA_RE.test(src))) {
        return res.status(400).json({
          error:
            mediaKind === "photo"
              ? "Foto inválida ou demasiado grande."
              : "Imagem da figurinha inválida ou demasiado grande.",
        });
      }
      const db = (hasServiceRoleKey()
        ? supabaseAdmin
        : createSupabaseUserClient(user.accessToken)) as any;
      let memberIds: string[] = [];
      let verifiedMember = false;
      const { data: memberRows, error: memErr } = await db
        .from("conversation_members")
        .select("user_id")
        .eq("conversation_id", conversationId);
      if (!memErr && Array.isArray(memberRows)) {
        memberIds = memberRows.map((r: { user_id: string }) => String(r.user_id));
        verifiedMember = memberIds.includes(user.id);
      }
      if (!verifiedMember) {
        try {
          const { data: rpcAllowed } = await db.rpc("is_conversation_member", {
            p_conversation_id: conversationId,
            p_user_id: user.id,
          });
          if (rpcAllowed === true) verifiedMember = true;
        } catch {
          /* ignora se RPC indisponível */
        }
      }
      if (!verifiedMember) {
        try {
          const { data: convRow } = await db
            .from("conversations")
            .select("id,created_by")
            .eq("id", conversationId)
            .maybeSingle();
          if (convRow?.id) verifiedMember = true;
        } catch {
          /* ignora */
        }
      }
      if (!verifiedMember) {
        if (memErr) {
          console.warn("[Stickers] erro ao validar membros:", memErr.message);
        }
        return res.status(403).json({ error: "Sem permissão nesta conversa." });
      }
      if (!memberIds.includes(user.id)) memberIds.push(user.id);
      const pending = new Set(memberIds.filter((uid) => uid !== user.id));

      // Se recebeu data URL sem storagePath, tenta subir para o bucket efémero
      // scan-photos para que funcione entre instâncias serverless também.
      let resolvedStoragePath = validStoragePath;
      if (!resolvedStoragePath && typeof src === "string" && STICKER_DATA_RE.test(src)) {
        try {
          const commaIdx = src.indexOf(",");
          const header = src.slice(0, commaIdx);
          const b64 = src.slice(commaIdx + 1);
          const mime = header.match(/^data:(image\/[a-z0-9+.-]+);base64$/i)?.[1] || "image/webp";
          const ext = mime === "image/gif" ? "gif" : mime === "image/png" ? "png" : mime === "image/jpeg" ? "jpg" : "webp";
          const candidatePath = `${user.id}/chat-media/${id}.${ext}`;
          const buf = Buffer.from(b64, "base64");
          const { error: upErr } = await db.storage
            .from("scan-photos")
            .upload(candidatePath, buf, { contentType: mime, upsert: true, cacheControl: "3600" });
          if (!upErr) resolvedStoragePath = candidatePath;
        } catch {
          /* fallback para memória se bucket falhar */
        }
      }

      pruneStickerRelay();
      transientStickerRelay.set(id, {
        id,
        conversationId,
        senderId: user.id,
        name: typeof name === "string" ? name.trim().slice(0, 40) || "Mídia" : "Mídia",
        kind: mediaKind,
        src: typeof src === "string" ? src : "",
        storagePath: resolvedStoragePath,
        allowedMembers: new Set(memberIds),
        pendingRecipients: pending,
        hasExplicitRecipients: pending.size > 0,
        expiresAt: Date.now() + STICKER_TTL_MS,
      });
      res.json({ ok: true, id, storagePath: resolvedStoragePath });
    } catch (err: any) {
      console.warn("[Stickers] erro inesperado:", err?.message || err);
      res.status(500).json({ error: "Falha no relay da mídia." });
    }
  });

  app.get("/api/community/stickers/:id", async (req, res) => {
    const user = await authOr401(req, res);
    if (!user) return;
    const id = req.params.id;
    if (!id || !STICKER_ID_RE.test(id)) {
      return res.status(400).json({ error: "ID inválido." });
    }
    pruneStickerRelay();
    const entry = transientStickerRelay.get(id);
    const querySp =
      typeof req.query.sp === "string" && STORAGE_PATH_RE.test(req.query.sp)
        ? req.query.sp
        : undefined;
    if (!entry && !querySp) {
      return res.status(404).json({ error: "Mídia já entregue ou expirada." });
    }

    const db = (hasServiceRoleKey()
      ? supabaseAdmin
      : createSupabaseUserClient(user.accessToken)) as any;

    if (entry) {
      let allowed = entry.allowedMembers.has(user.id) || entry.senderId === user.id;
      if (!allowed) {
        try {
          const { data: rpcAllowed } = await db.rpc("is_conversation_member", {
            p_conversation_id: entry.conversationId,
            p_user_id: user.id,
          });
          if (rpcAllowed === true) {
            allowed = true;
            entry.allowedMembers.add(user.id);
          }
        } catch {
          /* ignora */
        }
      }
      if (!allowed) {
        return res.status(403).json({ error: "Sem permissão." });
      }
    }

    let srcOut = entry?.src || "";
    const targetSp = entry?.storagePath || querySp;
    if (!srcOut && targetSp) {
      try {
        const { data: blob, error: dlErr } = await db.storage.from("scan-photos").download(targetSp);
        if (!dlErr && blob) {
          const ab = await blob.arrayBuffer();
          const mime =
            blob.type ||
            (targetSp.endsWith(".gif")
              ? "image/gif"
              : targetSp.endsWith(".png")
                ? "image/png"
                : targetSp.endsWith(".jpg")
                  ? "image/jpeg"
                  : "image/webp");
          srcOut = `data:${mime};base64,${Buffer.from(ab).toString("base64")}`;
        }
      } catch {
        /* fallback null */
      }
    }

    if (!srcOut) {
      return res.status(404).json({ error: "Mídia já entregue ou expirada." });
    }

    const payload = {
      id,
      name: entry?.name || "Mídia",
      kind: entry?.kind || "sticker",
      src: srcOut,
    };

    if (req.query.ack !== "0" && entry && entry.senderId !== user.id) {
      let fullyDelivered = false;
      if (entry.hasExplicitRecipients) {
        entry.pendingRecipients.delete(user.id);
        if (entry.pendingRecipients.size === 0) {
          transientStickerRelay.delete(id);
          fullyDelivered = true;
        }
      } else {
        transientStickerRelay.delete(id);
        fullyDelivered = true;
      }
      if (fullyDelivered && entry.storagePath && hasServiceRoleKey()) {
        void (supabaseAdmin as any).storage
          .from("scan-photos")
          .remove([entry.storagePath])
          .catch(() => undefined);
      }
    }
    res.json(payload);
  });

  // Confirma entrega de mídia no destinatário e limpa do servidor/Storage
  app.post("/api/community/media-ack", async (req, res) => {
    const user = await authOr401(req, res);
    if (!user) return;
    try {
      const { ids, paths, conversationId, isGroup } = req.body || {};
      const idList = Array.isArray(ids)
        ? ids.filter((x: unknown): x is string => typeof x === "string" && STICKER_ID_RE.test(x)).slice(0, 24)
        : [];
      const pathList = Array.isArray(paths)
        ? paths.filter((x: unknown): x is string => typeof x === "string" && STORAGE_PATH_RE.test(x)).slice(0, 24)
        : [];

      const db = (hasServiceRoleKey()
        ? supabaseAdmin
        : createSupabaseUserClient(user.accessToken)) as any;

      if (typeof conversationId === "string" && UUID_RE.test(conversationId)) {
        try {
          const { data: rpcAllowed } = await db.rpc("is_conversation_member", {
            p_conversation_id: conversationId,
            p_user_id: user.id,
          });
          if (rpcAllowed === false) {
            return res.status(403).json({ error: "Sem permissão nesta conversa." });
          }
        } catch {
          /* ignora se RPC indisponível */
        }
      }

      const pathsToRemove = new Set<string>();
      for (const id of idList) {
        const entry = transientStickerRelay.get(id);
        if (entry && entry.senderId !== user.id) {
          if (entry.hasExplicitRecipients) {
            entry.pendingRecipients.delete(user.id);
            if (entry.pendingRecipients.size === 0) {
              transientStickerRelay.delete(id);
              if (entry.storagePath) pathsToRemove.add(entry.storagePath);
            }
          } else {
            transientStickerRelay.delete(id);
            if (entry.storagePath) pathsToRemove.add(entry.storagePath);
          }
        }
        try {
          const userDb = createSupabaseUserClient(user.accessToken) as any;
          const { data: deletedPath } = await userDb.rpc("ack_transient_chat_media", { p_id: id });
          if (typeof deletedPath === "string" && STORAGE_PATH_RE.test(deletedPath)) {
            pathsToRemove.add(deletedPath);
          }
        } catch {
          /* ignora se RPC ainda não existir na BD */
        }
      }

      if (!isGroup) {
        for (const sp of pathList) {
          const ownerPrefix = sp.split("/")[0];
          if (hasServiceRoleKey() || ownerPrefix === user.id) {
            pathsToRemove.add(sp);
          }
        }
      }

      const removed: string[] = [];
      if (pathsToRemove.size > 0) {
        const arr = [...pathsToRemove];
        if (hasServiceRoleKey()) {
          const { error: rmErr } = await (supabaseAdmin as any).storage
            .from("scan-photos")
            .remove(arr);
          if (!rmErr) removed.push(...arr);
        } else {
          const ownPaths = arr.filter((p) => p.split("/")[0] === user.id);
          if (ownPaths.length > 0) {
            const { error: rmErr } = await db.storage.from("scan-photos").remove(ownPaths);
            if (!rmErr) removed.push(...ownPaths);
          }
        }
      }

      res.json({ ok: true, removed });
    } catch {
      res.status(500).json({ error: "Falha ao limpar mídia entregue." });
    }
  });

  // Push Comunidade: chamada/convite corrida/mensagem acorda o telemóvel
  // (FCM prioridade alta, canal urgente). Só entre amigos aceites ou
  // participantes da mesma corrida — nunca spam para estranhos.
  app.post("/api/community/notify", async (req, res) => {
    const user = await authOr401(req, res);
    if (!user) return;
    try {
      const { targetUserId, kind, title, body, url, conversationId, seq, video, callId } = req.body || {};
      const safeCallId = typeof callId === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(callId) ? callId : "";
      if (!targetUserId || typeof targetUserId !== "string" || !UUID_RE.test(targetUserId) || targetUserId === user.id)
        return res.status(400).json({ error: "targetUserId inválido." });
      if (conversationId && (typeof conversationId !== "string" || !UUID_RE.test(conversationId)))
        return res.status(400).json({ error: "conversationId inválido." });
      const admin = supabaseAdmin as any;
      if (!admin) return res.status(500).json({ error: "Supabase Admin não disponível." });
      const [
        { data: fr },
        { data: pendingFr },
        { data: mine },
        { data: members },
        { data: inCall },
        { data: prof },
        { data: sender },
        { data: senderCp },
        { data: msgRow },
        { data: convRow },
      ] = await Promise.all([
        admin.from("friendships").select("id")
          .eq("status", "accepted")
          .or(`and(requester_id.eq.${user.id},addressee_id.eq.${targetUserId}),and(requester_id.eq.${targetUserId},addressee_id.eq.${user.id})`)
          .maybeSingle(),
        kind === "friend_request"
          ? admin.from("friendships").select("id")
              .eq("status", "pending")
              .eq("requester_id", user.id)
              .eq("addressee_id", targetUserId)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        admin.from("run_participants").select("run_id").eq("user_id", user.id),
        conversationId
          ? admin.from("conversation_members").select("user_id").eq("conversation_id", conversationId).in("user_id", [user.id, targetUserId])
          : Promise.resolve({ data: null }),
        kind === "call"
          ? admin.from("active_calls").select("id").eq("status", "connected").or(`caller_id.eq.${targetUserId},receiver_id.eq.${targetUserId}`).neq("caller_id", user.id).neq("receiver_id", user.id).limit(1)
          : Promise.resolve({ data: null }),
        admin.from("profiles").select("fcm_token,nome").eq("id", targetUserId).maybeSingle(),
        admin.from("profiles").select("nome,avatar_url").eq("id", user.id).maybeSingle(),
        admin.from("community_profiles").select("display_name,avatar_url").eq("user_id", user.id).maybeSingle(),
        kind === "message" && conversationId && seq
          ? admin.from("community_messages").select("body").eq("conversation_id", conversationId).eq("seq", Number(seq)).eq("sender_id", user.id).maybeSingle()
          : Promise.resolve({ data: null }),
        kind === "message" && conversationId
          ? admin.from("conversations").select("kind,title").eq("id", conversationId).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);
      let allowed = !!fr || !!(kind === "friend_request" && pendingFr);
      if (!allowed && conversationId) {
        allowed = (members ?? []).length >= 2;
      }
      if (!allowed) {
        const runIds = (mine ?? []).map((r: any) => r.run_id);
        if (runIds.length) {
          const { data: theirs } = await admin.from("run_participants").select("run_id")
            .eq("user_id", targetUserId).in("run_id", runIds).maybeSingle();
          allowed = !!theirs;
        }
      }
      if (!allowed) return res.status(403).json({ error: "Só amigos ou participantes da mesma corrida." });
      // Destinatário já em chamada (connected com outra pessoa): a
      // notificação continua a aparecer normalmente, mas quem liga
      // sabe já que está "em outra chamada" (busy na resposta).
      const busy = !!(kind === "call" && inCall && inCall.length);
      const stripFormattingServer = (raw: string): string => {
        if (!raw) return "";
        return raw
          .replace(/```(?:\w+)?\n?([\s\S]*?)```/g, (_, inner: string) => inner.trim() || "[código]")
          .replace(/\|\|([^|\n]+?)\|\|/g, "••••••")
          .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, "$1")
          .replace(/`([^`\n]+)`/g, "$1")
          .replace(/__([^_\n]+?)__/g, "$1")
          .replace(/==([^=\n]+?)==/g, "$1")
          .replace(/\*([^*\n]+?)\*/g, "$1")
          .replace(/~([^~\n]+?)~/g, "$1")
          .replace(/(^|[\s([{"'])(_)([^_\n]+?)(_)(?=$|[\s.,!?;:)\]}"'])/g, "$1$3")
          .split("\n")
          .map((line) => line.replace(/^(?:>\s+|-\s+|#\s+)/, ""))
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
      };

      let type: PushType =
        kind === "call" || kind === "call-ended"
          ? "call"
          : kind === "run"
            ? "flame"
            : kind === "friend_request"
              ? "friend"
              : kind === "group_invite"
                ? "group"
                : kind === "message"
                  ? "message"
                  : "bell";
      // Mensagem: título = quem enviou, corpo limpo e tipo de ícone específico.
      let pushTitle = String(title || "Sar Scan Comunidade").slice(0, 80);
      let pushBody = String(body || "").slice(0, 180);
      // Nome real de quem liga/envia (perfil) — notificação nativa:
      // "X está a ligar-te" / mensagem/convite com nome e foto do remetente.
      const senderName = String(senderCp?.display_name || sender?.nome || "Sar Scan").slice(0, 60);
      const rawAvatar = String(sender?.avatar_url || senderCp?.avatar_url || "");
      const callerAvatar = /^https:\/\//.test(rawAvatar) ? rawAvatar.slice(0, 500) : "";
      if (kind === "message") {
        pushTitle = convRow?.kind === "group" && convRow?.title
          ? `${senderName} · ${String(convRow.title).slice(0, 40)}`
          : senderName;
        // Texto exato (Zerox): confirmar na BD (cópia temporária) que a
        // mensagem é mesmo deste remetente/conversa antes de a pôr no push.
        const rawPushText = (msgRow?.body
          ? String(msgRow.body).replace(/^__SAR_REPLY__\{[^\n]*\}\n/, "")
          : String(body || "").replace(/^__SAR_REPLY__\{[^\n]*\}\n/, "")).trim();
        if (rawPushText.startsWith("__SAR_CALL_LOG__") || rawPushText.startsWith("__SAR_REACT__")) {
          return res.json({ success: true, skipped: true, busy });
        }
        if (rawPushText.startsWith("__SAR_EMOJI__")) {
          type = "sticker";
          try {
            const st = JSON.parse(rawPushText.slice(13)) as { name?: string; sp?: string; src?: string };
            const isGif = /\.gif($|\?)/i.test(String(st.sp || "")) || /^data:image\/gif/i.test(String(st.src || ""));
            const labelName = String(st.name || "").trim().slice(0, 40);
            pushBody = isGif
              ? (labelName ? `GIF · ${labelName}` : "Figurinha GIF")
              : (labelName && labelName !== "Figurinha" ? `Figurinha · ${labelName}` : "Figurinha");
          } catch {
            pushBody = "Figurinha";
          }
        } else if (rawPushText.startsWith("__SAR_MEDIA__")) {
          type = "photo";
          try {
            const m = JSON.parse(rawPushText.slice(13)) as {
              kind?: string;
              items?: { isGif?: boolean }[];
              viewOnce?: boolean;
              caption?: string;
            };
            const cleanCap = m.caption ? stripFormattingServer(m.caption).slice(0, 120) : "";
            if (m.viewOnce) {
              pushBody = "Foto · Visualização única";
            } else {
              const items = Array.isArray(m.items) ? m.items : [];
              const count = items.length || 1;
              if (m.kind === "album" && count > 1) {
                pushBody = cleanCap ? `${count} fotos · ${cleanCap}` : `Álbum (${count} fotos)`;
              } else if (items[0]?.isGif) {
                pushBody = cleanCap ? `GIF · ${cleanCap}` : "GIF";
              } else {
                pushBody = cleanCap ? `Foto · ${cleanCap}` : "Foto";
              }
            }
          } catch {
            pushBody = "Foto";
          }
        } else if (rawPushText.startsWith("SARLOC:")) {
          type = "location";
          pushBody = "Localização partilhada";
        } else {
          type = "message";
          pushBody = stripFormattingServer(rawPushText).slice(0, 500) || "Enviou-te uma mensagem na Comunidade.";
        }
      } else if (kind === "call") {
        pushTitle = `${senderName} está a ligar-te`;
        pushBody = video ? "Chamada de vídeo Sar Scan" : "Chamada de voz Sar Scan";
      } else if (kind === "call-ended") {
        pushTitle = "Chamada terminada";
        pushBody = `${senderName} cancelou a chamada.`;
      } else if (kind === "friend_request") {
        pushTitle = `Pedido de amizade de ${senderName}`;
        pushBody = "Toca para ver e responder ao pedido na Comunidade.";
      } else if (kind === "run") {
        pushTitle = `Convite de corrida de ${senderName}`;
        pushBody = String(body || "Convidou-te para uma corrida na Comunidade.").slice(0, 180);
      } else if (kind === "group_invite") {
        pushTitle = `Convite para grupo de ${senderName}`;
        pushBody = String(body || `Convidou-te para o grupo "${title || "Grupo Sar Scan"}". Toca para aceitar ou recusar.`).slice(0, 180);
      }
      const pushUrl = kind === "message" && conversationId
        ? `/comunidade?seccao=mensagens&conversa=${conversationId}&pessoa=${user.id}`
        : kind === "call" || kind === "call-ended"
          ? `/comunidade?seccao=mensagens&pessoa=${user.id}`
          : kind === "friend_request"
            ? `/comunidade?seccao=amigos`
            : kind === "run"
              ? (conversationId ? `/comunidade?seccao=mensagens&conversa=${conversationId}` : "/comunidade?seccao=corridas")
              : kind === "group_invite"
                ? `/comunidade?seccao=mensagens`
                : typeof url === "string" && url.startsWith("/") ? url : "/comunidade";
      // Web Push + FCM EM PARALELO (Zerox: sem demora).
      const webIconPath = `/assets/push/${type}.svg`;
      const webPromise = (async () => {
        let ok = false;
        const { data: subs } = await admin.from("push_tokens").select("token")
          .eq("user_id", targetUserId).eq("platform", "web");
        await Promise.allSettled((subs ?? []).map(async (row: any) => {
          try {
            const r = await sendWebPush(JSON.parse(row.token), {
              notification: { title: pushTitle, body: pushBody, icon: callerAvatar || webIconPath, badge: webIconPath },
              data: { type, kind: String(kind || "community"), url: pushUrl, fromUserId: user.id, callId: safeCallId, callerName: senderName, callerAvatar, conversationId: String(conversationId || ""), seq: String(seq || ""), video: video ? "1" : "0", groupTitle: convRow?.kind === "group" ? String(convRow.title || "") : "" },
            });
            if (r.success) ok = true;
            if (r.gone) await admin.from("push_tokens").delete().eq("user_id", targetUserId).eq("token", row.token);
          } catch { /* subscrição inválida */ }
        }));
        return ok;
      })();
      const fcmPromise = prof?.fcm_token ? sendFcmPush({
        token: prof.fcm_token,
        title: pushTitle,
        body: pushBody,
        type: type as PushType,
        url: pushUrl,
        data: { kind: String(kind || "community"), fromUserId: user.id, callId: safeCallId, callerName: senderName, callerAvatar, title: pushTitle, body: pushBody, conversationId: String(conversationId || ""), seq: String(seq || ""), video: video ? "1" : "0", groupTitle: convRow?.kind === "group" ? String(convRow.title || "") : "" },
        dataOnly: kind === "call" || kind === "call-ended" || kind === "message" || kind === "friend_request" || kind === "run" || kind === "group_invite",
      }) : Promise.resolve(null);
      const [webSent, sent] = await Promise.all([webPromise, fcmPromise]);
      if (!sent) return res.json({ success: webSent, web: webSent, busy, message: webSent ? undefined : "Sem token push registado." });
      if (!sent.configured && !webSent)
        return res.json({ success: false, message: "Push Firebase não configurado: falta FIREBASE_SERVICE_ACCOUNT_JSON na BD privada Supabase." });
      res.json({ success: sent.success || webSent, web: webSent, busy });
    } catch (error: unknown) {
      console.error("[Push] community/notify erro:", error);
      res.status(500).json({ error: "community notify failed" });
    }
  });

  // Push automático de água (servidor, app fechada): pg_cron na BD
  // Supabase chama este endpoint a cada minuto (sem cron Vercel, sem
  // chaves na Vercel; CRON_SECRET em private.ai_provider_keys).
  // FCM data-only kind=water: nativo mostra só se o lembrete local
  // NÃO estiver agendado (sem duplicar); Web Push cobre PWA.
  app.get("/api/notifications/water-cron", async (req, res) => {
    const { getServerSecret } = await import("./server-secrets.server.js");
    const secret = await getServerSecret("CRON_SECRET");
    if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
      return res.status(401).json({ error: "Unauthorized" });
    }
    try {
      const admin = supabaseAdmin as any;
      if (!admin) return res.status(500).json({ error: "Supabase Admin não disponível." });
      let { data: rows, error } = await admin
        .from("profiles")
        .select("id, fcm_token, water_reminder_times, water_reminder_timezone, last_water_push_slot, water_reminder_mode")
        .eq("water_reminder_active", true);
      if (error) {
        ({ data: rows, error } = await admin
          .from("profiles")
          .select("id, fcm_token, water_reminder_times, water_reminder_timezone, last_water_push_slot")
          .eq("water_reminder_active", true));
      }
      if (error) return res.json({ success: false, message: error.message });
      const now = new Date();
      const dueRows: Array<{ id: string; fcm_token: string | null; slotKey: string; slot: string; mode: string }> = [];
      for (const row of rows ?? []) {
        const tz = row.water_reminder_timezone || "Europe/Lisbon";
        const parts = new Intl.DateTimeFormat("en-GB", {
          timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false,
          year: "numeric", month: "2-digit", day: "2-digit",
        }).formatToParts(now);
        const get = (t: string) => parts.find((x) => x.type === t)?.value ?? "";
        const hhmm = `${get("hour")}:${get("minute")}`;
        const today = `${get("year")}-${get("month")}-${get("day")}`;
        const times: string[] = Array.isArray(row.water_reminder_times) ? row.water_reminder_times : [];
        const slot = times.find((t) => {
          const [h, m] = t.split(":").map(Number);
          const [ch, cm] = hhmm.split(":").map(Number);
          const diff = ch * 60 + cm - (h * 60 + m);
          return diff >= 0 && diff < 5;
        });
        if (!slot) continue;
        const slotKey = `${today} ${slot}`;
        if (row.last_water_push_slot === slotKey) continue;
        const mode = row.water_reminder_mode === "alarm" ? "alarm" : "notification";
        dueRows.push({ id: row.id, fcm_token: row.fcm_token ?? null, slotKey, slot, mode });
      }
      let sentCount = 0;
      const BATCH_SIZE = 10;
      for (let i = 0; i < dueRows.length; i += BATCH_SIZE) {
        const batch = dueRows.slice(i, i + BATCH_SIZE);
        const results = await Promise.allSettled(
          batch.map(async (item) => {
            const title = "Hora de beber água!";
            const body = "Mantenha o corpo hidratado para acelerar o metabolismo.";
            const fcm = item.fcm_token ? await sendFcmPush({
              token: item.fcm_token,
              title, body, type: "water", url: "/perfil",
              dataOnly: true,
              data: { kind: "water", slot: item.slot, mode: item.mode },
            }) : { success: false };
            let webOk = false;
            const { data: subs } = await admin.from("push_tokens").select("token")
              .eq("user_id", item.id).eq("platform", "web");
            await Promise.allSettled((subs ?? []).map(async (row: any) => {
              try {
                const r = await sendWebPush(JSON.parse(row.token), {
                  notification: { title, body },
                  data: { type: "water", kind: "water", url: "/perfil", slot: item.slot, mode: item.mode },
                });
                if (r.success) webOk = true;
                if (r.gone) await admin.from("push_tokens").delete().eq("user_id", item.id).eq("token", row.token);
              } catch { /* subscrição inválida */ }
            }));
            if (fcm.success || webOk) {
              await admin
                .from("profiles")
                .update({ last_water_push_slot: item.slotKey })
                .eq("id", item.id);
              return true;
            }
            return false;
          }),
        );
        for (const r of results) {
          if (r.status === "fulfilled" && r.value) sentCount += 1;
        }
      }
      res.json({ success: true, sent: sentCount });
    } catch (error: unknown) {
      console.error("[Push] water-cron erro:", error);
      res.status(500).json({ error: "water-cron failed" });
    }
  });

  app.get("/api/account/deletion-cron", async (req, res) => {
    const { getServerSecret } = await import("./server-secrets.server.js");
    const secret = await getServerSecret("CRON_SECRET");
    if (!secret || req.headers.authorization !== `Bearer ${secret}`) return res.status(401).json({ error: "Unauthorized" });
    try { res.json({ success: true, ...(await processAccountDeletions()) }); }
    catch (error: any) { console.error("[AccountDeletion] cron", error?.message); res.status(500).json({ error: "account deletion failed" }); }
  });

  // Stripe packs incorporados no navegador (Payment Element, sem redirect)
  const stripeRoute = (handler: (token: string, body: any) => Promise<any>) =>
    async (req: any, res: any) => {
      try {
        const authHeader = req.headers.authorization || "";
        const token = authHeader.startsWith("Bearer ") ? authHeader.substring(7) : req.body?.token || "";
        res.json(await handler(token, req.body || {}));
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : "Erro Stripe";
        res.status(msg.startsWith("Unauthorized") ? 401 : 500).json({ error: msg });
      }
    };

  app.post("/api/stripe/payment-intent", stripeRoute((token, body) =>
    createStripePaymentIntentInternal({ token, plan: body.plan, savePaymentMethod: Boolean(body.savePaymentMethod), method: body.method })));
  app.post("/api/stripe/verify-payment", stripeRoute((token, body) =>
    verifyStripePaymentIntentInternal(token, body.paymentIntentId)));
  app.post("/api/stripe/country-methods", stripeRoute((token, body) =>
    listStripeCountryMethodsInternal({ token, country: body.country })));
  app.post("/api/stripe/payment-methods", stripeRoute((token) =>
    listStripePaymentMethodsInternal({ token })));
  app.post("/api/stripe/setup-intent", stripeRoute((token, body) =>
    createStripeSetupIntentInternal({ token, method: body.method })));
  app.post("/api/stripe/payment-methods/default", stripeRoute((token, body) =>
    setDefaultStripePaymentMethodInternal({ token, paymentMethodId: body.paymentMethodId })));
  app.post("/api/stripe/payment-methods/delete", stripeRoute((token, body) =>
    deleteStripePaymentMethodInternal({ token, paymentMethodId: body.paymentMethodId })));

  // Stripe Verify Session legada (pagamento único antigo)
  app.post("/api/stripe/verify-session", async (req, res) => {
    try {
      const authHeader = req.headers.authorization || "";
      const token = authHeader.startsWith("Bearer ") ? authHeader.substring(7) : authHeader;
      const { sessionId } = req.body || {};
      const result = await verifyStripeSessionInternal(token, sessionId);
      res.json(result);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : "Erro ao verificar sessão Stripe";
      res.status(500).json({ error: msg });
    }
  });

  // Google Play Billing verification route
  app.post("/api/play-billing/verify", async (req, res) => {
    try {
      const authHeader = req.headers.authorization || "";
      const token = authHeader.startsWith("Bearer ") ? authHeader.substring(7) : authHeader;
      const { productId, purchaseToken } = req.body || {};
      const result = await verifyGooglePlayPurchaseInternal({
        token,
        productId,
        purchaseToken,
      });
      res.json(result);
    } catch (error: unknown) {
      console.error("[Play Billing Backend Error]", error);
      const msg = error instanceof Error ? error.message : "Erro desconhecido";
      res.status(500).json({ error: msg });
    }
  });

  // Google Play RTDN (Pub/Sub) — só com segredo partilhado na BD privada.
  app.post("/api/play-billing/rtdn", async (req, res) => {
    try {
      const { getServerSecret } = await import("./server-secrets.server.js");
      const secret = await getServerSecret("GOOGLE_PLAY_RTDN_SECRET");
      if (!secret || req.headers["x-rtdn-secret"] !== secret) {
        return res.status(401).json({ error: "Unauthorized" });
      }
      res.json(await handlePlayRtdnInternal(req.body));
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : "RTDN erro";
      res.status(500).json({ error: msg });
    }
  });

  // Campaign Apply Route (atomic & persistent to prevent duplicate bonuses)
  app.post("/api/campaign/apply", async (req, res) => {
    try {
      const user = await authOr401(req, res);
      if (!user) return;
      const result = await applyCampaignBonusInternal(user.id);
      res.json(result);
    } catch (error: unknown) {
      console.error("[Campaign Apply API Error]", error);
      const msg = error instanceof Error ? error.message : "Erro ao processar bônus da campanha";
      res.status(500).json({ error: msg });
    }
  });

  // Stripe Sync
  app.post("/api/stripe/sync", async (req, res) => {
    try {
      const authHeader = req.headers.authorization || "";
      const headerToken = authHeader.startsWith("Bearer ") ? authHeader.substring(7) : "";
      const result = await syncStripePlansInternal({
        ...req.body,
        token: headerToken || req.body?.token || "",
      });
      res.json(result);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : "Erro desconhecido";
      if (msg.startsWith("Unauthorized")) {
        res.status(401).json({ error: msg });
        return;
      }
      if (msg.includes("Apenas admin")) {
        res.status(403).json({ error: msg });
        return;
      }
      res.status(500).json({ error: msg });
    }
  });

  // Subscription Cancel
  app.post("/api/subscriptions/cancel", async (req, res) => {
    try {
      const authHeader = req.headers.authorization || "";
      const token = authHeader.startsWith("Bearer ") ? authHeader.substring(7) : authHeader;
      const { immediate } = req.body || {};

      const result = await cancelSubscriptionInternal({
        token,
        immediate: Boolean(immediate),
      });
      res.json(result);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : "Erro ao cancelar assinatura";
      if (msg.startsWith("Unauthorized")) {
        res.status(401).json({ error: msg });
        return;
      }
      console.error("[Subscription Cancel Error]", error);
      res.status(500).json({ error: msg });
    }
  });

  // Subscription Sync Status
  app.post("/api/subscriptions/sync-status", async (req, res) => {
    try {
      const authHeader = req.headers.authorization || "";
      const token = authHeader.startsWith("Bearer ") ? authHeader.substring(7) : authHeader;

      const result = await syncSubscriptionStatusInternal({ token });
      res.json(result);
    } catch (error: unknown) {
      const msg =
        error instanceof Error ? error.message : "Erro ao sincronizar status da assinatura";
      if (msg.startsWith("Unauthorized")) {
        res.status(401).json({ error: msg });
        return;
      }
      console.error("[Subscription Sync Error]", error);
      res.status(500).json({ error: msg });
    }
  });

  // Subscription Reactivate
  app.post("/api/subscriptions/reactivate", async (req, res) => {
    try {
      const authHeader = req.headers.authorization || "";
      const token = authHeader.startsWith("Bearer ") ? authHeader.substring(7) : authHeader;

      const result = await reactivateSubscriptionInternal({ token });
      res.json(result);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : "Erro ao reativar assinatura";
      if (msg.startsWith("Unauthorized")) {
        res.status(401).json({ error: msg });
        return;
      }
      console.error("[Subscription Reactivate Error]", error);
      res.status(500).json({ error: msg });
    }
  });

  // Stripe Webhooks
  const webhookHandler = async (req: any, res: any) => {
    try {
      const sig = req.headers["stripe-signature"] as string;
      const rawPayload = req.rawBody
        ? req.rawBody.toString("utf8")
        : typeof req.body === "string"
          ? req.body
          : JSON.stringify(req.body);
      const result = await handleStripeWebhook(rawPayload, sig);
      res.json(result || { received: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : "Erro desconhecido";
      console.error("[Webhook Error]", msg);
      res.status(400).send(msg);
    }
  };

  app.post("/api/public/stripe-webhook", webhookHandler);
  app.post("/api/stripe/webhook", webhookHandler);
  app.post("/api/webhook/stripe", webhookHandler);

  // Qualquer /api desconhecido ou erro não tratado: JSON, nunca HTML.
  app.use("/api", (_req: any, res: any) => {
    res.status(404).json({ error: "Endpoint não encontrado." });
  });
  app.use((err: any, _req: any, res: any, _next: any) => {
    console.error("[Server] erro não tratado:", err);
    if (!res.headersSent) {
      res.status(err?.status || 500).json({
        error: "Ocorreu um erro no servidor. Tenta outra vez.",
      });
    }
  });

  return app;
}
