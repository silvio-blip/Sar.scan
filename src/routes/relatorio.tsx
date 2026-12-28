import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { decodeReportHash } from "@/lib/weekly-report";

// Link público do relatório semanal: só os dados que o dono escolheu
// partilhar (vão no hash do link, nada é lido da BD aqui).
export const Route = createFileRoute("/relatorio")({ component: RelatorioPage });

function RelatorioPage() {
  const [lines, setLines] = useState<string[]>([]);
  useEffect(() => { setLines(decodeReportHash(window.location.hash)); }, []);
  return (
    <main className="mx-auto min-h-dvh w-full max-w-lg px-5 py-10">
      <p className="text-3xl font-extrabold tracking-tight">Sar <span className="text-[#5c8a00]">Scan</span></p>
      <div className="glass-card mt-6 p-6">
        {lines.length ? (
          <div className="space-y-2">
            {lines.map((l, i) => (
              <p key={i} className={i === 0 ? "text-lg font-bold" : "text-sm text-black/80"}>{l || "\u00a0"}</p>
            ))}
          </div>
        ) : (
          <p className="text-sm text-black/60">Este link de relatório está vazio ou expirou. Pede um novo a quem partilhou.</p>
        )}
      </div>
      <Link to="/login" className="mt-6 block text-center text-sm font-bold text-[#5c8a00]">
        Abrir o Sar Scan
      </Link>
    </main>
  );
}
