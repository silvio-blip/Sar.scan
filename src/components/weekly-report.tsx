// Relatório semanal no topo do Diário (Zerox): card abre aba com
// gráfico bonito/responsivo, IA analisa bem/mal/melhorar, PDF,
// imagem, link e partilha dentro/fora da app. Privacidade: só os
// dados escolhidos nos interruptores entram na partilha.
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BarChart3, ChevronLeft, ChevronRight, Download, ImageDown,
  Link2, Share2, Sparkles, Users,
} from "lucide-react";
import { GlassGrowModal, type GlassGrowOrigin } from "@/components/glass-grow-modal";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { Switch } from "@/components/liquid-glass/controls/Switch";
import { useAuth } from "@/lib/auth-context";
import { toast } from "@/lib/toast";
import { getApiUrl } from "@/lib/utils";
import { apiAuthHeaders } from "@/lib/api-auth";
import {
  loadWeeklyReport, reportLines, reportShareUrl, downloadReportPdf,
  downloadReportImage, reportImageBlob, REPORT_FIELDS,
  type ReportField, type WeeklyReport,
} from "@/lib/weekly-report";

function loadFields(): Set<ReportField> {
  try {
    const saved = JSON.parse(localStorage.getItem("sar_report_fields") || "null");
    if (Array.isArray(saved) && saved.length) return new Set(saved);
  } catch { /* padrão */ }
  return new Set(REPORT_FIELDS.map((f) => f.key));
}

export function WeeklyReportCard() {
  const { user, isAdmin } = useAuth() as { user: { id: string } | null; isAdmin?: boolean };
  const [open, setOpen] = useState(false);
  const [origin, setOrigin] = useState<GlassGrowOrigin>(null);
  const [offset, setOffset] = useState(0);
  const [fields, setFields] = useState<Set<ReportField>>(loadFields);
  const [advice, setAdvice] = useState("");
  const [adviceBusy, setAdviceBusy] = useState(false);
  const [friendsOpen, setFriendsOpen] = useState(false);

  const { data: report, isLoading } = useQuery({
    queryKey: ["weekly_report", user?.id, offset],
    enabled: !!user && open,
    queryFn: () => loadWeeklyReport(user!.id, offset, !!isAdmin),
  });
  const { data: summary } = useQuery({
    queryKey: ["weekly_report", user?.id, 0],
    enabled: !!user,
    queryFn: () => loadWeeklyReport(user!.id, 0, !!isAdmin),
  });

  useEffect(() => { setAdvice(""); }, [offset]);
  useEffect(() => {
    try { localStorage.setItem("sar_report_fields", JSON.stringify([...fields])); } catch { /* ignore */ }
  }, [fields]);

  const toggle = (k: ReportField, on: boolean) =>
    setFields((prev) => { const n = new Set(prev); if (on) n.add(k); else n.delete(k); return n; });

  const askAi = async (r: WeeklyReport) => {
    if (!user || adviceBusy) return;
    setAdviceBusy(true);
    try {
      const res = await fetch(getApiUrl("/api/edge"), {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await apiAuthHeaders()) },
        body: JSON.stringify({
          name: "nutrition-chat",
          body: {
            user_id: user.id,
            message: "Analisa o meu relatório semanal e responde em português, curto, com 3 partes: O que correu bem / O que correu mal / O que melhorar esta semana. Dados:\n"
              + reportLines(r, new Set(REPORT_FIELDS.map((f) => f.key))).join("\n"),
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.error) throw new Error(data?.error || "IA indisponível");
      setAdvice(String(data?.reply || "").trim() || "Sem resposta da IA.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "IA indisponível agora.");
    } finally { setAdviceBusy(false); }
  };

  const shareOutside = async (r: WeeklyReport) => {
    const url = reportShareUrl(r, fields, advice || undefined);
    const text = reportLines(r, fields, advice || undefined).join("\n");
    try {
      const blob = await reportImageBlob(r, fields, advice || undefined);
      const file = blob ? new File([blob], "relatorio-semanal.png", { type: "image/png" }) : null;
      if (navigator.share && file && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ title: "Relatório semanal Sar Scan", text, url, files: [file] });
      } else if (navigator.share) {
        await navigator.share({ title: "Relatório semanal Sar Scan", text, url });
      } else {
        await navigator.clipboard.writeText(url);
        toast.success("Link copiado — só com os dados escolhidos.");
      }
    } catch { /* utilizador cancelou */ }
  };

  const copyLink = async (r: WeeklyReport) => {
    await navigator.clipboard.writeText(reportShareUrl(r, fields, advice || undefined));
    toast.success("Link copiado — só com os dados escolhidos.");
  };

  const maxCal = useMemo(() => Math.max(1, ...(report?.days.map((d) => d.calories) ?? [1])), [report]);
  const maxWater = useMemo(() => Math.max(1, ...(report?.days.map((d) => d.waterMl) ?? [1])), [report]);

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setOrigin({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });
          setOpen(true);
        }}
        className="pressable glass-card w-full p-5 text-left animate-in fade-in slide-in-from-bottom-3 duration-[260ms]"
        aria-label="Abrir relatório semanal"
      >
        <div className="flex items-center gap-4">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[#aeff00] text-[#0e1600]">
            <BarChart3 className="size-5" strokeWidth={2} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-bold text-black">Relatório semanal</span>
            <span className="block truncate text-sm text-black/55">
              {summary
                ? `${Math.round(summary.totals.calories)} kcal · ${(summary.totals.waterMl / 1000).toFixed(1)} L água · ${summary.totals.runKm.toFixed(1)} km · ${summary.totals.scans} scans`
                : "Calorias, água, peso, scans e corridas da semana"}
            </span>
          </span>
          <ChevronRight className="size-5 shrink-0 text-black/40" />
        </div>
      </button>

      <GlassGrowModal
        variant="info" open={open} origin={origin} closeOutside
        ariaLabel="Relatório semanal" closeLabel="Fechar"
        onClose={() => setOpen(false)}
        panelClassName="max-w-lg rounded-[32px]"
        contentClassName="p-5 text-black max-h-[86dvh] overflow-y-auto"
      >
        <h2 className="ios-title text-black pr-8">Relatório semanal</h2>
        <div className="mt-3 flex items-center justify-between">
          <button type="button" aria-label="Semana anterior" className="pressable glass-pill flex size-9 items-center justify-center"
            onClick={() => setOffset((o) => Math.max(-12, o - 1))}><ChevronLeft className="size-4" /></button>
          <p className="text-sm font-semibold text-black/70">
            {report ? `${report.start} a ${report.end}` : offset === 0 ? "Esta semana" : `Há ${-offset} semana(s)`}
          </p>
          <button type="button" aria-label="Semana seguinte" disabled={offset >= 0}
            className="pressable glass-pill flex size-9 items-center justify-center disabled:opacity-35"
            onClick={() => setOffset((o) => Math.min(0, o + 1))}><ChevronRight className="size-4" /></button>
        </div>

        {isLoading || !report ? (
          <p className="py-10 text-center text-sm text-black/55">A carregar a semana…</p>
        ) : (
          <div className="mt-4 space-y-5">
            {/* Gráfico: barras calorias (lima) + água (preto), 100% largura */}
            <div className="rounded-[24px] bg-black/[0.04] p-4">
              <div className="flex h-36 items-end justify-between gap-1.5" role="img"
                aria-label="Gráfico semanal de calorias e água por dia">
                {report.days.map((d) => (
                  <div key={d.date} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5">
                    <div className="flex h-full w-full items-end justify-center gap-1">
                      <div className="w-[38%] max-w-4 rounded-t-md bg-[#9be800] transition-all duration-500"
                        style={{ height: `${Math.max(3, (d.calories / maxCal) * 100)}%` }} />
                      <div className="w-[38%] max-w-4 rounded-t-md bg-black transition-all duration-500"
                        style={{ height: `${Math.max(3, (d.waterMl / maxWater) * 100)}%` }} />
                    </div>
                    <span className="text-[11px] font-semibold capitalize text-black/55">{d.label}</span>
                  </div>
                ))}
              </div>
              <p className="mt-2 text-center text-xs text-black/55">
                <span className="font-bold text-[#5c8a00]">■ calorias</span>{"  "}
                <span className="font-bold text-black">■ água</span>
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-sm">
              {fields.has("calories") && <Stat label="Calorias" value={`${Math.round(report.totals.calories)} kcal`} />}
              {fields.has("water") && <Stat label="Água" value={`${(report.totals.waterMl / 1000).toFixed(1)} L`} />}
              {fields.has("weight") && <Stat label="Peso atual" value={report.weightKg != null ? `${report.weightKg} kg` : "—"} />}
              {fields.has("scans") && <Stat label="Scans" value={String(report.totals.scans)} />}
              {fields.has("runs") && <Stat label="Corridas/caminhadas" value={`${report.totals.runKm.toFixed(1)} km`} />}
              {report.best && <Stat label="Melhor dia" value={`${report.best.label} ${report.best.date.slice(5)}`} />}
              {report.worst && <Stat label="Dia a melhorar" value={`${report.worst.label} ${report.worst.date.slice(5)}`} />}
            </div>

            {fields.has("runs") && (
              <div className="space-y-1.5 rounded-[20px] bg-black/[0.04] p-4 text-sm">
                <p className="font-bold">Corridas/caminhadas por dia</p>
                {report.days.map((d) => (
                  <p key={d.date} className="flex justify-between gap-2 text-black/75">
                    <span className="capitalize">{d.label} {d.date.slice(5)}</span>
                    <span className="text-right font-semibold">
                      {d.runKm.toFixed(1)} km{d.runMin > 0 ? ` · ${Math.round(d.runMin)} min` : ""}
                      {d.excludedKm > 0 && (
                        <span className="block text-xs font-bold text-red-600">
                          {d.excludedKm.toFixed(1)} km pausados/excluídos (&gt;22 km/h não conta)
                        </span>
                      )}
                    </span>
                  </p>
                ))}
                {report.isAdmin && <p className="text-xs text-black/55">Conta admin: qualquer velocidade conta.</p>}
              </div>
            )}

            {/* IA: bem / mal / melhorar */}
            <div className="rounded-[20px] bg-[#aeff00]/20 p-4">
              <div className="flex items-center justify-between gap-3">
                <p className="flex items-center gap-2 font-bold"><Sparkles className="size-4" /> Análise IA</p>
                <GlassButton size="sm" disabled={adviceBusy} onClick={() => void askAi(report)}>
                  {adviceBusy ? "A analisar…" : advice ? "Analisar outra vez" : "Analisar semana"}
                </GlassButton>
              </div>
              {advice
                ? <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-black/85">{advice}</p>
                : <p className="mt-1 text-sm text-black/60">O que correu bem, mal e o que melhorar, com todos os dados da semana.</p>}
            </div>

            {/* Privacidade */}
            <div className="space-y-2">
              <p className="text-sm font-bold">Dados no relatório partilhado</p>
              {REPORT_FIELDS.map((f) => (
                <label key={f.key} className="flex items-center justify-between gap-3 rounded-2xl bg-black/[0.04] px-4 py-2.5 text-sm font-medium">
                  {f.label}
                  <Switch label="" color="#2f4a00" checked={fields.has(f.key)}
                    onChange={(on: boolean) => toggle(f.key, on)} />
                </label>
              ))}
              <p className="text-xs text-black/55">Só os dados ligados entram no PDF, imagem, link e mensagens.</p>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <GlassButton size="md" icon={<Download className="size-4" />} iconPosition="start"
                onClick={() => downloadReportPdf(report, fields, advice || undefined)}>Baixar PDF</GlassButton>
              <GlassButton size="md" icon={<ImageDown className="size-4" />} iconPosition="start"
                onClick={() => void downloadReportImage(report, fields, advice || undefined)}>Imagem</GlassButton>
              <GlassButton size="md" icon={<Link2 className="size-4" />} iconPosition="start"
                onClick={() => void copyLink(report)}>Copiar link</GlassButton>
              <GlassButton size="md" icon={<Share2 className="size-4" />} iconPosition="start"
                onClick={() => void shareOutside(report)}>Partilhar fora</GlassButton>
            </div>
            <GlassButton size="lg" className="w-full" icon={<Users className="size-4" />} iconPosition="start"
              onClick={() => setFriendsOpen((v) => !v)}>
              Enviar a amigo na app
            </GlassButton>
            {friendsOpen && user && (
              <FriendShare userId={user.id} text={`${reportLines(report, fields, advice || undefined).join("\n")}\n${reportShareUrl(report, fields, advice || undefined)}`} />
            )}
          </div>
        )}
      </GlassGrowModal>
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[18px] bg-white/60 px-4 py-3 shadow-[0_6px_18px_rgba(0,0,0,0.05)]">
      <p className="text-xs font-semibold uppercase tracking-wide text-black/50">{label}</p>
      <p className="mt-0.5 text-lg font-bold capitalize">{value}</p>
    </div>
  );
}

function FriendShare({ userId, text }: { userId: string; text: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const { data: friends } = useQuery({
    queryKey: ["report_friends", userId],
    queryFn: async () => {
      const { listFriends } = await import("@/lib/community");
      return (await listFriends(userId)).friends;
    },
  });
  const send = async (peerId: string, name: string) => {
    setBusy(peerId);
    try {
      const community = await import("@/lib/community") as unknown as {
        getOrCreateDirectConversation?: (a: string, b: string) => Promise<string>;
        sendMessage: (a: string, c: string, m: string[], t: string) => Promise<unknown>;
      };
      if (!community.getOrCreateDirectConversation) throw new Error("Abre a conversa na Comunidade e cola o link.");
      const conversationId = await community.getOrCreateDirectConversation(userId, peerId);
      await community.sendMessage(userId, conversationId, [userId, peerId], text);
      toast.success(`Relatório enviado a ${name}.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível enviar.");
    } finally { setBusy(null); }
  };
  if (!friends) return <p className="text-sm text-black/55">A carregar amigos…</p>;
  if (!friends.length) return <p className="text-sm text-black/55">Sem amigos aceites ainda — usa Partilhar fora ou Copiar link.</p>;
  return (
    <div className="space-y-2">
      {friends.map((f) => (
        <button key={f.friendshipId} type="button" disabled={busy === f.profile.userId}
          onClick={() => void send(f.profile.userId, f.profile.displayName || "amigo")}
          className="pressable flex w-full items-center gap-3 rounded-2xl bg-black/[0.04] px-4 py-3 text-left">
          {f.profile.avatarUrl
            ? <img src={f.profile.avatarUrl} alt="" className="size-10 rounded-[14px] object-cover" />
            : <span className="flex size-10 items-center justify-center rounded-[14px] bg-black/10 font-bold">{(f.profile.displayName || "?").slice(0, 1)}</span>}
          <span className="min-w-0 flex-1 truncate font-semibold">{f.profile.displayName || "Amigo Sar Scan"}</span>
          <span className="text-sm font-bold text-[#5c8a00]">{busy === f.profile.userId ? "A enviar…" : "Enviar"}</span>
        </button>
      ))}
    </div>
  );
}
