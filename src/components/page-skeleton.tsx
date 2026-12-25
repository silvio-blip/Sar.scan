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

// Tons com contraste suficiente para o flash branco se ver a passar
// (antes black 5–9% sobre branco: shimmer invisível).
const TONES: Record<SkeletonTone, string> = {
  black: "bg-black/30",
  dark: "bg-black/[0.14]",
  soft: "bg-black/[0.09]",
  green: "bg-primary/30",
  light: "bg-black/[0.07] ring-1 ring-black/[0.06]",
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
      <div aria-hidden="true" className="skeleton-pulse">{children}</div>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden motion-reduce:hidden"
      >
        <span className="skeleton-shimmer absolute inset-0 block" />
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

/* ------------------------------------------------------------------ */
/* Skeleton por página: a estrutura REAL de cada rota (Zerox: perfil ≠
   loja ≠ busca ≠ diário ≠ inicial ≠ chat). Usado no Suspense do shell,
   no carregamento inicial e no pull-to-refresh — a barra de navegação
   nunca entra aqui, fica sempre a real, skeleton só na área da página. */

function TitleRow({ action = true }: { action?: boolean }) {
  return (
    <div className="flex items-end justify-between gap-4 pt-1">
      <div className="min-w-0 space-y-2.5">
        <SkeletonBlock className="h-3 w-24 rounded-full" tone="soft" />
        <SkeletonBlock className="h-9 w-40 max-w-full rounded-xl" />
      </div>
      {action && <SkeletonBlock className="size-11 shrink-0 rounded-full" tone="light" />}
    </div>
  );
}

function ListCard({ rows = 3, thumb = "size-12 rounded-[16px]" }: { rows?: number; thumb?: string }) {
  return (
    <div className="glass-card overflow-hidden">
      <div className="divide-y divide-black/[0.07]">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex items-center gap-4 px-5 py-4">
            <SkeletonBlock className={thumb} tone={i === 0 ? "green" : "dark"} />
            <div className="min-w-0 flex-1 space-y-2.5">
              <SkeletonBlock className={`h-4 ${["w-3/5", "w-2/5", "w-1/2", "w-1/3"][i % 4]} rounded-full`} />
              <SkeletonBlock className="h-3.5 w-24 rounded-full" tone="soft" />
            </div>
            <SkeletonBlock className="size-8 rounded-full" tone="light" />
          </div>
        ))}
      </div>
    </div>
  );
}

function PerfilSkeleton() {
  return (
    <div className="space-y-5">
      <TitleRow action={false} />
      {/* Cartão de identidade: avatar grande + nome + email */}
      <div className="glass-card flex items-center gap-4 px-5 py-5">
        <SkeletonBlock className="size-[68px] rounded-full" tone="green" />
        <div className="min-w-0 flex-1 space-y-2.5">
          <SkeletonBlock className="h-6 w-36 max-w-full rounded-lg" />
          <SkeletonBlock className="h-3.5 w-44 max-w-full rounded-full" tone="soft" />
        </div>
        <SkeletonBlock className="size-8 rounded-full" tone="light" />
      </div>
      {/* Botões, cada um no seu cartão */}
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="glass-card flex items-center gap-4 px-5 py-4">
          <SkeletonBlock className="size-11 rounded-[14px]" tone={i === 0 ? "green" : "dark"} />
          <div className="min-w-0 flex-1 space-y-2">
            <SkeletonBlock className="h-4 w-32 rounded-full" />
            <SkeletonBlock className="h-3 w-20 rounded-full" tone="soft" />
          </div>
          <SkeletonBlock className="size-8 rounded-full" tone="light" />
        </div>
      ))}
    </div>
  );
}

function PremiumSkeleton() {
  return (
    <div className="space-y-5">
      {/* Herói centrado: coroa + título + subtítulo */}
      <div className="space-y-3 pt-2 text-center">
        <SkeletonBlock className="mx-auto size-[88px] rounded-[28px]" tone="green" />
        <SkeletonBlock className="mx-auto h-9 w-56 max-w-full rounded-xl" />
        <SkeletonBlock className="mx-auto h-3.5 w-64 max-w-full rounded-full" tone="soft" />
      </div>
      <SkeletonBlock className="ml-1 h-3 w-28 rounded-full" tone="soft" />
      {/* Planos */}
      {[0, 1].map((i) => (
        <div key={i} className="glass-card space-y-3 p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-2">
              <SkeletonBlock className="h-3.5 w-20 rounded-full" tone={i === 0 ? "green" : "soft"} />
              <SkeletonBlock className="h-8 w-24 rounded-lg" />
              <SkeletonBlock className="h-3.5 w-14 rounded-full" tone="soft" />
            </div>
            <SkeletonBlock className="size-7 rounded-full" tone={i === 0 ? "green" : "light"} />
          </div>
          <SkeletonBlock className="h-3.5 w-4/5 rounded-full" tone="soft" />
          <SkeletonBlock className="h-3.5 w-3/5 rounded-full" tone="soft" />
          <SkeletonBlock className="h-11 w-full rounded-full" tone={i === 0 ? "green" : "dark"} />
        </div>
      ))}
    </div>
  );
}

function BuscarSkeleton() {
  return (
    <div className="space-y-5">
      <TitleRow action={false} />
      {/* Pesquisa em pill + botão IA */}
      <div className="flex items-center gap-2.5">
        <SkeletonBlock className="h-[52px] min-w-0 flex-1 rounded-full" tone="light" />
        <SkeletonBlock className="size-[52px] shrink-0 rounded-full" tone="green" />
      </div>
      {/* Filtros horizontais */}
      <div className="flex gap-2 overflow-hidden">
        {["w-20", "w-24", "w-16", "w-28", "w-20"].map((w, i) => (
          <SkeletonBlock key={i} className={`h-10 ${w} rounded-full`} tone={i === 0 ? "green" : "light"} />
        ))}
      </div>
      <ListCard rows={4} thumb="size-14 rounded-[18px]" />
    </div>
  );
}

function DiarioSkeleton() {
  return (
    <div className="space-y-5">
      <TitleRow />
      {/* Resumo: kcal grande + macros 3 colunas */}
      <div className="glass-card p-6">
        <SkeletonBlock className="mx-auto h-3 w-24 rounded-full" tone="soft" />
        <SkeletonBlock className="mx-auto mt-3 h-16 w-36 rounded-2xl" />
        <SkeletonBlock className="mx-auto mt-2 h-3.5 w-28 rounded-full" tone="soft" />
        <div className="my-6 h-px bg-black/[0.07]" />
        <div className="grid grid-cols-3 gap-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="rounded-[20px] bg-white/55 px-2 py-3">
              <SkeletonBlock className="mx-auto h-2.5 w-10 rounded-full" tone="soft" />
              <SkeletonBlock className="mx-auto mt-2 h-5 w-12 rounded-lg" tone={i === 1 ? "green" : "dark"} />
            </div>
          ))}
        </div>
      </div>
      <ListCard rows={3} thumb="size-14 rounded-[18px]" />
    </div>
  );
}

function InicialSkeleton() {
  return (
    <div className="space-y-5">
      <TitleRow />
      {/* Resumo do dia */}
      <div className="glass-card space-y-3 p-5">
        <div className="flex items-end justify-between gap-3">
          <div className="space-y-2">
            <SkeletonBlock className="h-7 w-28 rounded-lg" />
            <SkeletonBlock className="h-3 w-32 rounded-full" tone="soft" />
          </div>
          <SkeletonBlock className="h-7 w-20 rounded-lg" tone="green" />
        </div>
        <SkeletonBlock className="h-2.5 w-full rounded-full" tone="soft" />
        <div className="grid grid-cols-3 gap-2">
          {[0, 1, 2].map((i) => (
            <SkeletonBlock key={i} className="h-12 rounded-[16px]" tone={i === 0 ? "green" : "light"} />
          ))}
        </div>
      </div>
      {/* Sugestões */}
      <SkeletonBlock className="ml-1 h-3 w-32 rounded-full" tone="soft" />
      <div className="grid grid-cols-2 gap-3">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="glass-card space-y-3 p-4">
            <SkeletonBlock className="size-11 rounded-[14px]" tone={i === 0 ? "green" : "dark"} />
            <SkeletonBlock className="h-4 w-4/5 rounded-full" />
            <SkeletonBlock className="h-6 w-16 rounded-full" tone="light" />
          </div>
        ))}
      </div>
    </div>
  );
}

function ChatSkeleton() {
  return (
    <div className="flex h-full flex-col gap-4 pt-2">
      {/* Cabeçalho do chat */}
      <div className="flex items-center gap-3">
        <SkeletonBlock className="size-10 rounded-full" tone="light" />
        <div className="min-w-0 flex-1 space-y-2">
          <SkeletonBlock className="h-4 w-28 rounded-full" />
          <SkeletonBlock className="h-3 w-16 rounded-full" tone="green" />
        </div>
        <SkeletonBlock className="size-10 rounded-full" tone="light" />
      </div>
      {/* Bolhas alternadas */}
      <SkeletonBlock className="h-16 w-3/4 rounded-[24px] rounded-bl-md" tone="light" />
      <SkeletonBlock className="ml-auto h-12 w-1/2 rounded-[24px] rounded-br-md" tone="black" />
      <SkeletonBlock className="h-20 w-4/5 rounded-[24px] rounded-bl-md" tone="light" />
      <SkeletonBlock className="ml-auto h-10 w-2/5 rounded-[24px] rounded-br-md" tone="black" />
      <div className="mt-auto flex items-center gap-2.5 pb-2">
        <SkeletonBlock className="size-11 shrink-0 rounded-full" tone="light" />
        <SkeletonBlock className="h-12 min-w-0 flex-1 rounded-full" tone="light" />
        <SkeletonBlock className="size-11 shrink-0 rounded-full" tone="green" />
      </div>
    </div>
  );
}

/** Skeleton da rota atual — estrutura real dessa página, com shimmer. */
export function RoutePageSkeleton({
  pathname,
  className = "",
}: {
  pathname?: string;
  className?: string;
}) {
  const path = pathname ?? "";
  const body = path.startsWith("/perfil") ? (
    <PerfilSkeleton />
  ) : path.startsWith("/premium") ? (
    <PremiumSkeleton />
  ) : path.startsWith("/buscar") ? (
    <BuscarSkeleton />
  ) : path.startsWith("/diario") ? (
    <DiarioSkeleton />
  ) : path.startsWith("/chat") ? (
    <ChatSkeleton />
  ) : path.startsWith("/scanner") || path === "/" ? (
    <InicialSkeleton />
  ) : null;
  if (!body) return <GenericPageSkeleton className={className} />;
  return (
    <PageSkeleton label="A carregar…" className={className}>
      {body}
    </PageSkeleton>
  );
}
