import { createFileRoute, Link } from "@tanstack/react-router";
import { Trash2, Mail, ShieldCheck } from "lucide-react";

export const Route = createFileRoute("/excluir-conta")({
  component: ExcluirContaPublica,
});

function ExcluirContaPublica() {
  return (
    <main className="min-h-dvh w-full overflow-x-clip px-4 py-10 text-neutral-900">
      <div className="mx-auto max-w-2xl space-y-6">
        <p className="text-center text-xs font-black uppercase tracking-[0.2em] text-primary">Sar Scan</p>
        <header className="space-y-3 text-center">
          <Trash2 className="mx-auto size-10 text-primary" />
          <h1 className="text-3xl font-black">Eliminar conta e dados</h1>
          <p className="text-[15px] leading-7 text-black/65">Podes pedir a eliminação da tua conta Sar Scan e dos dados associados sem iniciar sessão nesta página.</p>
        </header>
        <section className="glass-card space-y-3 p-6">
          <h2 className="font-bold">Como pedir</h2>
          <ol className="list-decimal space-y-2 pl-5 text-[15px] leading-7 text-black/70">
            <li>Na app: Perfil → Apagar Conta, confirma a senha e desliza para confirmar.</li>
            <li>Sem acesso à app: envia um e-mail do endereço da conta para <a className="font-bold text-primary underline" href="mailto:silviok5000@gmail.com?subject=Eliminar%20conta%20Sar%20Scan">silviok5000@gmail.com</a> com o assunto “Eliminar conta Sar Scan”.</li>
            <li>Podemos pedir uma verificação de identidade proporcional para impedir eliminação por terceiros.</li>
          </ol>
        </section>
        <section className="glass-card space-y-3 p-6">
          <h2 className="font-bold">Dados eliminados</h2>
          <p className="text-[15px] leading-7 text-black/70">Conta, perfil, registos de nutrição/água/peso/metas, fotos enviadas, perfil da Comunidade, amigos, presença/localização, corridas, scans/fragmentos/recompensas, tokens de notificação e cópias temporárias de mensagens controladas pelo Sar Scan. Mensagens já guardadas localmente noutros dispositivos ou capturas de ecrã de terceiros não podem ser recolhidas.</p>
        </section>
        <section className="glass-card space-y-3 p-6">
          <h2 className="font-bold">Prazos e retenção limitada</h2>
          <p className="text-[15px] leading-7 text-black/70">Concluímos o pedido em regra até 30 dias. Registos de faturação/pagamento, segurança, prevenção de fraude e denúncias podem ser conservados apenas pelo prazo legalmente exigido ou necessário à defesa de direitos (faturação, em regra, 10 anos em Portugal), depois eliminados ou anonimizados. Cópias de segurança saem no ciclo normal de rotação.</p>
          <p className="flex gap-2 text-sm text-black/60"><ShieldCheck className="size-5 shrink-0 text-primary" /> Eliminar a conta é irreversível e não gera reembolso automático de packs; reembolsos seguem a lei e as regras da loja da compra.</p>
        </section>
        <p className="text-center text-sm text-black/55"><Mail className="mr-1 inline size-4" /> Responsável: operador do Sar Scan em Portugal — silviok5000@gmail.com · <Link className="underline" to="/direitos-privacidade" search={{ tab: "privacidade" }}>Política de Privacidade</Link></p>
      </div>
    </main>
  );
}
