# Sar scan — Nutrição Inteligente com IA

Um só aplicativo, em duas formas de uso:

- **Web** — o site onde se veem as prévias das alterações em tempo real, o mais rápido possível.
- **Telemóvel (Capacitor)** — o mesmo código web instalado como app no dispositivo do utilizador.

Não há um segundo app nativo neste repositório. O antigo app Android em Kotlin foi removido na vaga de edições de 2026-12-25 para manter uma única base de código (`src/`).

## Identidade e versão (não mudar sem decisão do Zerox)

- `applicationId`: `com.sarscan.new`
- `versionCode`: **4**
- `versionName`: **1.0.3**
- `targetSdk`: **35**

Recompilações de teste mantêm sempre a mesma versão. A versão só sobe **1** acima da atual quando for para enviar para a Play Store, assinado com a keystore validada do Zerox (uma keystore diferente obrigaria a criar um novo aplicativo na Play Store).

## Stack

- React 19 + Vite + TanStack Router/Query + Tailwind (`src/`)
- Capacitor 8 para o app instalado no telemóvel (`capacitor.config.json`, `webDir: dist`)
- Backend web Express (`src/lib/app.server.ts`, exposto por `server.ts` e por `api/index.ts` na Vercel)
- Supabase: base de dados, auth (e-mail/password e OAuth Google/Microsoft), storage e Edge Functions (`supabase/`)
- IA: Gemini (principal) com fallback Groq, sempre no servidor
- Pagamentos: Stripe na web, Google Play Billing no app instalado

## Prévia web (fluxo de trabalho)

As alterações veem-se primeiro na web. Só depois de aprovadas é que se compila para o telemóvel.

```bash
npm install
npm run dev
```

A prévia fica em `http://localhost:3000`.

Variáveis de ambiente: copiar `.env.example` para `.env` e preencher. Regras de segurança:

- No cliente/browser só entram variáveis `VITE_*` públicas (URL do Supabase e chave publishable/anon).
- **Nunca** colocar `SUPABASE_SERVICE_ROLE_KEY` nem qualquer segredo (Stripe, Gemini, Groq, SMTP, FCM, Google Play) em variável `VITE_*`, no código do cliente ou na tabela `app_settings`. Segredos vivem apenas em variáveis de ambiente do servidor.
- A tabela `app_settings` guarda apenas configurações não secretas da campanha (`campaign_*`).

## Login social (OAuth)

Botões Google e Microsoft (`azure`) via Supabase Auth, na web e no app Capacitor:

- Web: redirect para a origem do site (`/`).
- App instalado: browser do sistema + retorno por deep link `com.sarscan.new://auth-callback`.

Para funcionar live é preciso configurar cada provedor no painel Supabase (Authentication → Providers) com as credenciais OAuth de cada serviço e adicionar os redirect URLs (origem web + deep link) em Authentication → URL Configuration. Só estes dois provedores sociais nesta fase (decisão do Zerox).

## Base de dados

As migrações estão em `supabase/migrations/`. Alterações novas entram como ficheiros novos de migração (nunca editar migrações antigas já aplicadas) e só são aplicadas à base de dados real depois de aprovação.

## Compilação e assinatura (fase posterior)

Nesta fase **não se compila** nada para Android. Quando chegar essa fase:

1. Gerar o projeto Android do Capacitor a partir deste código (preservando `android/app/google-services.json` e `android/app/src/main/res/values/strings.xml`, que já estão no repo) e registar o intent filter do deep link `com.sarscan.new://auth-callback`.
2. Compilar mantendo `versionCode 4` / `versionName 1.0.3` para testes.
3. Para a Play Store: subir a versão só 1 acima da atual e assinar com a keystore validada do Zerox. A keystore e as suas passwords nunca são enviadas nem guardadas em chat, código ou repositório.
