import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState, useCallback, memo, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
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
      className="content-auto-item pressable w-full px-5 py-4 hover:bg-black/[0.03] active:bg-black/[0.05] transition-colors flex items-center gap-4 text-left"
    >
      <div className="size-12 shrink-0 rounded-2xl bg-black/[0.05] border border-black/[0.06] flex items-center justify-center text-2xl">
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

      <span className="shrink-0 text-right">
        <span className="block font-semibold text-black">{Math.round(food.cal)}</span>
        <span className="block text-xs text-black/55">kcal</span>
      </span>
      <ChevronRight className="size-5 text-black/35 shrink-0" />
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
      <header className="pt-1">
        <h1 className="ios-large-title text-black">{t("search.title")}</h1>
        <p className="text-sm text-black/55 mt-1">
          {t("search.foodsCount", {
            total: popular?.length ?? allFoods.length,
            filtered: filtered.length,
          })}
        </p>
      </header>

      {/* Sticky search, categories and AI action */}
      <div className="sticky top-[max(0.75rem,env(safe-area-inset-top))] z-30 space-y-3">
        <div className="glass-strong rounded-full flex items-center gap-3 h-[52px] px-5 shadow-[0_16px_40px_rgba(0,0,0,0.14)] focus-within:ring-2 ring-primary/25 transition-shadow">
          <Search className="size-5 text-black/55 shrink-0" strokeWidth={2.2} />
          <input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setVariants(null);
            }}
            placeholder={t("search.placeholder")}
            className="flex-1 min-w-0 bg-transparent border-none outline-none text-base text-black placeholder:text-black/40"
          />
          {q.trim() && (
            <button
              type="button"
              onClick={() => {
                setQ("");
                setVariants(null);
              }}
              aria-label="✕"
              className="pressable size-7 rounded-full bg-black/[0.06] text-black/55 hover:text-black flex items-center justify-center text-xs shrink-0"
            >
              ✕
            </button>
          )}
        </div>

        {/* Quick Category Chips with gesture stop propagation */}
        <div
          data-no-swipe="true"
          data-category-bar="true"
          onTouchStart={(e) => e.stopPropagation()}
          onTouchMove={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
          className="no-swipe flex items-center gap-2 overflow-x-auto no-scrollbar -mx-5 px-5 py-0.5 touch-pan-x"
        >
          {FOOD_CATEGORIES.map((cat) => {
            const isSelected = selectedCategory === cat.id;
            const categoryLabel = t(`search.categories.${cat.id}`) || cat.label;

            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  setSelectedCategory(cat.id);
                  setVariants(null);
                }}
                className={`pressable inline-flex items-center gap-1.5 h-9 px-4 rounded-full text-sm font-semibold shrink-0 transition-colors ${
                  isSelected
                    ? "bg-primary text-white"
                    : "glass-pill text-black/85"
                }`}
              >
                <span className="text-sm leading-none">{cat.emoji}</span>
                <span>{categoryLabel}</span>
              </button>
            );
          })}
        </div>

        {q.trim() && (
          <Button
            onClick={buscarIA}
            disabled={aiBusy}
            className="pressable w-full h-[52px] rounded-full bg-primary text-white hover:bg-primary/90 font-semibold text-[15px] shadow-none"
          >
            {aiBusy ? (
              <Loader2 className="size-5 animate-spin mr-2" />
            ) : (
              <Sparkles className="size-5 mr-2" />
            )}
            {t("search.aiSearch")}: "{q}"
          </Button>
        )}

        {variants && (
          <button
            onClick={() => setVariants(null)}
            className="pressable text-sm font-semibold text-primary block px-1"
          >
            {t("search.backToCategories")}
          </button>
        )}
      </div>

      {isLoading && (
        <div className="glass-card overflow-hidden divide-y divide-black/[0.07]" aria-hidden>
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
      )}

      {visibleList.length > 0 && (
        <div className="glass-card overflow-hidden divide-y divide-black/[0.07]">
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
      )}

      {displayLimit < showList.length && (
        <div className="text-center">
          <button
            type="button"
            className="glass-pill pressable h-11 px-6 font-semibold text-sm text-black"
            onClick={() => setDisplayLimit((prev) => prev + 50)}
          >
            {t("search.loadMore", { count: showList.length - displayLimit })}
          </button>
        </div>
      )}

      {!isLoading && showList.length === 0 && q.trim() && !variants && (
        <div className="glass-card px-6 py-12 text-center">
          <p className="text-sm text-black/55">{t("search.noResults")}</p>
        </div>
      )}

      <NutritionModal food={selected} onClose={() => setSelected(null)} onAdd={adicionar} />
    </div>
  );
}
