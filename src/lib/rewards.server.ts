import { supabaseAdmin } from "../integrations/supabase/client.server.js";

// Registo em Perfil > Recompensas de tudo o que é ganho.
// Idempotente na BD por (user_id, source, source_ref): verify +
// webhook da mesma compra geram uma única linha.
export const PLAN_REWARD_LABELS: Record<string, string> = {
  weekly: "Plano Semanal ativado",
  monthly: "Plano Mensal ativado",
  yearly: "Plano Anual ativado",
  credits: "Pacote de 50 scans",
};

export async function recordPlanReward(opts: {
  userId: string;
  source: "stripe_plan" | "google_play_plan";
  sourceRef: string;
  planId: string;
  scans: number;
  renewal?: boolean;
}): Promise<void> {
  try {
    const titulo = opts.renewal
      ? `${PLAN_REWARD_LABELS[opts.planId] ?? "Plano"} — renovação`
      : (PLAN_REWARD_LABELS[opts.planId] ?? "Plano ativado");
    const { error } = await (supabaseAdmin as any).rpc("record_reward", {
      p_user_id: opts.userId,
      p_source: opts.source,
      p_source_ref: opts.sourceRef,
      p_titulo: titulo,
      p_descricao: `Compra do plano registada. Os ${opts.scans} scans do plano já estão no teu saldo.`,
      p_bonus_scans: opts.scans,
      p_already_applied: true,
    });
    if (error) console.warn("[Rewards] record_plan falhou:", error.message ?? error);
  } catch (err) {
    console.warn("[Rewards] record_plan falhou:", err);
  }
}
