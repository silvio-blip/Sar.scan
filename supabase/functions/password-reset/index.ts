import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Reset de password seguro:
// - código gerado com crypto, guardado só como hash SHA-256
// - expiração de 1h verificada e apagado após uso
// - o código NUNCA é devolvido na resposta nem escrito em logs
// - pedido para e-mail sem conta responde igual (anti-enumeração)
// Só maiúsculas/números e sem 0/O/1/I: o teclado e o aspeto visual
// das caixas nunca transformam nem confundem o código recebido.
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateCode(): string {
  const bytes = new Uint8Array(15);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => CODE_CHARS.charAt(b % CODE_CHARS.length)).join("");
}

function normalizeCode(code: string): string {
  return String(code).replace(/[\s-]/g, "").toUpperCase();
}

async function hashCode(code: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalizeCode(code)));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

// O secret SMTP_SENDER pode vir mal formatado (aspas escapadas/literais
// à volta do nome, ex.: "\"Suporte sar.scan\" <suporte@sar-scan.com>") e o
// servidor SMTP rejeita o remetente. Normalizar sempre antes de enviar:
// aceita "Nome <email>", "\"Nome\" <email>" ou só "email"; sem email
// válido no secret, usa o utilizador SMTP como remetente.
function normalizeSender(raw: string | undefined, fallbackEmail: string): string {
  const cleaned = String(raw ?? "")
    .replace(/\\"/g, '"')
    .trim()
    .replace(/^"+|"+$/g, "")
    .trim();
  const match = cleaned.match(/^(.*?)\s*<\s*([^<>\s]+@[^<>\s]+)\s*>$/);
  if (match) {
    const name = match[1].replace(/^"+|"+$/g, "").replace(/["<>]/g, "").trim();
    return name ? `${name} <${match[2]}>` : match[2];
  }
  if (/^[^<>\s]+@[^<>\s]+$/.test(cleaned)) return cleaned;
  return fallbackEmail;
}

function isExpired(record: any): boolean {
  const expiresAt = record?.expires_at
    ? new Date(record.expires_at).getTime()
    : record?.created_at
      ? new Date(record.created_at).getTime() + 60 * 60 * 1000
      : 0;
  return !expiresAt || Date.now() > expiresAt;
}

async function findUserByEmail(supabaseClient: any, cleanEmail: string) {
  // listUsers() sem página só devolve os primeiros utilizadores.
  for (let page = 1; page <= 100; page += 1) {
    const { data, error } = await supabaseClient.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const users = data?.users ?? [];
    const found = users.find((u: any) => u.email?.toLowerCase().trim() === cleanEmail);
    if (found) return found;
    if (users.length < 1000) return null;
  }
  return null;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const supabaseClient = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  );
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 200,
    });

  try {
    const { action, email, code, password } = await req.json();
    const cleanEmail = email ? email.toLowerCase().trim() : "";

    if (action === "request") {
      if (!cleanEmail) throw new Error("Email é obrigatório");

      let targetUser;
      try {
        targetUser = await findUserByEmail(supabaseClient, cleanEmail);
      } catch {
        throw new Error("Não foi possível processar o pedido. Tente novamente.");
      }

      // Sem conta: mesma resposta de sucesso, sem criar código.
      if (!targetUser) return json({ success: true });

      const newCode = generateCode();
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

      await supabaseClient.from("password_reset_codes").delete().eq("email", cleanEmail);
      const insertResult = await supabaseClient.from("password_reset_codes").insert({
        email: cleanEmail,
        code: await hashCode(newCode),
        created_at: new Date().toISOString(),
        expires_at: expiresAt,
      });
      if (insertResult.error) {
        throw new Error("Não foi possível gerar o código de segurança. Tente novamente.");
      }

      const smtpHost = Deno.env.get("SMTP_HOST");
      const smtpUser = Deno.env.get("SMTP_USER");
      if (!smtpHost || !smtpUser) {
        console.warn("[Password Reset] SMTP não configurado; código não enviado.");
        await supabaseClient.from("password_reset_codes").delete().eq("email", cleanEmail);
        return json({ success: true, warning: "smtp_missing" });
      }

      try {
        const transporter = nodemailer.createTransport({
          host: smtpHost,
          port: parseInt(Deno.env.get("SMTP_PORT") || "587"),
          secure: Deno.env.get("SMTP_SECURE") === "true",
          auth: { user: smtpUser, pass: Deno.env.get("SMTP_PASS") },
        });
        await transporter.sendMail({
          from: normalizeSender(Deno.env.get("SMTP_SENDER"), smtpUser),
          to: cleanEmail,
          subject: "Redefinição de Senha",
          html: `
            <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
              <h2 style="color: #007bff;">Redefinição de Senha</h2>
              <p>Olá,</p>
              <p>Recebemos uma solicitação para redefinir a sua senha. Utilize o código de segurança abaixo para prosseguir (válido por 1 hora):</p>
              <div style="padding: 20px; background-color: #f8f9fa; border: 1px solid #dee2e6; border-radius: 5px; text-align: center; font-size: 24px; font-weight: bold; letter-spacing: 2px;">
                ${newCode}
              </div>
              <p>Se você não solicitou esta redefinição, por favor, ignore este e-mail.</p>
              <p>Atenciosamente,<br>Equipe Sar.Scan</p>
            </div>
          `,
        });
        return json({ success: true });
      } catch (err: any) {
        console.error("[Password Reset] Erro ao enviar e-mail de recuperação:", err?.message);
        await supabaseClient.from("password_reset_codes").delete().eq("email", cleanEmail);
        return json({ success: true, warning: "smtp_failed" });
      }
    }

    if (action === "verify" || action === "confirm") {
      if (!cleanEmail || !code) throw new Error("Dados incompletos");
      if (action === "confirm" && !password) throw new Error("Dados incompletos");

      const { data: record } = await supabaseClient
        .from("password_reset_codes")
        .select("*")
        .eq("email", cleanEmail)
        .maybeSingle();

      const invalid = () => new Error("Código de segurança inválido ou expirado");
      if (!record || isExpired(record)) {
        if (record) {
          await supabaseClient.from("password_reset_codes").delete().eq("email", cleanEmail);
        }
        throw invalid();
      }
      if (record.code !== (await hashCode(String(code)))) throw invalid();

      if (action === "verify") return json({ success: true });

      const targetUserId = (await findUserByEmail(supabaseClient, cleanEmail))?.id;
      if (!targetUserId) throw new Error("Usuário não associado ao código de redefinição");

      const { error: updateError } = await supabaseClient.auth.admin.updateUserById(
        targetUserId,
        { password },
      );
      if (updateError) throw new Error("Não foi possível atualizar a senha. Tente novamente.");

      await supabaseClient.from("password_reset_codes").delete().eq("email", cleanEmail);
      return json({ success: true });
    }

    throw new Error("Ação inválida");
  } catch (error: any) {
    return json({ success: false, error: error.message });
  }
});
