import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState, useCallback, memo, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { GlassButton, GlassTabs } from "@/components/liquid-glass";
import { GlassInput } from "@/components/liquid-glass/glass-input";
import { Search, Sparkles, Loader2, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { NutritionModal, type NutritionFood } from "@/components/nutrition-modal";
import { getApiUrl } from "@/lib/utils";
import { apiAuthHeaders } from "@/lib/api-auth";
import { FoodIcon } from "@/components/food-icon";
import { WORLD_FOOD_DATABASE } from "@/data/foodDatabase";
import { FOOD_CATEGORIES, matchesCategory, type FoodCategory } from "@/lib/food-categories";
import { useTranslation } from "@/lib/strings";

export const Route = createFileRoute("/_app/buscar")({ component: BuscarPage });

const today = () => new Date().toISOString().slice(0, 10);

type Food = NutritionFood & { porcao?: string };

interface FoodListItemProps {
  food: Food;
  onSelect: (food: Food) => void;
  lang: string;
  translateFoodName: (name: string, lang: string) => string;
}

const FoodListItem = memo(function FoodListItem({
  food,
  onSelect,
  lang,
  translateFoodName,
}: FoodListItemProps) {
  const handleClick = useCallback(() => {
    onSelect(food);
  }, [food, onSelect]);

  const displayName = translateFoodName(food.nome, lang);

  return (
    <button
      onClick={handleClick}
      className="content-auto-item pressable group w-full px-5 py-4 hover:bg-black/[0.03] active:bg-black/[0.05] transition-colors flex items-center gap-4 text-left"
    >
      <div className="size-12 shrink-0 rounded-2xl border border-white/70 bg-white/65 shadow-[inset_0_1px_0_rgba(255,255,255,0.85),0_8px_20px_rgba(0,0,0,0.06)] flex items-center justify-center text-2xl transition-transform duration-300 group-hover:scale-105">
        <FoodIcon name={food.nome} sizeClassName="text-2xl" />
      </div>

      <div className="flex-1 min-w-0">
        <span className="font-semibold text-base text-black truncate block">
          {displayName}
        </span>
        <span className="text-sm text-black/55 block mt-0.5 truncate">
          P{Math.round(food.prot)}g · C{Math.round(food.carb)}g · G{Math.round(food.gord)}g
        </span>
      </div>

      <span className="shrink-0 rounded-[16px] px-3 py-1.5 text-center border border-black/[0.06] bg-white/65 shadow-[inset_0_1px_0_rgba(255,255,255,0.8)]">
        <span className="block font-semibold text-black">{Math.round(food.cal)}</span>
        <span className="block text-xs text-black/55">kcal</span>
      </span>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-black/[0.06] bg-white/65 shadow-[inset_0_1px_0_rgba(255,255,255,0.8)] transition-transform duration-300 group-hover:translate-x-0.5"><ChevronRight className="size-4 text-black/45" /></span>
    </button>
  );
});

export function BuscarPage() {
  const { user } = useAuth();
  const { t, lang, translateFoodName } = useTranslation();
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<FoodCategory>("all");
  const [selected, setSelected] = useState<Food | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [variants, setVariants] = useState<Food[] | null>(null);

  const { data: popular, isLoading } = useQuery({
    queryKey: ["foods_popular"],
    staleTime: 1000 * 60 * 60 * 24,
    queryFn: async () => {
      const { data: cached } = await supabase
        .from("foods_basic")
        .select("nome, cal, carb, prot, gord, foto_url")
        .order("nome")
        .limit(1000);
      if (cached && cached.length > 0)
        return cached.map((c) => ({ ...c, porcao: "1 porção" })) as Food[];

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

  const filtered = useMemo(() => {
    let list = allFoods;

    // Filtra pela categoria selecionada
    if (selectedCategory !== "all") {
      list = list.filter((f) => matchesCategory(f.nome, selectedCategory));
    }

    // Filtra pela busca textual
    if (q.trim()) {
      const query = q.toLowerCase().trim();
      list = list.filter((f) => {
        const translated = translateFoodName(f.nome, lang).toLowerCase();
        return (
          f.nome.toLowerCase().includes(query) ||
          translated.includes(query) ||
          f.porcao?.toLowerCase().includes(query)
        );
      });
    }
    return list;
  }, [allFoods, selectedCategory, q, lang, translateFoodName]);

  const showList = useMemo(() => variants ?? filtered, [variants, filtered]);

  const [displayLimit, setDisplayLimit] = useState(50);

  useEffect(() => {
    setDisplayLimit(50);
  }, [q, selectedCategory, variants]);

  const visibleList = useMemo(() => {
    return showList.slice(0, displayLimit);
  }, [showList, displayLimit]);

  const adicionar = async (food: NutritionFood, p: number, fotoUrl?: string | null) => {
    if (!user) return;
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
      return;
    }
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["entries"] }),
      qc.invalidateQueries({ queryKey: ["consumption"] }),
      qc.invalidateQueries({ queryKey: ["weekly"] }),
    ]);
    toast.success(t("scanner.addMealSuccess"));
    setSelected(null);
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

      if (!response.ok || data.error) throw new Error(data.error || "Erro ao realizar busca");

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
        // Invalida a query do banco para refletir os novos itens inseridos pela IA
        await qc.invalidateQueries({ queryKey: ["foods_popular"] });
      }
      setVariants(alimentos);
    } catch (e: any) {
      console.error("AI Search error:", e);
      toast.error(e instanceof Error ? `${t("search.aiSearch")}: ${e.message}` : t("common.error"));
    } finally {
      setAiBusy(false);
    }
  };

  return (
    <div className="space-y-5 pb-8 select-none">
      <header className="pt-1 animate-in fade-in slide-in-from-top-2 duration-500 [animation-fill-mode:backwards]">
        <h1 className="ios-large-title text-black">{t("search.title")}</h1>
        <p className="text-sm text-black/55 mt-1">
          {t("search.foodsCount", {
            total: popular?.length ?? allFoods.length,
            filtered: filtered.length,
          })}
        </p>
      </header>

      {/* Sticky search, categories and AI action */}
      <div className="sticky top-[max(0.75rem,env(safe-area-inset-top))] z-30 space-y-3 animate-in fade-in slide-in-from-bottom-2 duration-500 [animation-delay:60ms] [animation-fill-mode:backwards]">
        <GlassInput
          size="lg"
          value={q}
          onValueChange={(value) => {
            setQ(value);
            setVariants(null);
          }}
          placeholder={t("search.placeholder")}
          clearLabel="Limpar pesquisa"
          start={<Search className="size-5" strokeWidth={2.2} />}
          className="w-full"
        />

        {/* Quick Category Chips with gesture stop propagation */}
        <div
          data-no-swipe="true"
          data-category-bar="true"
          onTouchStart={(e) => e.stopPropagation()}
          onTouchMove={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
          className="no-swipe flex items-center gap-2 overflow-x-auto no-scrollbar -mx-3.5 px-3.5 sm:-mx-5 sm:px-5 py-0.5 touch-pan-x"
        >
          <GlassTabs
            aria-label="Categorias"
            size="lg"
            value={selectedCategory}
            onValueChange={(category) => {
              setSelectedCategory(category);
              setVariants(null);
            }}
            highlightClassName="bg-primary/30"
            options={FOOD_CATEGORIES.map((cat) => ({
              value: cat.id,
              label: t(`search.categories.${cat.id}`) || cat.label,
              icon: <span className="text-sm leading-none">{cat.emoji}</span>,
            }))}
          />
        </div>

        {q.trim() && (
          <GlassButton
            material="tinted"
            size="lg"
            onClick={buscarIA}
            disabled={aiBusy}
            icon={
              aiBusy ? (
                <Loader2 className="size-5 animate-spin" />
              ) : (
                <Sparkles className="size-5" />
              )
            }
            iconPosition="start"
            className="w-full bg-primary text-white animate-in fade-in slide-in-from-bottom-2"
          >
            {t("search.aiSearch")}: "{q}"
          </GlassButton>
        )}

        {variants && (
          <GlassButton
            size="md"
            onClick={() => setVariants(null)}
            className="animate-in fade-in slide-in-from-bottom-1 duration-300"
          >
            {t("search.backToCategories")}
          </GlassButton>
        )}
      </div>

      {isLoading && (
        <div className="glass-card overflow-hidden animate-in fade-in duration-500" aria-hidden>
          <div className="divide-y divide-black/[0.07]">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 px-5 py-4 animate-pulse">
              <div className="size-12 rounded-2xl bg-black/[0.07] shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-4 bg-black/[0.07] rounded-full w-2/3" />
                <div className="h-3 bg-black/[0.05] rounded-full w-1/3" />
              </div>
            </div>
          ))}
          </div>
        </div>
      )}

      {visibleList.length > 0 && (
        <div className="glass-card overflow-hidden animate-in fade-in slide-in-from-bottom-3 duration-500 [animation-delay:120ms] [animation-fill-mode:backwards]">
          <div className="divide-y divide-black/[0.07]">
            {visibleList.map((f, i) => (
              <FoodListItem
                key={`${f.nome}-${i}`}
                food={f}
                onSelect={setSelected}
                lang={lang}
                translateFoodName={translateFoodName}
              />
            ))}
          </div>
        </div>
      )}

      {displayLimit < showList.length && (
        <div className="text-center">
          <GlassButton
            size="lg"
            className="animate-in fade-in duration-500"
            onClick={() => setDisplayLimit((prev) => prev + 50)}
          >
            {t("search.loadMore", { count: showList.length - displayLimit })}
          </GlassButton>
        </div>
      )}

      {!isLoading && showList.length === 0 && q.trim() && !variants && (
        <div className="glass-card px-6 py-12 text-center animate-in fade-in zoom-in-95 duration-500">
          <p className="text-sm text-black/55">{t("search.noResults")}</p>
        </div>
      )}

      <NutritionModal food={selected} onClose={() => setSelected(null)} onAdd={adicionar} />
    </div>
  );
}
