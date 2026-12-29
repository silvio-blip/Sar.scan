import { useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Bold,
  Code,
  EyeOff,
  FileCode2,
  Heading1,
  Highlighter,
  Italic,
  Link2,
  List,
  Quote,
  Strikethrough,
  Underline,
} from "lucide-react";

export type MessageFormatId =
  | "bold"
  | "italic"
  | "underline"
  | "strike"
  | "highlight"
  | "spoiler"
  | "code"
  | "codeblock"
  | "quote"
  | "list"
  | "heading"
  | "link";

export type MessageFormatOption = {
  id: MessageFormatId;
  label: string;
  marker: string;
  kind: "inline" | "block" | "line" | "link";
  open: string;
  close: string;
  placeholder: string;
  Icon: typeof Bold;
};

export const MESSAGE_FORMAT_OPTIONS: MessageFormatOption[] = [
  {
    id: "bold",
    label: "Negrito",
    marker: "*texto*",
    kind: "inline",
    open: "*",
    close: "*",
    placeholder: "texto",
    Icon: Bold,
  },
  {
    id: "italic",
    label: "Itálico",
    marker: "_texto_",
    kind: "inline",
    open: "_",
    close: "_",
    placeholder: "texto",
    Icon: Italic,
  },
  {
    id: "underline",
    label: "Sublinhado",
    marker: "__texto__",
    kind: "inline",
    open: "__",
    close: "__",
    placeholder: "texto",
    Icon: Underline,
  },
  {
    id: "strike",
    label: "Riscado",
    marker: "~texto~",
    kind: "inline",
    open: "~",
    close: "~",
    placeholder: "texto",
    Icon: Strikethrough,
  },
  {
    id: "highlight",
    label: "Destaque",
    marker: "==texto==",
    kind: "inline",
    open: "==",
    close: "==",
    placeholder: "texto",
    Icon: Highlighter,
  },
  {
    id: "spoiler",
    label: "Spoiler",
    marker: "||texto||",
    kind: "inline",
    open: "||",
    close: "||",
    placeholder: "segredo",
    Icon: EyeOff,
  },
  {
    id: "code",
    label: "Código",
    marker: "`texto`",
    kind: "inline",
    open: "`",
    close: "`",
    placeholder: "código",
    Icon: Code,
  },
  {
    id: "codeblock",
    label: "Bloco",
    marker: "```texto```",
    kind: "block",
    open: "```\n",
    close: "\n```",
    placeholder: "código",
    Icon: FileCode2,
  },
  {
    id: "quote",
    label: "Citação",
    marker: "> texto",
    kind: "line",
    open: "> ",
    close: "",
    placeholder: "citação",
    Icon: Quote,
  },
  {
    id: "list",
    label: "Lista",
    marker: "- item",
    kind: "line",
    open: "- ",
    close: "",
    placeholder: "item",
    Icon: List,
  },
  {
    id: "heading",
    label: "Título",
    marker: "# texto",
    kind: "line",
    open: "# ",
    close: "",
    placeholder: "título",
    Icon: Heading1,
  },
  {
    id: "link",
    label: "Link",
    marker: "[texto](url)",
    kind: "link",
    open: "[",
    close: "](https://)",
    placeholder: "link",
    Icon: Link2,
  },
];

export function hasMessageFormatting(raw: string): boolean {
  if (!raw) return false;
  if (/```[\s\S]+?```/.test(raw)) return true;
  if (/^(?:>\s+|-\s+|#\s+)/m.test(raw)) return true;
  if (/(?:`[^`\n]+`|\|\|[^\n|]+?\|\||\[[^\]]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>"')]+|__[^_\n]+?__|==[^=\n]+?==|\*[^*\n]+?\*|~[^~\n]+?~|(?<![\p{L}\p{N}_])_[^_\n]+?_(?![\p{L}\p{N}_]))/u.test(raw)) {
    return true;
  }
  return false;
}

export function isSafeMessageUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function applyMessageFormat(
  value: string,
  rawStart: number,
  rawEnd: number,
  formatId: MessageFormatId,
): { value: string; nextStart: number; nextEnd: number } {
  const opt = MESSAGE_FORMAT_OPTIONS.find((o) => o.id === formatId);
  if (!opt) return { value, nextStart: rawStart, nextEnd: rawEnd };

  const start = Math.max(0, Math.min(rawStart, value.length));
  const end = Math.max(start, Math.min(rawEnd, value.length));
  const before = value.slice(0, start);
  const selected = value.slice(start, end);
  const after = value.slice(end);

  if (opt.kind === "line") {
    const lineStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
    const rawLineEnd = value.indexOf("\n", end);
    const lineEnd = rawLineEnd === -1 ? value.length : rawLineEnd;
    const block = value.slice(lineStart, lineEnd);
    const lines = block.split("\n");
    const prefix = opt.open;
    const nonEmpty = lines.filter((l) => l.length > 0);
    const allPrefixed = nonEmpty.length > 0 && nonEmpty.every((l) => l.startsWith(prefix));
    const nextLines = lines.map((line) => {
      if (allPrefixed) {
        return line.startsWith(prefix) ? line.slice(prefix.length) : line;
      }
      if (!line && lines.length === 1) return prefix;
      return line.startsWith(prefix) ? line : prefix + line;
    });
    const replaced = nextLines.join("\n");
    const nextVal = value.slice(0, lineStart) + replaced + value.slice(lineEnd);
    if (!selected && !allPrefixed) {
      const caret = lineStart + replaced.length;
      return { value: nextVal, nextStart: caret, nextEnd: caret };
    }
    return {
      value: nextVal,
      nextStart: lineStart,
      nextEnd: lineStart + replaced.length,
    };
  }

  if (opt.kind === "link") {
    const trimmed = selected.trim();
    if (trimmed && isSafeMessageUrl(trimmed)) {
      const wrapped = `[link](${trimmed})`;
      return {
        value: before + wrapped + after,
        nextStart: start + 1,
        nextEnd: start + 5,
      };
    }
    const label = selected || opt.placeholder;
    const urlPlaceholder = "https://";
    const wrapped = `[${label}](${urlPlaceholder})`;
    const urlStart = start + 1 + label.length + 2;
    return {
      value: before + wrapped + after,
      nextStart: urlStart,
      nextEnd: urlStart + urlPlaceholder.length,
    };
  }

  if (opt.kind === "block") {
    const blockOpen = "```\n";
    const blockClose = "\n```";
    if (selected.startsWith("```") && selected.endsWith("```") && selected.length >= 6) {
      const inner = selected.slice(3, -3).replace(/^\n/, "").replace(/\n$/, "");
      return {
        value: before + inner + after,
        nextStart: start,
        nextEnd: start + inner.length,
      };
    }
    if (before.endsWith(blockOpen) && after.startsWith(blockClose)) {
      return {
        value: before.slice(0, -blockOpen.length) + selected + after.slice(blockClose.length),
        nextStart: start - blockOpen.length,
        nextEnd: end - blockOpen.length,
      };
    }
    const body = selected || opt.placeholder;
    const leadNl = before.length > 0 && !before.endsWith("\n") ? "\n" : "";
    const trailNl = after.length > 0 && !after.startsWith("\n") ? "\n" : "";
    const wrapped = `${leadNl}${blockOpen}${body}${blockClose}${trailNl}`;
    const bodyStart = start + leadNl.length + blockOpen.length;
    return {
      value: before + wrapped + after,
      nextStart: bodyStart,
      nextEnd: bodyStart + body.length,
    };
  }

  // Inline toggle (bold, italic, underline, strike, highlight, spoiler, code)
  const { open, close } = opt;
  const openLen = open.length;
  const closeLen = close.length;

  // Guard against confusing `_italic_` with `__underline__`
  const beforeHasExactOpen =
    before.endsWith(open) && (open !== "_" || !before.endsWith("__"));
  const afterHasExactClose =
    after.startsWith(close) && (close !== "_" || !after.startsWith("__"));

  if (beforeHasExactOpen && afterHasExactClose) {
    return {
      value: before.slice(0, -openLen) + selected + after.slice(closeLen),
      nextStart: start - openLen,
      nextEnd: end - openLen,
    };
  }

  const selHasExactWrap =
    selected.length > openLen + closeLen &&
    selected.startsWith(open) &&
    selected.endsWith(close) &&
    (open !== "_" || (!selected.startsWith("__") && !selected.endsWith("__")));

  if (selHasExactWrap) {
    const inner = selected.slice(openLen, -closeLen);
    return {
      value: before + inner + after,
      nextStart: start,
      nextEnd: start + inner.length,
    };
  }

  const body = selected || opt.placeholder;
  return {
    value: before + open + body + close + after,
    nextStart: start + openLen,
    nextEnd: start + openLen + body.length,
  };
}

/**
 * Remove sinais de formatação para pré-visualizações (lista de conversas,
 * citação de resposta e alertas), mascarando spoilers para continuarem ocultos.
 */
export function stripMessageFormatting(raw: string): string {
  if (!raw) return "";
  let s = raw;
  // Blocos de código -> texto compacto
  s = s.replace(/```(?:\w+)?\n?([\s\S]*?)```/g, (_, inner: string) => inner.trim() || "[código]");
  // Spoilers permanecem protegidos na pré-visualização
  s = s.replace(/\|\|([^|\n]+?)\|\|/g, "••••••");
  // Links [texto](url) -> texto
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, "$1");
  // Código inline
  s = s.replace(/`([^`\n]+)`/g, "$1");
  // Sublinhado antes de itálico
  s = s.replace(/__([^_\n]+?)__/g, "$1");
  // Destaque
  s = s.replace(/==([^=\n]+?)==/g, "$1");
  // Negrito, riscado e itálico
  s = s.replace(/\*([^*\n]+?)\*/g, "$1");
  s = s.replace(/~([^~\n]+?)~/g, "$1");
  s = s.replace(/(^|[\s([{"'])(_)([^_\n]+?)(_)(?=$|[\s.,!?;:)\]}"'])/g, "$1$3");
  // Prefixos de linha (citação, lista, título)
  s = s
    .split("\n")
    .map((line) => line.replace(/^(?:>\s+|-\s+|#\s+)/, ""))
    .join(" ");
  return s.replace(/\s+/g, " ").trim();
}

function SpoilerSpan({
  children,
  mine,
}: {
  children: ReactNode;
  mine: boolean;
}) {
  const [revealed, setRevealed] = useState(false);
  return (
    <button
      type="button"
      data-no-swipe="1"
      aria-label={revealed ? "Ocultar spoiler" : "Mostrar spoiler"}
      title={revealed ? "Toca para ocultar" : "Toca para revelar"}
      onClick={(e) => {
        e.stopPropagation();
        setRevealed((v) => !v);
      }}
      className={`mx-0.5 inline rounded-[6px] px-1.5 py-[1px] align-baseline transition-colors duration-150 ${
        revealed
          ? mine
            ? "bg-white/[0.14] text-white"
            : "bg-black/[0.1] text-black"
          : mine
            ? "bg-white/25 text-transparent select-none hover:bg-white/35"
            : "bg-black/22 text-transparent select-none hover:bg-black/30"
      }`}
    >
      <span className={revealed ? "" : "blur-[5px]"}>{children}</span>
    </button>
  );
}

const INLINE_TOKEN_RE =
  /`([^`\n]+)`|\|\|([^\n|]+?)\|\||\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"')]+)|__([^_\n]+?)__|==([^=\n]+?)==|\*([^*\n]+?)\*|~([^~\n]+?)~|(?<![\p{L}\p{N}_])_([^_\n]+?)_(?![\p{L}\p{N}_])/gu;

function renderInlineNodes(text: string, mine: boolean, keyPrefix: string, depth = 0): ReactNode[] {
  if (!text || depth > 4) return [text];
  const nodes: ReactNode[] = [];
  const regex = new RegExp(INLINE_TOKEN_RE.source, "gu");
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const key = `${keyPrefix}-${idx++}`;
    const [
      full,
      code,
      spoiler,
      linkLabel,
      linkUrl,
      bareUrl,
      underline,
      highlight,
      bold,
      strike,
      italic,
    ] = match;

    if (code !== undefined) {
      nodes.push(
        <code
          key={key}
          className={`mx-0.5 rounded-[6px] px-1.5 py-[1px] font-mono text-[13px] ${
            mine ? "bg-white/[0.16] text-[#d8ff7a]" : "bg-black/[0.09] text-black/90"
          }`}
        >
          {code}
        </code>,
      );
    } else if (spoiler !== undefined) {
      nodes.push(
        <SpoilerSpan key={key} mine={mine}>
          {renderInlineNodes(spoiler, mine, `${key}-sp`, depth + 1)}
        </SpoilerSpan>,
      );
    } else if (linkLabel !== undefined && linkUrl !== undefined && isSafeMessageUrl(linkUrl)) {
      nodes.push(
        <a
          key={key}
          data-no-swipe="1"
          href={linkUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className={`font-semibold underline decoration-[1.5px] underline-offset-2 break-all ${
            mine ? "text-[#aeff00]" : "text-[#2f4a00]"
          }`}
        >
          {renderInlineNodes(linkLabel, mine, `${key}-ln`, depth + 1)}
        </a>,
      );
    } else if (bareUrl !== undefined && isSafeMessageUrl(bareUrl)) {
      const cleaned = bareUrl.replace(/[.,!?;:]+$/, "");
      const trailing = bareUrl.slice(cleaned.length);
      nodes.push(
        <a
          key={key}
          data-no-swipe="1"
          href={cleaned}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className={`font-semibold underline decoration-[1.5px] underline-offset-2 break-all ${
            mine ? "text-[#aeff00]" : "text-[#2f4a00]"
          }`}
        >
          {cleaned}
        </a>,
      );
      if (trailing) nodes.push(trailing);
    } else if (underline !== undefined) {
      nodes.push(
        <span key={key} className="underline decoration-[1.5px] underline-offset-2">
          {renderInlineNodes(underline, mine, `${key}-u`, depth + 1)}
        </span>,
      );
    } else if (highlight !== undefined) {
      nodes.push(
        <mark
          key={key}
          className={`rounded-[6px] px-1 py-[1px] font-medium ${
            mine ? "bg-[#aeff00]/90 text-[#0e1600]" : "bg-[#aeff00]/65 text-[#0e1600]"
          }`}
        >
          {renderInlineNodes(highlight, mine, `${key}-hl`, depth + 1)}
        </mark>,
      );
    } else if (bold !== undefined) {
      nodes.push(
        <strong key={key} className="font-extrabold">
          {renderInlineNodes(bold, mine, `${key}-b`, depth + 1)}
        </strong>,
      );
    } else if (strike !== undefined) {
      nodes.push(
        <s key={key} className="line-through opacity-75">
          {renderInlineNodes(strike, mine, `${key}-s`, depth + 1)}
        </s>,
      );
    } else if (italic !== undefined) {
      nodes.push(
        <em key={key} className="italic">
          {renderInlineNodes(italic, mine, `${key}-i`, depth + 1)}
        </em>,
      );
    } else {
      nodes.push(full);
    }
    lastIndex = match.index + full.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

export function FormattedMessageText({
  text,
  mine,
}: {
  text: string;
  mine: boolean;
}) {
  if (!text) return null;

  // Divide primeiro por blocos de código ```...```
  const parts = text.split(/(```[\s\S]*?```)/g);
  return (
    <div className="space-y-1 break-words">
      {parts.map((part, pIdx) => {
        if (!part) return null;
        if (part.startsWith("```") && part.endsWith("```") && part.length >= 6) {
          const codeBody = part.slice(3, -3).replace(/^\n/, "").replace(/\n$/, "");
          return (
            <pre
              key={`cb-${pIdx}`}
              data-no-swipe="1"
              className={`my-1 overflow-x-auto rounded-[12px] px-3 py-2 font-mono text-[12.5px] leading-relaxed whitespace-pre-wrap break-words ${
                mine
                  ? "bg-white/[0.12] text-[#d8ff7a] ring-1 ring-white/10"
                  : "bg-black/[0.08] text-black/90 ring-1 ring-black/[0.06]"
              }`}
            >
              <code>{codeBody}</code>
            </pre>
          );
        }

        const lines = part.split("\n");
        // Evitar linhas vazias fantasmas imediatamente antes/depois de bloco de código
        const trimmedLines = lines.filter(
          (line, i) =>
            !(line === "" && ((pIdx > 0 && i === 0) || (pIdx < parts.length - 1 && i === lines.length - 1))),
        );
        if (trimmedLines.length === 0) return null;

        return (
          <div key={`seg-${pIdx}`} className="space-y-0.5">
            {trimmedLines.map((line, lIdx) => {
              const key = `l-${pIdx}-${lIdx}`;
              if (line.startsWith("# ")) {
                return (
                  <p key={key} className="text-[16.5px] font-extrabold leading-snug tracking-tight">
                    {renderInlineNodes(line.slice(2), mine, key)}
                  </p>
                );
              }
              if (line.startsWith("> ")) {
                return (
                  <blockquote
                    key={key}
                    className={`my-0.5 flex items-stretch gap-2 rounded-[10px] px-2.5 py-1.5 text-[14px] ${
                      mine ? "bg-white/[0.1] text-white/88" : "bg-black/[0.05] text-black/78"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`w-[3px] shrink-0 rounded-full ${
                        mine ? "bg-[#aeff00]" : "bg-[#2f4a00]"
                      }`}
                    />
                    <span className="min-w-0 flex-1 italic">
                      {renderInlineNodes(line.slice(2), mine, key)}
                    </span>
                  </blockquote>
                );
              }
              if (line.startsWith("- ")) {
                return (
                  <div key={key} className="flex items-start gap-2 pl-0.5">
                    <span
                      aria-hidden="true"
                      className={`mt-[8px] size-1.5 shrink-0 rounded-full ${
                        mine ? "bg-[#aeff00]" : "bg-[#2f4a00]"
                      }`}
                    />
                    <span className="min-w-0 flex-1 whitespace-pre-wrap">
                      {renderInlineNodes(line.slice(2), mine, key)}
                    </span>
                  </div>
                );
              }
              if (line === "") {
                return <div key={key} className="h-1.5" />;
              }
              return (
                <p key={key} className="whitespace-pre-wrap">
                  {renderInlineNodes(line, mine, key)}
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Barra compacta de formatação que surge em linha única apenas quando o
 * utilizador seleciona texto no campo da mensagem. Sem lista explicativa:
 * a documentação completa fica na Política de Privacidade.
 */
export function ComposerFormatBar({
  hasSelection,
  onApply,
}: {
  hasSelection: boolean;
  onApply: (id: MessageFormatId) => void;
}) {
  const preventBlur = (e: { preventDefault: () => void }) => {
    e.preventDefault();
  };

  return (
    <AnimatePresence initial={false}>
      {hasSelection && (
        <motion.div
          key="composer-format-bar"
          initial={{ opacity: 0, y: 6, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 6, scale: 0.96 }}
          transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
          className="mb-2 flex w-full items-center gap-1 overflow-x-auto rounded-full bg-white/95 p-1.5 shadow-[0_10px_28px_rgba(0,0,0,0.12)] ring-1 ring-black/[0.08] no-scrollbar"
          data-no-swipe="1"
        >
          {MESSAGE_FORMAT_OPTIONS.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              title={label}
              aria-label={label}
              onMouseDown={preventBlur}
              onPointerDown={preventBlur}
              onClick={() => onApply(id)}
              className="pressable flex size-8 shrink-0 items-center justify-center rounded-full bg-black/[0.05] text-black hover:bg-black hover:text-[#aeff00]"
            >
              <Icon className="size-4" strokeWidth={2} />
            </button>
          ))}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
