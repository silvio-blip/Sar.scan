// Relatório semanal (Zerox): calorias, água, peso, scans e
// corridas/caminhadas por dia; melhor/pior dia; conselho IA.
// Privacidade: só os dados escolhidos entram em PDF/imagem/link.
import { supabase } from "@/integrations/supabase/client";

export type ReportField = "calories" | "water" | "weight" | "scans" | "runs";
export const REPORT_FIELDS: { key: ReportField; label: string }[] = [
  { key: "calories", label: "Calorias" },
  { key: "water", label: "Água" },
  { key: "weight", label: "Peso" },
  { key: "scans", label: "Scans" },
  { key: "runs", label: "Corridas/caminhadas" },
];

export interface ReportDay {
  date: string; label: string;
  calories: number; waterMl: number; scans: number;
  runKm: number; runMin: number; excludedKm: number; pausedMin: number;
}
export interface WeeklyReport {
  start: string; end: string; days: ReportDay[];
  weightKg: number | null; isAdmin: boolean;
  totals: { calories: number; waterMl: number; scans: number; runKm: number; excludedKm: number };
  best: ReportDay | null; worst: ReportDay | null;
}

const DAY = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
export function weekRange(offsetWeeks: number) {
  const now = new Date();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7) + offsetWeeks * 7);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday); d.setDate(d.getDate() + i);
    return d;
  });
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return { start: iso(days[0]), end: iso(days[6]), dates: days.map(iso), labels: days.map((d) => DAY[d.getDay()]) };
}

export async function loadWeeklyReport(userId: string, offsetWeeks: number, isAdmin: boolean): Promise<WeeklyReport> {
  const { start, end, dates, labels } = weekRange(offsetWeeks);
  const [food, water, profile, parts] = await Promise.all([
    supabase.from("food_entries").select("data, calorias").eq("user_id", userId).gte("data", start).lte("data", end),
    supabase.from("water_intake").select("data, ml").eq("user_id", userId).gte("data", start).lte("data", end),
    supabase.from("profiles").select("peso").eq("id", userId).maybeSingle(),
    supabase.from("run_participants").select("run_id, distance_km, duration_sec, status").eq("user_id", userId),
  ]);
  const runIds = ((parts.data ?? []) as { run_id: string }[]).map((p) => p.run_id);
  const runs = runIds.length
    ? await supabase.from("runs").select("id, starts_at").in("id", runIds)
      .gte("starts_at", `${start}T00:00:00`).lte("starts_at", `${end}T23:59:59`)
    : { data: [] as { id: string; starts_at: string }[] };
  const runDate = new Map(((runs.data ?? []) as { id: string; starts_at: string }[])
    .map((r) => [r.id, String(r.starts_at).slice(0, 10)]));
  const days: ReportDay[] = dates.map((date, i) => ({
    date, label: labels[i], calories: 0, waterMl: 0, scans: 0,
    runKm: 0, runMin: 0, excludedKm: 0, pausedMin: 0,
  }));
  const byDate = new Map(days.map((d) => [d.date, d]));
  for (const r of (food.data ?? []) as { data: string; calorias: number }[]) {
    const d = byDate.get(r.data); if (d) { d.calories += Number(r.calorias) || 0; d.scans += 1; }
  }
  for (const r of (water.data ?? []) as { data: string; ml: number }[]) {
    const d = byDate.get(r.data); if (d) d.waterMl += Number(r.ml) || 0;
  }
  for (const p of (parts.data ?? []) as { run_id: string; distance_km: number | null; duration_sec: number | null }[]) {
    const date = runDate.get(p.run_id); const d = date ? byDate.get(date) : undefined;
    if (!d) continue;
    const km = Number(p.distance_km) || 0;
    const sec = Number(p.duration_sec) || 0;
    const kmh = sec > 0 ? km / (sec / 3600) : 0;
    // Proteção velocidade (Zerox): trecho >22 km/h não conta e fica
    // marcado pausado/excluído. Admins: qualquer velocidade conta.
    if (!isAdmin && kmh > 22) { d.excludedKm += km; d.pausedMin += sec / 60; }
    else { d.runKm += km; d.runMin += sec / 60; }
  }
  const score = (d: ReportDay) =>
    (d.calories > 0 ? 1 : 0) + Math.min(d.waterMl / 2000, 1) + Math.min(d.runKm / 5, 1) + Math.min(d.scans / 3, 1);
  const active = days.filter((d) => score(d) > 0);
  const sorted = [...active].sort((a, b) => score(b) - score(a));
  return {
    start, end, days, isAdmin,
    weightKg: (profile.data as { peso?: number | null } | null)?.peso ?? null,
    totals: {
      calories: days.reduce((s, d) => s + d.calories, 0),
      waterMl: days.reduce((s, d) => s + d.waterMl, 0),
      scans: days.reduce((s, d) => s + d.scans, 0),
      runKm: days.reduce((s, d) => s + d.runKm, 0),
      excludedKm: days.reduce((s, d) => s + d.excludedKm, 0),
    },
    best: sorted[0] ?? null,
    worst: sorted.length > 1 ? sorted[sorted.length - 1] : null,
  };
}

export function reportLines(r: WeeklyReport, fields: Set<ReportField>, advice?: string): string[] {
  const lines = [`Relatório semanal Sar Scan — ${r.start} a ${r.end}`];
  if (fields.has("calories")) lines.push(`Calorias: ${Math.round(r.totals.calories)} kcal (média ${Math.round(r.totals.calories / 7)}/dia)`);
  if (fields.has("water")) lines.push(`Água: ${(r.totals.waterMl / 1000).toFixed(1)} L (média ${Math.round(r.totals.waterMl / 7)} ml/dia)`);
  if (fields.has("weight")) lines.push(`Peso atual: ${r.weightKg != null ? `${r.weightKg} kg` : "não registado"}`);
  if (fields.has("scans")) lines.push(`Scans/refeições registadas: ${r.totals.scans}`);
  if (fields.has("runs")) {
    lines.push(`Corridas/caminhadas: ${r.totals.runKm.toFixed(1)} km contados`);
    if (r.totals.excludedKm > 0) lines.push(`Trechos >22 km/h pausados/excluídos: ${r.totals.excludedKm.toFixed(1)} km (não contados)`);
    if (r.isAdmin) lines.push("Conta admin: qualquer velocidade conta.");
  }
  for (const d of r.days) {
    const parts: string[] = [];
    if (fields.has("calories")) parts.push(`${Math.round(d.calories)} kcal`);
    if (fields.has("water")) parts.push(`${Math.round(d.waterMl)} ml`);
    if (fields.has("scans")) parts.push(`${d.scans} scans`);
    if (fields.has("runs")) parts.push(`${d.runKm.toFixed(1)} km${d.excludedKm > 0 ? ` (+${d.excludedKm.toFixed(1)} km excluídos >22 km/h)` : ""}`);
    lines.push(`${d.label} ${d.date.slice(5)}: ${parts.join(" · ") || "—"}`);
  }
  if (r.best) lines.push(`Melhor dia: ${r.best.label} ${r.best.date.slice(5)}`);
  if (r.worst) lines.push(`Dia a melhorar: ${r.worst.label} ${r.worst.date.slice(5)}`);
  if (advice) lines.push("", "Conselho IA:", advice);
  return lines;
}

/** Link público só com os dados escolhidos (hash, sem BD). */
export function reportShareUrl(r: WeeklyReport, fields: Set<ReportField>, advice?: string): string {
  const payload = btoa(unescape(encodeURIComponent(JSON.stringify(reportLines(r, fields, advice)))));
  return `${window.location.origin}/relatorio#${payload}`;
}
export function decodeReportHash(hash: string): string[] {
  try { return JSON.parse(decodeURIComponent(escape(atob(hash.replace(/^#/, ""))))); }
  catch { return []; }
}

function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/** PDF simples gerado no aparelho (sem libs pesadas). */
export function downloadReportPdf(r: WeeklyReport, fields: Set<ReportField>, advice?: string) {
  const lines = reportLines(r, fields, advice).flatMap((l) => {
    const out: string[] = [];
    let s = l;
    while (s.length > 92) { out.push(s.slice(0, 92)); s = s.slice(92); }
    out.push(s); return out;
  });
  const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)")
    .replace(/[^\x20-\x7E]/g, (c) => ({ á: "a", à: "a", â: "a", ã: "a", é: "e", ê: "e", í: "i", ó: "o", ô: "o", õ: "o", ú: "u", ç: "c", Á: "A", É: "E", Ó: "O", Ç: "C" } as Record<string, string>)[c] ?? "");
  const content = ["BT /F1 20 Tf 48 790 Td (Sar Scan) Tj ET",
    ...lines.map((l, i) => `BT /F1 ${i === 0 ? 13 : 11} Tf 48 ${750 - i * 17} Td (${esc(l)}) Tj ET`)].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n"; const offsets: number[] = [];
  objects.forEach((o, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
    + offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")
    + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  download(new Blob([pdf], { type: "application/pdf" }), `relatorio-semanal-${r.start}.pdf`);
}

/** Imagem PNG do resumo (canvas) p/ baixar/partilhar. */
export async function reportImageBlob(r: WeeklyReport, fields: Set<ReportField>, advice?: string): Promise<Blob | null> {
  const lines = reportLines(r, fields, advice);
  const c = document.createElement("canvas");
  c.width = 900; c.height = Math.max(520, 150 + lines.length * 34);
  const x = c.getContext("2d"); if (!x) return null;
  x.fillStyle = "#0e1600"; x.fillRect(0, 0, c.width, c.height);
  x.fillStyle = "#aeff00"; x.font = "bold 44px system-ui"; x.fillText("Sar Scan", 48, 72);
  x.fillStyle = "#ffffff"; x.font = "26px system-ui";
  lines.slice(0, 22).forEach((l, i) => x.fillText(l.slice(0, 58), 48, 130 + i * 34));
  return new Promise((res) => c.toBlob(res, "image/png"));
}
export async function downloadReportImage(r: WeeklyReport, fields: Set<ReportField>, advice?: string) {
  const blob = await reportImageBlob(r, fields, advice);
  if (blob) download(blob, `relatorio-semanal-${r.start}.png`);
}
