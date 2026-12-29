/**
 * Textos legais completos do Sar Scan (PT, versão que faz fé).
 * Descrevem o funcionamento REAL da app: nutrição por IA, Comunidade
 * (mapa/localização, mensagens E2E, chamadas, push), corridas com
 * apostas em scans e fragmentos por km. Atualizar sempre que uma
 * funcionalidade mudar o tratamento de dados ou as regras de uso.
 */
export type LegalSection = { title: string; text: string };

export const LEGAL_UPDATED = "29 de dezembro de 2026";

export const TERMS_SECTIONS: LegalSection[] = [
  {
    title: "1. Quem somos e aceitação",
    text: "O Sar Scan é uma aplicação de nutrição e atividade física operada em Portugal pelo seu responsável (empresário em nome individual). Ao criar conta ou usar a app (web ou instalada), aceitas estes Termos e a Política de Privacidade. Se não concordares, não uses o serviço. Tens de ter pelo menos 16 anos; menores só com consentimento de quem exerce as responsabilidades parentais.",
  },
  {
    title: "2. O serviço",
    text: "O Sar Scan estima nutrientes a partir de fotografias de alimentos com inteligência artificial, regista refeições, água, peso e metas, e inclui uma Comunidade opcional: mapa de atividade, amigos, mensagens, chamadas de voz, corridas partilhadas, apostas em scans entre utilizadores e fragmentos ganhos a andar/correr. As estimativas de IA são aproximações e podem errar; confirma sempre valores críticos nos rótulos dos alimentos.",
  },
  {
    title: "3. Não é aconselhamento médico",
    text: "Nada na app substitui diagnóstico, prescrição ou acompanhamento médico, nutricional ou psicológico. Não uses o Sar Scan para decidir tratamentos, doses de medicação (incl. insulina) ou dietas clínicas. Em caso de doença, gravidez, transtorno alimentar ou sintomas, procura um profissional de saúde. A atividade física sugerida deve ser adaptada à tua condição; para se sentires mal.",
  },
  {
    title: "4. Conta e segurança",
    text: "És responsável pela veracidade dos dados, pela confidencialidade da senha e por toda a atividade na tua conta. O acesso pode ser por e-mail/senha ou Google. A recuperação de senha usa um código de 15 caracteres enviado por e-mail. Avisa-nos de imediato se suspeitares de uso não autorizado. Podemos suspender contas com uso fraudulento, abusivo ou que viole estes Termos.",
  },
  {
    title: "5. Scans, planos e pagamentos",
    text: "Scans são créditos internos de utilização da análise por IA, sem valor monetário, não convertíveis em dinheiro e não transferíveis entre contas, salvo as regras expressas de apostas/recompensas. Packs pagos são pagamento único: benefícios do pack de nível são vitalícios, sem renovação nem cobrança automática, e só podes comprar um nível maior que o atual; o Pack Avulso de scans pode ser comprado quantas vezes quiseres. Na app Android instalada, packs digitais são comprados exclusivamente através do Google Play Billing, sem direcionamento para pagamento web/Stripe dentro da app; no navegador, o pagamento é processado pela Stripe e nunca guardamos dados completos de cartão. Reembolsos seguem a lei aplicável e as regras da loja onde compraste.",
  },
  {
    title: "6. Fragmentos por quilómetro",
    text: "Ao registares atividade válida ganhas fragmentos à taxa de 0,1 por km (10 km = 1 fragmento = 1 scan), com limite de 1 scan grátis por dia. Distância a velocidade anormal (acima de cerca de 22 km/h, incompatível com andar/correr) não conta, para impedir batota em veículo; contas de administração estão isentas desta regra. Fragmentos resgatam-se na Loja sem pagamento (1 fragmento = 1 scan). Podemos ajustar taxa/limites para o futuro, sem retirar saldos já ganhos, e anular fragmentos obtidos por fraude ou manipulação de GPS.",
  },
  {
    title: "7. Corridas e apostas em scans",
    text: "Quem cria uma corrida define distância, data e, se quiser, o valor da aposta em scans. Só entra quem tiver scans suficientes, que ficam retidos no pote ao participar. O primeiro a completar a distância alvo ganha o pote, que fica disponível em Perfil → Recompensas para reivindicar. Quem cria pode cancelar a corrida, com reembolso total das apostas retidas. Corridas terminadas mostram ranking com distâncias/tempos; agendadas ou em curso podem ser arquivadas, mas não removidas. Apostas são apenas em scans internos, sem dinheiro real — não são jogo a dinheiro. Resultados obtidos com GPS manipulado, velocidade anormal ou dados falsos podem ser anulados e os scans revertidos.",
  },
  {
    title: "8. Comunidade: conduta",
    text: "Na Comunidade (perfil, mapa, mensagens, chamadas, corridas) é proibido: assediar, ameaçar, perseguir (stalking), discriminar, enviar spam, conteúdo sexual com menores, conteúdo ilegal, fazer-se passar por outra pessoa, ou usar a localização de terceiros para os seguir ou abordar sem consentimento. Podes bloquear e denunciar utilizadores (a denúncia pede o motivo). Violações podem levar a remoção de conteúdo, suspensão ou eliminação da conta e, quando a lei o exigir, comunicação às autoridades.",
  },
  {
    title: "9. Localização e segurança pessoal",
    text: "A partilha de localização é opcional e controlada por ti (ver Política de Privacidade). Nunca partilhes a tua posição exata com desconhecidos nem marques encontros em locais isolados. A app não é um serviço de emergência nem de localização de pessoas: em perigo, liga 112. Não uses o mapa enquanto conduzes.",
  },
  {
    title: "10. Mensagens e chamadas",
    text: "As mensagens da Comunidade ficam guardadas no teu dispositivo e, temporariamente, na nossa base de dados (limite de 500 mensagens por utilizador; ao passar o limite, as mensagens desse utilizador são apagadas da base de dados e o ciclo recomeça, ficando apenas as cópias locais), para entrega, notificações e sincronização dos teus dispositivos. Chamadas de voz são entre utilizadores e dependem de microfone, rede e permissões do sistema. É proibido gravar ou divulgar chamadas/mensagens de terceiros sem o consentimento exigido por lei.",
  },
  {
    title: "11. Conteúdo do utilizador e propriedade intelectual",
    text: "Manténs os direitos sobre fotos e conteúdos que envias; concedes-nos apenas a licença necessária para os processar e mostrar dentro do serviço (ex.: foto de perfil, refeição partilhada). A marca, o design, o código e os conteúdos do Sar Scan pertencem ao seu responsável e estão protegidos por lei. Não copies, faças engenharia inversa nem explores comercialmente a app sem autorização, salvo o permitido por lei.",
  },
  {
    title: "12. Uso aceitável e anti-fraude",
    text: "É proibido automatizar abusos (bots, scraping em massa), contornar limites de scans, criar contas para obter créditos indevidos, manipular GPS/velocidade, interferir com a segurança ou sobrecarregar a infraestrutura. Podemos limitar, suspender ou encerrar contas e reverter créditos obtidos em violação destas regras.",
  },
  {
    title: "13. Disponibilidade e responsabilidade",
    text: "Trabalhamos para manter o serviço disponível, mas ele é prestado \"tal como está\", podendo haver interrupções, erros de estimativa da IA, atrasos de notificações ou perda de dados locais no dispositivo. Na máxima medida permitida por lei, não respondemos por danos indiretos ou decisões tomadas com base nas estimativas. Nada nestes Termos limita direitos imperativos do consumidor nem a responsabilidade por dolo ou negligência grave.",
  },
  {
    title: "14. Alterações, lei aplicável e contacto",
    text: "Podemos atualizar estes Termos; alterações relevantes são comunicadas na app e a data de atualização é indicada nesta página. Continuar a usar o serviço após a entrada em vigor significa aceitação. Aplica-se a lei portuguesa. Para questões sobre estes Termos, contacta o responsável em silviok5000@gmail.com ou pelo canal de suporte na app. Consumidores podem recorrer às entidades de resolução alternativa de litígios e à plataforma europeia de resolução de litígios em linha.",
  },
];

export const PRIVACY_SECTIONS: LegalSection[] = [
  {
    title: "1. Responsável e âmbito",
    text: "O responsável pelo tratamento dos teus dados pessoais é o operador do Sar Scan em Portugal (empresário em nome individual). Esta política explica, nos termos do RGPD e da lei portuguesa de proteção de dados, que dados tratamos, porquê, com que fundamento, durante quanto tempo e quais os teus direitos. Contacto do responsável para privacidade e exercício de direitos: silviok5000@gmail.com (também podes usar o canal de suporte na app). Não temos encarregado de proteção de dados designado por não ser legalmente exigido à nossa escala; os pedidos são tratados diretamente pelo responsável.",
  },
  {
    title: "2. Dados que tratamos",
    text: "Conta e perfil: e-mail, nome, foto de perfil, identificadores de login Google (se usares). Saúde/nutrição (dados sensíveis): idade, sexo, peso, altura, metas, refeições, água, fotos de alimentos enviadas para análise e estimativas geradas. Comunidade: perfil social (nome/@utilizador, foto, público ou privado), amigos, pedidos, bloqueios, denúncias com motivo, presença/atividade, corridas, resultados, apostas, scans/fragmentos e recompensas. Localização: apenas com permissão (secção 5). Dispositivo/técnicos: tokens de notificações push, registos de erro e de segurança, endereço IP e dados de sessão necessários ao funcionamento.",
  },
  {
    title: "3. Finalidades e fundamentos",
    text: "Prestação do serviço e contrato: conta, análise nutricional, registos, Comunidade, corridas, apostas e fragmentos. Consentimento: localização, notificações push, perfil público e dados de saúde que introduzes para personalizar metas — podes retirar o consentimento a qualquer momento, sem afetar o tratamento anterior. Interesse legítimo: segurança, prevenção de fraude/abuso (incl. velocidade anormal e manipulação de GPS), melhoria e estatísticas agregadas. Obrigação legal: faturação e pedidos de autoridades competentes.",
  },
  {
    title: "4. Inteligência artificial e fotos",
    text: "As fotos de alimentos que envias para scan/chat são transmitidas a prestadores de IA para reconhecimento e estimativa nutricional, apenas para responder ao teu pedido. Não usamos as tuas fotos para treinar modelos próprios nem as vendemos. Evita enviar fotos com pessoas identificáveis, documentos ou dados que não queiras partilhar com esses prestadores. As estimativas são probabilísticas e podem estar erradas.",
  },
  {
    title: "5. Localização no mapa da Comunidade",
    text: "A localização só é recolhida/partilhada se deres permissão ao sistema e ativares a visibilidade na Comunidade; sem atividade a decorrer, não apareces no mapa e, ao parar, sais de imediato. Tu escolhes localização exata ou aproximada e quem te pode ver (amigos, pessoas perto ou participantes). Por defeito, e sempre para estranhos, a posição mostrada é aproximada (deslocada cerca de 60–100 m). A posição exata só é partilhada se escolheres esse modo ou com quem aceitar correr contigo na mesma corrida, durante essa atividade. Zonas seguras que definas escondem-te sempre. Perfis privados não aparecem em sugestões e só são encontrados por pesquisa do nome/@utilizador exato; perfis públicos podem aparecer em sugestões e receber pedidos/convites. Podes desligar permissão e visibilidade a qualquer momento. Não fazemos rastreio contínuo em segundo plano fora de atividade iniciada por ti.",
  },
  {
    title: "6. Mensagens e sincronização",
    text: "O histórico permanente das mensagens vive localmente no teu aparelho. Para entrega fiável, notificações com o texto da mensagem e sincronização de um dispositivo/conta nova, guardamos também uma cópia temporária na base de dados, acessível apenas aos membros da conversa (controlo de acesso RLS), com limite de 500 mensagens por utilizador: ao passar o limite, todas as mensagens desse utilizador são apagadas da base de dados e o ciclo recomeça a guardar as próximas, ficando apenas as cópias locais. A sincronização direta entre os teus dispositivos (QR/NFC/código, com confirmação por impressão digital/senha do aparelho) transfere os dados diretamente entre dispositivos. Apagar para todos remove a cópia temporária e marca a mensagem como apagada, mas não remove capturas de ecrã já feitas por terceiros.",
  },
  {
    title: "7. Chamadas e notificações push",
    text: "Chamadas de voz ligam os utilizadores através de prestadores de sinalização/transporte; não gravamos chamadas. Para te avisar de mensagens, chamadas, convites para correr e lembretes de água, usamos notificações push (Firebase Cloud Messaging na app instalada e Web Push no navegador), com token do dispositivo guardado na tua conta. A notificação de mensagem mostra o remetente e o texto da mensagem, e pode permitir responder diretamente na notificação. Podes desligar notificações nas definições do sistema/app.",
  },
  {
    title: "8. Corridas, apostas, fragmentos e recompensas",
    text: "Guardamos corridas criadas/participadas, convites, distâncias, tempos, rankings, apostas em scans (valores retidos, pote, vencedor), saldo de scans/fragmentos, limite diário de fragmentos e recompensas por reivindicar, para executar estas funcionalidades, prevenir fraude e resolver disputas. Estes registos são visíveis para os participantes envolvidos (ex.: foto/nome de quem criou/convidou e ranking final). Scans e fragmentos não têm valor monetário.",
  },
  {
    title: "8A. Permissões do dispositivo",
    text: "Câmara: fotografar alimentos para análise por IA e, se escolheres, foto de perfil/conteúdo. Fotografias/galeria: apenas imagens que selecionares para scan, perfil ou mensagens; essas imagens podem ser transmitidas ao prestador de IA ou aos destinatários que escolheres. Microfone: apenas durante chamadas de voz iniciadas/aceites por ti; não gravamos chamadas. Localização precisa/aproximada: apenas em primeiro plano e durante mapa, corrida ou atividade que inicies, conforme a visibilidade escolhida; não recolhemos localização em segundo plano. Notificações: mensagens, chamadas, convites e lembretes. Alarme exato e ecrã inteiro: apenas para chamada recebida e, se ativares esse modo, lembrete de água à hora escolhida, incluindo com ecrã bloqueado. Bluetooth/áudio: encaminhar chamada para auriculares. Podes recusar ou revogar permissões nas definições do sistema; a funcionalidade correspondente deixa de funcionar.",
  },
  {
    title: "9. Com quem partilhamos dados",
    text: "Não vendemos dados pessoais. Usamos subcontratantes apenas para operar o serviço: alojamento/base de dados e autenticação (Supabase), alojamento web (Vercel), notificações (Google Firebase), login Google, prestadores de IA para análise de fotos/texto, sinalização/transporte de chamadas de voz, mapas (OpenFreeMap/MapLibre — os pedidos de tiles podem revelar o teu IP e a zona do mapa ao prestador) e pagamentos (Stripe/Google Play, quando aplicável). Cada um trata dados apenas segundo as nossas instruções ou como responsável independente nos seus termos. Alguns prestadores podem tratar dados fora do EEE, com salvaguardas adequadas (ex.: cláusulas contratuais-tipo). Outros utilizadores veem apenas o que a tua visibilidade permitir (secções 5 e 8).",
  },
  {
    title: "10. Conservação",
    text: "Conta e registos nutricionais: enquanto a conta existir. Mensagens na base de dados: temporárias, limite de 500 por utilizador com apagamento em ciclo (secção 6); histórico local: até apagares no aparelho. Presença/localização ao vivo: apenas durante a atividade, com expiração automática. Sinais de chamada e convites: temporários, com expiração. Denúncias e registos de segurança/fraude: pelo tempo necessário para investigar e defender direitos. Dados de faturação: prazos legais (em regra 10 anos em Portugal). Ao pedires eliminação da conta, concluímos apagamento/anonimização em regra até 30 dias, salvo registos de faturação/pagamento, segurança, fraude e denúncias que a lei ou defesa de direitos exija conservar pelo prazo aplicável; cópias de segurança são eliminadas no ciclo normal de rotação.",
  },
  {
    title: "11. Segurança",
    text: "Aplicamos encriptação em trânsito (TLS), controlo de acesso por utilizador na base de dados (RLS), chaves de serviços guardadas apenas no servidor/base de dados (nunca na app), e acesso às mensagens limitado aos membros de cada conversa. Nenhum sistema é 100% seguro: protege o teu aparelho e senha e avisa-nos de qualquer suspeita. Em caso de violação de dados com risco para ti, notificamos a autoridade e, quando exigido, os utilizadores afetados.",
  },
  {
    title: "12. Os teus direitos",
    text: "Tens direito de acesso, retificação, apagamento, limitação, oposição, portabilidade e de retirar consentimentos, bem como de não ficar sujeito a decisões exclusivamente automatizadas com efeitos significativos. Podes editar perfil e visibilidade na app, bloquear/denunciar utilizadores e eliminar a conta em Perfil. Para exercer direitos, escreve para silviok5000@gmail.com ou usa o canal de suporte na app; também podes pedir eliminação sem iniciar sessão em https://sar-scan.vercel.app/excluir-conta; respondemos em regra no prazo de 1 mês. Tens ainda o direito de reclamar junto da Comissão Nacional de Proteção de Dados (CNPD).",
  },
  {
    title: "13. Menores e dados de saúde",
    text: "O serviço destina-se a maiores de 16 anos (menores só com consentimento parental). Dados de saúde/nutrição que introduzes são tratados apenas para as funcionalidades que pedes, com base no teu consentimento explícito ao introduzi-los; não os usamos para publicidade nem os partilhamos com outros utilizadores, salvo o que tu próprio partilhares (ex.: refeição de recuperação após corrida).",
  },
  {
    title: "14. Cookies/armazenamento local e alterações",
    text: "Usamos armazenamento local/cookies estritamente necessários para sessão, preferências, funcionamento offline e mensagens locais; não usamos cookies de publicidade de terceiros. Podemos atualizar esta política; alterações relevantes são comunicadas na app e a data é indicada nesta página. Última atualização: " +
      LEGAL_UPDATED +
      ".",
  },
];
