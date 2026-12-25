// Markdown das respostas da IA, isolado para carregar em separado
// (react-markdown + remark-gfm fora do arranque do chat).
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

export default function ChatMarkdown({ children }: { children: string }) {
  return <Markdown remarkPlugins={[remarkGfm]}>{children}</Markdown>;
}
