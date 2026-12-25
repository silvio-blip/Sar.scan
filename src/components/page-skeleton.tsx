import type { CSSProperties, ReactNode } from "react";

// Skeletons (regra do Zerox, 2026-12-25): quando a estrutura do que vai
// aparecer já se conhece — pull-to-refresh, resumo/lista do diário, planos
// do premium — mostra-se a forma da página, não um spin. Spin fica só para
// ações sem estrutura conhecida (checkout, guardar, …).
// Paleta existente: ~70% branco / 20% preto / 10% verde, vidro leve
// (glass-card). O shimmer é UMA faixa a atravessar o skeleton inteiro
// (transform, compositor) em vez de animar cada bloco — suave e barato
// mesmo em Android médio; com reduced-motion nem aparece.

type SkeletonTone = "dark" | "soft" | "green" | "light" | "black";

const TONES: Record<SkeletonTone, string> = {
  black: "bg-black/25",
  dark: "bg-black/[0.09]",
  soft: "bg-black/[0.05]",
  green: "bg-primary/20",
  light: "bg-white/70 ring-1 ring-black/[0.05]",
};

/** Bloco base: quem usa dá tamanho e raio iguais aos do elemento real. */
export function SkeletonBlock({
  className = "",
  tone = "dark",
  style,
}: {
  className?: string;
  tone?: SkeletonTone;
  style?: CSSProperties;
}) {
  return (
    <div aria-hidden="true" style={style} className={`shrink-0 ${TONES[tone]} ${className}`} />
  );
}

/**
 * Raiz de um skeleton: anuncia o carregamento a leitores de ecrã, esconde os
 * blocos decorativos e passa a faixa de shimmer por cima de tudo. Só a faixa
 * é recortada (nunca cria scroll/overflow lateral); a raiz não leva
 * overflow-hidden para não cortar a sombra dos cartões de vidro.
 */
export function PageSkeleton({
  children,
  className = "",
  label = "A carregar…",
}: {
  children: ReactNode;
  className?: string;
  label?: string;
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      className={`relative isolate ${className}`}
    >
      <div aria-hidden="true">{children}</div>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden motion-reduce:hidden"
      >
        <span className="absolute inset-0 block -translate-x-full animate-[shimmer_1.8s_ease-in-out_infinite] bg-[linear-gradient(100deg,transparent_38%,rgba(255,255,255,0.55)_50%,transparent_62%)]" />
      </span>
    </div>
  );
}

/**
 * Skeleton genérico mas estruturado (título, cartão principal, lista,
 * cartões) para o pull-to-refresh do PageElastic: imita a página atual sem
 * saber qual é. Páginas com estrutura própria usam blocos à medida.
 */
export function GenericPageSkeleton({ className = "" }: { className?: string }) {
  return (
    <PageSkeleton label="A atualizar…" className={className}>
      <div className="space-y-6">
        {/* Cabeçalho: etiqueta + título grande + ação em pill */}
        <div className="flex items-end justify-between gap-4 pt-1">
          <div className="min-w-0 space-y-2.5">
            <SkeletonBlock className="h-3 w-28 rounded-full" tone="soft" />
            <SkeletonBlock className="h-9 w-44 max-w-full rounded-xl" />
          </div>
          <SkeletonBlock className="h-10 w-24 rounded-full" tone="light" />
        </div>

        {/* Cartão principal: valor grande ao centro + 3 tiles */}
        <div className="glass-card p-6">
          <SkeletonBlock className="mx-auto h-3 w-24 rounded-full" tone="soft" />
          <SkeletonBlock className="mx-auto mt-4 h-14 w-36 rounded-2xl" />
          <SkeletonBlock className="mx-auto mt-3 h-3.5 w-28 rounded-full" tone="soft" />
          <div className="my-6 h-px bg-black/[0.07]" />
          <div className="grid grid-cols-3 gap-2">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="rounded-[20px] border border-white/70 bg-white/55 px-2 py-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]"
              >
                <SkeletonBlock className="mx-auto h-2.5 w-10 rounded-full" tone="soft" />
                <SkeletonBlock
                  className="mx-auto mt-2 h-5 w-12 rounded-lg"
                  tone={i === 1 ? "green" : "dark"}
                />
              </div>
            ))}
          </div>
        </div>

        {/* Lista: etiqueta + contagem, linhas com miniatura e chevron */}
        <section className="space-y-3">
          <div className="flex items-center justify-between px-2">
            <SkeletonBlock className="h-3 w-32 rounded-full" tone="soft" />
            <SkeletonBlock className="h-6 w-16 rounded-full" tone="light" />
          </div>
          <div className="glass-card overflow-hidden">
            <div className="divide-y divide-black/[0.07]">
              {["w-3/5", "w-2/5", "w-1/2"].map((titleWidth, i) => (
                <div key={i} className="flex items-center gap-4 px-5 py-4">
                  <SkeletonBlock
                    className="size-14 rounded-[18px]"
                    tone={i === 0 ? "green" : "dark"}
                  />
                  <div className="min-w-0 flex-1 space-y-2.5">
                    <SkeletonBlock className={`h-4 ${titleWidth} rounded-full`} />
                    <div className="flex items-center gap-2">
                      <SkeletonBlock className="h-5 w-20 rounded-full" tone="light" />
                      <SkeletonBlock className="h-3.5 w-16 rounded-full" tone="soft" />
                    </div>
                  </div>
                  <SkeletonBlock className="size-8 rounded-full" tone="light" />
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Dois cartões lado a lado */}
        <div className="grid grid-cols-2 gap-3">
          {[0, 1].map((i) => (
            <div key={i} className="glass-card space-y-3 p-5">
              <SkeletonBlock
                className="size-10 rounded-[14px]"
                tone={i === 0 ? "green" : "soft"}
              />
              <SkeletonBlock className="h-4 w-4/5 rounded-full" />
              <SkeletonBlock className="h-3.5 w-3/5 rounded-full" tone="soft" />
            </div>
          ))}
        </div>
      </div>
    </PageSkeleton>
  );
}
