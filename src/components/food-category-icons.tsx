import type { FoodCategory } from "@/lib/food-categories";

/** Ícones SVG dedicados para todas as categorias de busca alimentar. */
export function FoodCategoryIcon({
  category,
  className = "size-4 shrink-0",
}: {
  category: FoodCategory;
  className?: string;
}) {
  const common = {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.85,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    className,
  };

  switch (category) {
    case "all":
      return (
        <svg {...common}>
          <rect x="3.5" y="3.5" width="7" height="7" rx="2" />
          <rect x="13.5" y="3.5" width="7" height="7" rx="2" />
          <rect x="3.5" y="13.5" width="7" height="7" rx="2" />
          <rect x="13.5" y="13.5" width="7" height="7" rx="2" />
        </svg>
      );

    case "frutas":
      return (
        <svg {...common}>
          <path d="M12 7c-2.8-1.5-6.5.2-6.5 4.8 0 4.2 2.4 8.2 5 8.2 1 0 1.5-.5 1.5-.5s.5.5 1.5.5c2.6 0 5-4 5-8.2C18.5 7.2 14.8 5.5 12 7Z" />
          <path d="M12 7V3.5" />
          <path d="M12 5.2c1.5-1.8 3.6-1.8 4.4-1.2-.5 1.5-2.1 2.2-4.4 1.2Z" />
        </svg>
      );

    case "carnes":
      return (
        <svg {...common}>
          <path d="M15.4 12.6c2.6-2.6 2.8-6.4.4-8.8s-6.2-2.2-8.8.4c-1.8 1.8-2.2 4.3-1.4 6.5.3.9.2 1.8-.4 2.4l-2 2a1.7 1.7 0 0 0 0 2.4 1.7 1.7 0 0 0 2.4 0l2-2c.6-.6 1.5-.7 2.4-.4 2.2.8 4.7.4 6.4-1.5Z" />
          <circle cx="12.5" cy="7.5" r="1.4" />
        </svg>
      );

    case "peixes":
      return (
        <svg {...common}>
          <path d="M4 12s3.5-5 9-5c3.5 0 6.2 2 7.5 5-1.3 3-4 5-7.5 5-5.5 0-9-5-9-5Z" />
          <path d="M4 12 1.8 8.8v6.4L4 12Z" />
          <circle cx="16.5" cy="11" r="0.8" fill="currentColor" stroke="none" />
          <path d="M11 7.2c-.8-1.3-2-1.8-3.2-1.7.2 1.1.5 1.9 1.1 2.5" />
        </svg>
      );

    case "ovos_laticinios":
      return (
        <svg {...common}>
          <path d="M12 3.5c-3.3 0-6.5 5-6.5 9.3a6.5 6.5 0 0 0 13 0c0-4.3-3.2-9.3-6.5-9.3Z" />
          <circle cx="12" cy="13.5" r="2.6" />
        </svg>
      );

    case "paes_massas":
      return (
        <svg {...common}>
          <path d="M5 10.5C3.5 10.5 2.5 9.2 3 7.6 3.8 5 7.4 4 12 4s8.2 1 9 3.6c.5 1.6-.5 2.9-2 2.9V18a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7.5Z" />
          <path d="M9 7.5l1.5 2.5" />
          <path d="M13.5 7.5l1.5 2.5" />
        </svg>
      );

    case "saladas_legumes":
      return (
        <svg {...common}>
          <path d="M4 12h16a8 8 0 0 1-16 0Z" />
          <path d="M7.5 12c0-2.8 2-5 4.5-5s4.5 2.2 4.5 5" />
          <path d="M6.5 12c-.8-1.4-.3-3.2 1.2-3.8 1.2-.5 2.5-.1 3.3.8" />
          <path d="M17.5 12c.8-1.4.3-3.2-1.2-3.8-1.1-.4-2.3-.1-3.1.6" />
          <path d="M9.5 19.5h5" />
        </svg>
      );

    case "lanches":
      return (
        <svg {...common}>
          <path d="M4.5 10.5C4.5 6.8 7.8 4.5 12 4.5s7.5 2.3 7.5 6Z" />
          <path d="M3.5 13.5h17" />
          <path d="M5 16.5h14a1.5 1.5 0 0 1 0 3H5a1.5 1.5 0 0 1 0-3Z" />
          <circle cx="9" cy="7.5" r="0.6" fill="currentColor" stroke="none" />
          <circle cx="12.5" cy="6.8" r="0.6" fill="currentColor" stroke="none" />
          <circle cx="15" cy="8" r="0.6" fill="currentColor" stroke="none" />
        </svg>
      );

    case "bebidas":
      return (
        <svg {...common}>
          <path d="M6.5 8h11l-1.3 11.2A1.8 1.8 0 0 1 14.4 20.8H9.6a1.8 1.8 0 0 1-1.8-1.6L6.5 8Z" />
          <path d="M5.5 8h13" />
          <path d="M13 8V4.2L16.5 3" />
        </svg>
      );

    case "doces":
      return (
        <svg {...common}>
          <path d="M5 11.5h14l-1.4 7a2 2 0 0 1-2 1.6H8.4a2 2 0 0 1-2-1.6l-1.4-7Z" />
          <path d="M4.5 11.5c0-2 1.6-3.2 3.2-3.2.5-2.1 2.2-3.8 4.3-3.8 2.1 0 3.8 1.7 4.3 3.8 1.6 0 3.2 1.2 3.2 3.2" />
          <path d="M10 15.5v4.5" />
          <path d="M14 15.5v4.5" />
        </svg>
      );
  }
}
