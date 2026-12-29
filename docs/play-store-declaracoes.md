# Sar Scan — declarações Play Store (antes do AAB)

- Conta/pacote: Sar Scan / com.sarscan.new. Não enviar revisão antes de confirmar AAB final.
- Privacidade: https://sar-scan.vercel.app/direitos-privacidade?tab=privacidade
- Eliminação conta/dados (pública, sem login): https://sar-scan.vercel.app/excluir-conta
- Público-alvo: 16–17 e 18+. Sem anúncios/AdMob/ID publicidade. Saúde: nutrição/gestão peso + atividade/fitness; disclaimer não médico.
- Localização: precisa/aproximada só foreground, durante mapa/corrida/atividade iniciada; sem background. Declarar funcionalidade/personalização, opcional, partilha conforme visibilidade.
- Microfone: só chamada de voz iniciada/aceite; áudio não gravado. FGS microphone durante chamada.
- Câmara/fotos: scan IA, perfil/mensagens escolhidas. Galeria interna enumera fotos, por isso READ_MEDIA_IMAGES/READ_MEDIA_VISUAL_USER_SELECTED e legacy maxSdk 32 continuam necessários; declarar seleção/envio e análise IA. Não afirmar que fotos nunca saem do dispositivo.
- Exact alarm/full-screen: chamada recebida e alarme água opcional escolhido pelo utilizador; declarar núcleo alarme/lembrete + chamadas. Se Play recusar água, manter full-screen só chamadas e heads-up para água.
- Notificações/push: mensagens, chamadas, convites, água. Boot: reagendar lembretes. Bateria: só se utilizador ativar fiabilidade alarme/chamadas.
- Pagamentos Android: Google Play Billing exclusivamente; sem link/redirect Stripe dentro da app Android. Produtos únicos, sem subscrição/renovação.
- Segurança dados: conta, saúde/fitness, fotos, mensagens, voz efémera em chamada, localização, interações, IDs, compras; encriptação trânsito; eliminação conta Sim com URL pública.
