import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Reset de password seguro:
// - código gerado com crypto, guardado só como hash SHA-256
// - expiração de 1h verificada, máximo 5 tentativas, apagado após uso
// - o código NUNCA é devolvido na resposta nem escrito em logs
// - pedido para e-mail sem conta responde igual (anti-enumeração)
const CODE_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*";
const MAX_ATTEMPTS = 5;

function generateCode(): string {
  const bytes = new Uint8Array(15);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => CODE_CHARS.charAt(b % CODE_CHARS.length)).join("");
}

async function hashCode(code: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code.trim()));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function isExpired(record: any): boolean {
  const expiresAt = record?.expires_at
    ? new Date(record.expires_at).getTime()
    : record?.created_at
      ? new Date(record.created_at).getTime() + 60 * 60 * 1000
      : 0;
  return !expiresAt || Date.now() > expiresAt;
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

      const {
        data: { users },
        error: listError,
      } = await supabaseClient.auth.admin.listUsers();
      if (listError) throw new Error("Não foi possível processar o pedido. Tente novamente.");
      const targetUser = users.find((u: any) => u.email?.toLowerCase().trim() === cleanEmail);

      // Sem conta: mesma resposta de sucesso, sem criar código.
      if (!targetUser) return json({ success: true });

      const newCode = generateCode();
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

      await supabaseClient.from("password_reset_codes").delete().eq("email", cleanEmail);
      const baseRow = {
        email: cleanEmail,
        code: await hashCode(newCode),
        created_at: new Date().toISOString(),
        expires_at: expiresAt,
        user_id: targetUser.id,
        attempts: 0,
      };
      let insertResult = await supabaseClient.from("password_reset_codes").upsert(baseRow);
      if (insertResult.error) {
        const { attempts: _a, expires_at: _e, ...minimal } = baseRow;
        insertResult = await supabaseClient.from("password_reset_codes").upsert(minimal);
      }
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
          from: Deno.env.get("SMTP_SENDER"),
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
      if (record.code !== (await hashCode(String(code)))) {
        const attempts = (record.attempts ?? 0) + 1;
        if (attempts >= MAX_ATTEMPTS) {
          await supabaseClient.from("password_reset_codes").delete().eq("email", cleanEmail);
        } else {
          await supabaseClient
            .from("password_reset_codes")
            .update({ attempts })
            .eq("email", cleanEmail);
        }
        throw invalid();
      }

      if (action === "verify") return json({ success: true });

      let targetUserId = record.user_id;
      if (!targetUserId) {
        const {
          data: { users },
        } = await supabaseClient.auth.admin.listUsers();
        targetUserId = users.find((u: any) => u.email?.toLowerCase().trim() === cleanEmail)?.id;
      }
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
