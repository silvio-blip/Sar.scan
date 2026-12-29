import { createFileRoute } from "@tanstack/react-router";
import { sweepSuccess } from "@/lib/sweep-success";
import {
  useMemo,
  useState,
  useCallback,
  useDeferredValue,
  memo,
  useEffect,
  useRef,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { GlassInput } from "@/components/liquid-glass/glass-input";
import { Search, Sparkles, ChevronRight } from "lucide-react";
import { toast } from "@/lib/toast";
import type { NutritionFood } from "@/components/nutrition-modal";
import {
  SearchFoodGlassDetail,
  type GlassDetailOrigin,
} from "@/components/search-food-glass-detail";
import { getApiUrl } from "@/lib/utils";
import { apiAuthHeaders } from "@/lib/api-auth";
import { FoodIcon } from "@/components/food-icon";
import { FoodCategoryIcon } from "@/components/food-category-icons";
import { WORLD_FOOD_DATABASE } from "@/data/foodDatabase";
import { FOOD_CATEGORIES, matchesCategory, type FoodCategory } from "@/lib/food-categories";
import { useTranslation } from "@/lib/strings";
import { useScrollCardLife } from "@/components/scroll-card-life";

export const Route = createFileRoute("/_app/buscar")({ component: BuscarPage });

const today = () => new Date().toISOString().slice(0, 10);

type Food = NutritionFood & { porcao?: string };

interface FoodListItemProps {
  food: Food;
  onSelect: (food: Food, origin: GlassDetailOrigin) => void;
  translateFoodName: (name: string) => string;
  formatNumber: (v: number) => string;
  macroLabels: { p: string; c: string; g: string };
}

const FoodListItem = memo(function FoodListItem({
  food,
  onSelect,
  translateFoodName,
  formatNumber,
  macroLabels,
}: FoodListItemProps) {
  const handleClick = useCallback(
    (e: ReactMouseEvent<HTMLButtonElement>) => {
      const r = e.currentTarget.getBoundingClientRect();
      // Retângulo inteiro do card: o detalhe nasce dele em vidro líquido.
      onSelect(food, { left: r.left, top: r.top, width: r.width, height: r.height });
    },
    [food, onSelect],
  );

  const displayName = translateFoodName(food.nome);

  return (
    <button
      onClick={handleClick}
      className="search-card-in group-hover:z-10 pressable group flex w-full items-center gap-4 rounded-[22px] border border-black/[0.045] bg-white/90 px-4 py-3.5 text-left shadow-[0_6px_20px_rgba(0,0,0,0.045)] transition-colors hover:bg-white active:bg-black/[0.04]"
    >
      <div className="size-12 shrink-0 rounded-2xl bg-white/65 shadow-[0_8px_20px_rgba(0,0,0,0.06)] flex items-center justify-center text-2xl transition-transform duration-200 group-hover:scale-105">
        <FoodIcon name={food.nome} sizeClassName="text-2xl" />
      </div>

      <div className="flex-1 min-w-0">
        <span className="font-semibold text-base text-black truncate block">
          {displayName}
        </span>
        <span className="text-sm text-black/55 block mt-0.5 truncate">
          {macroLabels.p}
          {formatNumber(Math.round(food.prot))}g · {macroLabels.c}
          {formatNumber(Math.round(food.carb))}g · {macroLabels.g}
          {formatNumber(Math.round(food.gord))}g
        </span>
      </div>

      <span className="shrink-0 rounded-[16px] px-3 py-1.5 text-center bg-white/65 shadow-[0_6px_18px_rgba(0,0,0,0.06)]">
        <span className="block font-semibold text-black">{formatNumber(Math.round(food.cal))}</span>
        <span className="block text-xs text-black/55">kcal</span>
      </span>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-white/65 shadow-[0_6px_18px_rgba(0,0,0,0.06)] transition-transform duration-200 group-hover:translate-x-0.5"><ChevronRight className="size-4 text-black/45" /></span>
    </button>
  );
});

function FoodListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div
      className="glass-card overflow-hidden animate-in fade-in duration-[260ms]"
      aria-hidden
    >
      <div className="divide-y divide-black/[0.07]">
        {Array.from({ length: rows }).map((_, i) => (
          <div
            key={i}
            className="flex items-center gap-4 px-5 py-4 skeleton-pulse motion-reduce:animate-none"
          >
            <div className="size-12 shrink-0 rounded-2xl bg-black/[0.12]" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="h-4 w-2/3 rounded-full bg-black/[0.12]" />
              <div className="h-3 w-1/3 rounded-full bg-black/[0.12]" />
            </div>
            <div className="h-11 w-14 shrink-0 rounded-[16px] bg-black/[0.12]" />
            <div className="size-8 shrink-0 rounded-full bg-black/[0.12]" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function BuscarPage() {
  const { user } = useAuth();
  const { t, translateFoodName, formatNumber } = useTranslation();
  const macroLabels = useMemo(
    () => ({
      p: t("searchExtras.macroP"),
      c: t("searchExtras.macroC"),
      g: t("searchExtras.macroG"),
    }),
    [t],
  );
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const deferredQ = useDeferredValue(q);
  const [selectedCategory, setSelectedCategory] = useState<FoodCategory>("all");
  const [selected, setSelected] = useState<Food | null>(null);
  const [detailOrigin, setDetailOrigin] = useState<GlassDetailOrigin>(null);
  const openDetail = useCallback((food: Food, origin: GlassDetailOrigin) => {
    setDetailOrigin(origin);
    setSelected(food);
  }, []);
  const [aiBusy, setAiBusy] = useState(false);
  const [replay, setReplay] = useState(0);
  useEffect(() => {
    const on = () => setReplay((r) => r + 1);
    window.addEventListener("sar:refresh-done", on);
    return () => window.removeEventListener("sar:refresh-done", on);
  }, []);
  const [variants, setVariants] = useState<Food[] | null>(null);

  const { data: popular } = useQuery({
    queryKey: ["foods_popular"],
    staleTime: 1000 * 60 * 60 * 24,
    // Lista local já no primeiro render enquanto a query de 1000 linhas
    // do Supabase não volta — sem skeleton a esconder a lista.
    placeholderData: WORLD_FOOD_DATABASE as Food[],
    queryFn: async () => {
      const { data: cached } = await supabase
        .from("foods_basic")
        .select("nome, cal, carb, prot, gord, foto_url")
        .order("nome")
        .limit(1000);
      if (cached && cached.length > 0)
        return cached.map((c) => ({ ...c, porcao: t("searchExtras.onePortion") })) as Food[];

      return WORLD_FOOD_DATABASE as Food[];
    },
  });

  const allFoods = useMemo(() => {
    const map = new Map<string, Food>();
    WORLD_FOOD_DATABASE.forEach((f) => map.set(f.nome.toLowerCase().trim(), f as Food));
    (popular ?? []).forEach((f) => map.set(f.nome.toLowerCase().trim(), f));
    try {
      const cachedAi = JSON.parse(localStorage.getItem("sar_ai_search_cache") || "{}");
      Object.values(cachedAi)
        .flat()
        .forEach((f: any) => {
          if (f && f.nome) map.set(f.nome.toLowerCase().trim(), f);
        });
    } catch {
      // ignore cache read failure
    }
    return Array.from(map.values());
  }, [popular]);

  // Sem acentos + minúsculas: "acai" encontra "Açaí", "pao" encontra "Pão".
  const normalize = useCallback(
    (v: string) =>
      v
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .trim(),
    [],
  );

  // Pré-calcula nome normalizado e traduzido uma só vez (evita 1000+ traduções por tecla)
  const indexedFoods = useMemo(
    () =>
      allFoods.map((f) => ({
        food: f,
        nameNorm: normalize(f.nome),
        translatedNorm: normalize(translateFoodName(f.nome)),
        portionNorm: normalize(f.porcao ?? ""),
      })),
    [allFoods, translateFoodName, normalize],
  );

  const filtered = useMemo(() => {
    let list = indexedFoods;

    // Filtra pela categoria selecionada
    if (selectedCategory !== "all") {
      list = list.filter((entry) => matchesCategory(entry.food.nome, selectedCategory));
    }

    // Busca textual sem acentos (deferred para digitação instantânea),
    // ordenada: começa pelo termo > palavra começa pelo termo > contém.
    const query = normalize(deferredQ);
    if (query) {
      const rank = (entry: (typeof list)[number]) => {
        if (entry.nameNorm.startsWith(query) || entry.translatedNorm.startsWith(query))
          return 0;
        const words = `${entry.nameNorm} ${entry.translatedNorm}`.split(/[\s\-/()]+/);
        if (words.some((w) => w.startsWith(query))) return 1;
        if (entry.nameNorm.includes(query) || entry.translatedNorm.includes(query))
          return 2;
        return 3; // só bateu na porção
      };
      list = list
        .filter(
          (entry) =>
            entry.nameNorm.includes(query) ||
            entry.translatedNorm.includes(query) ||
            entry.portionNorm.includes(query),
        )
        .map((entry, i) => ({ entry, i, r: rank(entry) }))
        .sort(
          (a, b) =>
            a.r - b.r ||
            a.entry.nameNorm.length - b.entry.nameNorm.length ||
            a.i - b.i,
        )
        .map(({ entry }) => entry);
    }
    return list.map((entry) => entry.food);
  }, [indexedFoods, selectedCategory, deferredQ, normalize]);

  const showList = useMemo(() => variants ?? filtered, [variants, filtered]);

  const [displayLimit, setDisplayLimit] = useState(18);

  useEffect(() => {
    setDisplayLimit(18);
  }, [deferredQ, selectedCategory, variants]);

  const visibleList = useMemo(() => {
    return showList.slice(0, displayLimit);
  }, [showList, displayLimit]);

  const hasMoreFoods = displayLimit < showList.length;
  const loadMoreRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!hasMoreFoods) return;
    const sentinel = loadMoreRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setDisplayLimit((prev) => Math.min(prev + 18, showList.length));
        }
      },
      { rootMargin: "360px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreFoods, showList.length, displayLimit]);

  const adicionar = async (food: NutritionFood, p: number, fotoUrl?: string | null) => {
    if (!user) return false;
    const finalPhoto = fotoUrl !== undefined ? fotoUrl : (food.foto_url ?? null);
    const todayStr = today();
    const nowIso = new Date().toISOString();
    const { error } = await supabase.from("food_entries").insert({
      user_id: user.id,
      nome: food.nome,
      porcoes: p,
      calorias: Number(food.cal) * p,
      carbs: Number(food.carb) * p,
      prot: Number(food.prot) * p,
      gord: Number(food.gord) * p,
      foto_url: finalPhoto,
      data: todayStr,
      created_at: nowIso,
    });
    if (error) {
      console.error("Erro ao salvar alimento no diário:", error);
      toast.error(t("common.error"));
      return false;
    }
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["entries"] }),
      qc.invalidateQueries({ queryKey: ["consumption"] }),
      qc.invalidateQueries({ queryKey: ["weekly"] }),
    ]);
    toast.success(t("scanner.addMealSuccess")); sweepSuccess();
    return true;
  };

  const buscarIA = async () => {
    const queryTrim = q.trim();
    if (!queryTrim) return;

    // Check localStorage cache first
    try {
      const cachedAi = JSON.parse(localStorage.getItem("sar_ai_search_cache") || "{}");
      if (cachedAi[queryTrim.toLowerCase()]) {
        setVariants(cachedAi[queryTrim.toLowerCase()]);
        return;
      }
    } catch {
      // ignore cache read failure
    }

    setAiBusy(true);
    try {
      const response = await fetch(getApiUrl("/api/edge"), {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await apiAuthHeaders()) },
        body: JSON.stringify({
          name: "search-food-ai",
          body: { query: queryTrim, mode: "variants", user_id: user?.id },
        }),
      });

      const data = await response.json();

      if (!response.ok || data.error) throw new Error(data.error || t("searchExtras.searchError"));

      const alimentos = (data.alimentos ?? []) as Food[];
      if (alimentos.length === 0) {
        toast.message(t("search.noResults"));
      } else {
        try {
          const cachedAi = JSON.parse(localStorage.getItem("sar_ai_search_cache") || "{}");
          cachedAi[queryTrim.toLowerCase()] = alimentos;
          localStorage.setItem("sar_ai_search_cache", JSON.stringify(cachedAi));
        } catch {
          // ignore
        }
      }
      // Mostrar já; refetch das 1000 linhas em background (antes o await
      // segurava os resultados da IA até a query voltar).
      setVariants(alimentos);
      if (alimentos.length > 0)
        void qc.invalidateQueries({ queryKey: ["foods_popular"] });
    } catch (e: any) {
      console.error("AI Search error:", e);
      toast.error(e instanceof Error ? `${t("search.aiSearch")}: ${e.message}` : t("common.error"));
    } finally {
      setAiBusy(false);
    }
  };

  // Categorias: chips individuais numa faixa com scroll horizontal.
  // (Antes era um GlassTabs único: a lente põe touch-action:pan-y e arrastar
  // movia/selecionava a lente em vez de fazer scroll — daí não dar para
  // arrastar para as outras categorias.)
  // Toque: scroll nativo só horizontal (pan-x; eixo vertical fechado com
  // overflow-y-hidden + overscroll contido — a faixa nunca move cima/baixo
  // nem arrasta a página). Rato: pressionar e arrastar faz scroll.
  // Arrastar > 8px não seleciona; toque simples seleciona.
  const listRef = useRef<HTMLDivElement>(null);
  useScrollCardLife(listRef, [visibleList.length, selectedCategory, q, replay]);
  const categoryBarRef = useRef<HTMLDivElement>(null);
  const categoryDragRef = useRef<{
    pointerId: number;
    startX: number;
    startScroll: number;
    dragging: boolean;
    mouse: boolean;
  } | null>(null);
  const suppressCategoryClickRef = useRef(false);

  const onCategoryPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const bar = categoryBarRef.current;
    if (!bar || (e.pointerType === "mouse" && e.button !== 0)) return;
    categoryDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startScroll: bar.scrollLeft,
      dragging: false,
      mouse: e.pointerType !== "touch",
    };
  };
  const onCategoryPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = categoryDragRef.current;
    const bar = categoryBarRef.current;
    if (!drag || !bar || e.pointerId !== drag.pointerId) return;
    const dx = e.clientX - drag.startX;
    if (!drag.dragging && Math.abs(dx) > 8) {
      drag.dragging = true;
      suppressCategoryClickRef.current = true;
      if (drag.mouse) {
        try {
          bar.setPointerCapture(e.pointerId);
        } catch {
          // sem captura: o clique continua suprimido pelo ref
        }
      }
    }
    if (drag.dragging && drag.mouse) bar.scrollLeft = drag.startScroll - dx;
  };
  const endCategoryDrag = () => {
    categoryDragRef.current = null;
    // O clique (se vier) chega logo a seguir ao pointerup; libertar depois.
    window.setTimeout(() => {
      suppressCategoryClickRef.current = false;
    }, 80);
  };
  const selectCategory = (category: FoodCategory, el: HTMLElement) => {
    if (suppressCategoryClickRef.current) return;
    setSelectedCategory(category);
    setVariants(null);
    // Centrar o chip só no eixo horizontal da faixa (scrollIntoView podia
    // mexer também no scroll vertical da página).
    const bar = categoryBarRef.current;
    if (bar) {
      const barRect = bar.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();
      bar.scrollBy({
        left: elRect.left + elRect.width / 2 - (barRect.left + barRect.width / 2),
        behavior: "smooth",
      });
    }
  };

  return (
    <div className="space-y-5 pb-8 select-none">
      <header className="pt-1 animate-in fade-in slide-in-from-top-2 duration-[260ms] [animation-fill-mode:backwards]">
        <h1 className="ios-large-title text-black">{t("search.title")}</h1>
        <p className="text-sm text-black/55 mt-1">
          {t("search.foodsCount", {
            total: popular?.length ?? allFoods.length,
            filtered: filtered.length,
          })}
        </p>
      </header>

      {/* Sticky search, categories and AI action */}
      <div
        data-elastic-sticky
        className="sticky top-[max(0.75rem,var(--safe-top,env(safe-area-inset-top,0px)))] z-30 isolate space-y-3"
      >
        {/* Blur atrás da pesquisa + categorias, igual ao de trás da barra
            de navegação: sem cor/linha, mascarado em gradiente — sobe até
            ao topo do ecrã (cobre o respiro do sticky) e estende-se 64px
            para lá da secção a esvanecer. Sangra até às bordas da página
            (-inset-x igual ao padding do shell). */}
        <div
          aria-hidden="true"
          data-glass-skip=""
          style={{ top: "calc(-1 * max(0.75rem, var(--safe-top, env(safe-area-inset-top, 0px))))" }}
          className="search-blur-veil pointer-events-none absolute -inset-x-5 -bottom-28 z-0 transform-gpu sm:-inset-x-6 lg:-inset-x-8"
        />
        <GlassInput
          size="lg"
          value={q}
          onValueChange={(value) => {
            setQ(value);
            setVariants(null);
          }}
          placeholder={t("search.placeholder")}
          clearLabel={t("searchExtras.clearLabel")}
          start={<Search className="size-5" strokeWidth={2.2} />}
          className="relative z-10 mt-0! w-full"
        />

        {/* Categorias: chips Liquid Glass individuais, faixa arrastável.
            Sem máscara/overlay por cima; vidro claro e legível. */}
        <div
          ref={categoryBarRef}
          data-no-swipe="true"
          data-category-bar="true"
          role="group"
          aria-label={t("searchExtras.categoriesAria")}
          onPointerDown={onCategoryPointerDown}
          onPointerMove={onCategoryPointerMove}
          onPointerUp={endCategoryDrag}
          onPointerCancel={endCategoryDrag}
          onClickCapture={(e) => {
            if (suppressCategoryClickRef.current) {
              e.preventDefault();
              e.stopPropagation();
            }
          }}
          className="relative z-10 no-swipe -mx-5 -mt-1 -mb-4 flex cursor-grab items-center gap-2 overflow-x-auto overscroll-x-contain px-5 pt-2 pb-6 no-scrollbar [touch-action:pan-x] active:cursor-grabbing sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8"
        >
          {FOOD_CATEGORIES.map((cat) => {
            const active = selectedCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                aria-pressed={active}
                onClick={(e) => selectCategory(cat.id, e.currentTarget)}
                className={`glass-pill glass-refract pressable flex h-11 shrink-0 touch-pan-x items-center gap-2 px-4 text-sm font-semibold ${
                  active ? "glass-pill-tinted text-[#0e1600]" : "text-black"
                }`}
              >
                <FoodCategoryIcon category={cat.id} className="size-[17px] shrink-0" />
                {t(`search.categories.${cat.id}`) || cat.label}
              </button>
            );
          })}
        </div>

        {q.trim() && (
          <GlassButton
            material="tinted"
            size="lg"
            onClick={buscarIA}
            disabled={aiBusy}
            icon={<Sparkles className="size-5" />}
            iconPosition="start"
            className="relative z-10 w-full bg-primary text-[#0e1600] animate-in fade-in slide-in-from-bottom-2"
          >
            {t("search.aiSearch")}: "{q}"
          </GlassButton>
        )}

        {variants && (
          <GlassButton
            size="md"
            onClick={() => setVariants(null)}
            className="relative z-10 animate-in fade-in slide-in-from-bottom-1 duration-200"
          >
            {t("search.backToCategories")}
          </GlassButton>
        )}
      </div>

      {aiBusy && visibleList.length === 0 && <FoodListSkeleton rows={3} />}

      {visibleList.length > 0 && (
        <div
          ref={listRef}
          key={`${selectedCategory}|${q}|${variants ? "ai" : ""}|${replay}`}
          className="space-y-2.5 overflow-visible"
        >
          {visibleList.map((f, i) => (
            <FoodListItem
              key={`${f.nome}-${i}`}
              food={f}
              onSelect={openDetail}
              translateFoodName={translateFoodName}
              formatNumber={formatNumber}
              macroLabels={macroLabels}
            />
          ))}
        </div>
      )}

      {hasMoreFoods && (
        <div
          ref={loadMoreRef}
          aria-hidden="true"
          className="flex items-center justify-center py-4"
        >
          <span className="size-5 animate-spin rounded-full border-2 border-[#aeff00] border-t-transparent" />
        </div>
      )}

      {!aiBusy && showList.length === 0 && q.trim() && !variants && (
        <div className="glass-card px-6 py-12 text-center animate-in fade-in zoom-in-95 duration-[260ms]">
          <p className="text-sm text-black/55">{t("search.noResults")}</p>
        </div>
      )}

      <SearchFoodGlassDetail
        food={selected}
        origin={detailOrigin}
        onClose={() => setSelected(null)}
        onAdd={adicionar}
      />
    </div>
  );
}
