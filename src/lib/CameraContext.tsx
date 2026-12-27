import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from "react";
import { toast } from "@/lib/toast";
import { initAppNotifications } from "./notifications";

interface CameraContextType {
  stream: MediaStream | null;
  startCamera: (
    preferredFacing?: "environment" | "user",
    opts?: { silent?: boolean; force?: boolean },
  ) => Promise<void>;
  cameraError: "denied" | "unavailable" | null;
  startCameraWithId: (deviceId: string) => Promise<void>;
  stopCamera: (keepState?: boolean) => void;
  streamOn: boolean;
  facingMode: "environment" | "user";
  toggleCamera: () => Promise<void>;
  logs: string[];
  devicesList: MediaDeviceInfo[];
  clearLogs: () => void;
  refreshDevices: () => Promise<void>;
  isSwitching: boolean;
}

const CameraContext = createContext<CameraContextType | undefined>(undefined);

export const CameraProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [streamOn, setStreamOn] = useState(false);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [logs, setLogs] = useState<string[]>([]);
  const [devicesList, setDevicesList] = useState<MediaDeviceInfo[]>([]);
  const [isSwitching, setIsSwitching] = useState(false);
  const [cameraError, setCameraError] = useState<"denied" | "unavailable" | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const startPromiseRef = useRef<Promise<void> | null>(null);
  // Travão anti-retry: sem isto, cada mount/visibilitychange/remount do
  // scanner voltava a chamar getUserMedia (cascata de constraints incluída)
  // mesmo com permissão negada ou hardware indisponível — retries sem fim
  // a martelar o sensor. Chamadas automáticas (sem force) respeitam o
  // backoff; force é o toque explícito do utilizador e passa sempre.
  const failureRef = useRef({ count: 0, autoBlockedUntil: 0 });
  const noteCameraFailure = useCallback((denied: boolean) => {
    const f = failureRef.current;
    f.count += 1;
    // Negada: a permissão não muda sozinha — automático só volta a tentar
    // passado 1 min (ou no toque em reativar, force). Indisponível/ocupada:
    // backoff exponencial 2s→4s→8s→16s→30s (teto).
    const delay = denied ? 60_000 : Math.min(30_000, 2_000 * 2 ** (f.count - 1));
    f.autoBlockedUntil = Date.now() + delay;
  }, []);
  const noteCameraSuccess = useCallback(() => {
    failureRef.current = { count: 0, autoBlockedUntil: 0 };
  }, []);
  const facingModeRef = useRef<"environment" | "user">("environment");
  const permissionCheckedRef = useRef<boolean>(false);
  const devicesListRef = useRef<MediaDeviceInfo[]>([]);
  const isSwitchingRef = useRef<boolean>(false);

  const addLog = useCallback((msg: string, extra?: unknown) => {
    const time = new Date().toLocaleTimeString();
    const formatted = `[${time}] ${msg}${extra ? " | " + JSON.stringify(extra) : ""}`;
    console.log(formatted);
    setLogs((prev) => [...prev, formatted].slice(-150));
  }, []);

  const clearLogs = useCallback(() => {
    setLogs([]);
    addLog("Logs limpos.");
  }, [addLog]);

  const setStreamAndRef = (s: MediaStream | null) => {
    streamRef.current = s;
    setStream(s);
    if (!s) return;
    // Track que morre sozinha (outra app agarrou a câmara, hardware caiu):
    // limpa o estado em vez de ficar streamOn=true com stream morto, que
    // fazia cada resume tentar reabrir sem limite. Quem pára de propósito
    // (stopCamera/troca) limpa streamRef ANTES de parar os tracks, por
    // isso este handler não dispara nesses casos.
    s.getTracks().forEach((track) => {
      track.addEventListener(
        "ended",
        () => {
          if (streamRef.current !== s) return;
          streamRef.current = null;
          setStream(null);
          setStreamOn(false);
          setCameraError("unavailable");
          noteCameraFailure(false);
          s.getTracks().forEach((t) => {
            try {
              t.stop();
            } catch {
              /* já parado */
            }
          });
        },
        { once: true },
      );
    });
  };

  const refreshDevices = useCallback(async () => {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoDevices = devices.filter((d) => d.kind === "videoinput");
      devicesListRef.current = videoDevices;
      setDevicesList(videoDevices);
      addLog(
        `refreshDevices: Encontrados ${videoDevices.length} dispositivos de vídeo.`,
        videoDevices.map((d) => ({ label: d.label || "Sem rótulo", id: d.deviceId })),
      );
    } catch (e) {
      addLog("Erro no refreshDevices:", e);
    }
  }, [addLog]);

  // CAUSA RAIZ (2026-12-27): lia window.Capacitor.Plugins.Camera sem
  // importar @capacitor/camera — plugin nunca registado no JS, pedido
  // nativo nunca acontecia e getUserMedia no WebView dava
  // NotAllowedError ("sem permissão") mesmo com permissão dada no
  // site. Import dinâmico regista o plugin (como nutrition-modal).
  // Devolve true se permissão concedida, false se negada, null web.
  const ensurePermissions = useCallback(async (): Promise<boolean | null> => {
    try {
      const cap = typeof window !== "undefined" && (window as any).Capacitor;
      if (cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform()) {
        if (!permissionCheckedRef.current) {
          permissionCheckedRef.current = true;
          await initAppNotifications().catch(() => {});
        }
        const { Camera } = await import("@capacitor/camera");
        let check = await Camera.checkPermissions();
        if (check?.camera !== "granted") {
          addLog("[CameraContext] Solicitando permissão nativa de câmera...");
          check = await Camera.requestPermissions({ permissions: ["camera"] });
        }
        const granted = check?.camera === "granted";
        addLog(`[CameraContext] Permissão nativa de câmera: ${check?.camera}`);
        if (granted) { noteCameraSuccess(); setCameraError(null); }
        return granted;
      }
      // Web: estado sem prompt; concedida limpa backoff/erro presos.
      const status = await navigator.permissions
        ?.query({ name: "camera" as PermissionName })
        .catch(() => null);
      if (status?.state === "granted") { noteCameraSuccess(); setCameraError(null); return true; }
      return status?.state === "denied" ? false : null;
    } catch (e) {
      addLog("[CameraContext] Erro na verificação de permissão de câmera:", e);
      return null;
    }
  }, [addLog, noteCameraSuccess]);

  const stopCamera = useCallback(
    (keepState = false) => {
      if (streamRef.current) {
        addLog(`Parando câmera ativa (keepState: ${keepState})...`);
        const stopping = streamRef.current;
        // Limpa a ref antes de parar: o handler de "ended" reconhece assim
        // uma paragem intencional e não marca erro/backoff.
        streamRef.current = null;
        stopping.getTracks().forEach((track) => {
          try {
            track.stop();
          } catch (e) {
            addLog("Erro ao parar track:", e);
          }
        });
        setStream(null);
      }
      if (!keepState) {
        setStreamOn(false);
      }
    },
    [addLog],
  );

  // Registo global: quem precisa da câmara (ex.: QR de sincronização)
  // pára ESTA stream antes — duas streams ao mesmo tempo faziam o
  // getUserMedia do QR pendurar para sempre em alguns telemóveis.
  useEffect(() => {
    const w = window as unknown as { __sarStopCamera?: () => void };
    w.__sarStopCamera = () => stopCamera(true);
    return () => { if (w.__sarStopCamera) delete w.__sarStopCamera; };
  }, [stopCamera]);

  const startCameraWithId = useCallback(
    async (deviceId: string) => {
      addLog(`startCameraWithId: Solicitado ID específico: ${deviceId}`);
      // Não abrir por cima de um arranque em curso (dois getUserMedia em
      // simultâneo = NotReadableError e retries encadeados).
      if (startPromiseRef.current) await startPromiseRef.current.catch(() => {});
      stopCamera(true);

      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error("Suporte para getUserMedia indisponível no navegador.");
        }

        const constraints = {
          video: {
            deviceId: { exact: deviceId },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        };

        let mediaStream: MediaStream;
        try {
          mediaStream = await navigator.mediaDevices.getUserMedia(constraints);
        } catch (firstError) {
          // Permissão negada não se resolve a tentar outra vez: pára já.
          const name = (firstError as Error)?.name;
          if (name === "NotAllowedError" || name === "SecurityError") throw firstError;
          // ID guardado pode já não existir/estar ocupado: cai para a
          // câmara traseira simples em vez de mostrar erro de permissão.
          mediaStream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: "environment" } },
          });
        }
        setStreamAndRef(mediaStream);
        setStreamOn(true);
        setCameraError(null);
        noteCameraSuccess();
        await refreshDevices();
      } catch (error) {
        addLog(`startCameraWithId: Falha ao abrir ID ${deviceId}`, error);
        const denied =
          (error as Error)?.name === "NotAllowedError" ||
          (error as Error)?.name === "SecurityError";
        setCameraError(denied ? "denied" : "unavailable");
        setStreamOn(false);
        noteCameraFailure(denied);
      }
    },
    [stopCamera, addLog, refreshDevices, noteCameraFailure, noteCameraSuccess],
  );

  const startCamera = useCallback(
    async (
      preferredFacing?: "environment" | "user",
      opts?: { silent?: boolean; force?: boolean },
    ) => {
      if (startPromiseRef.current) {
        // Espera a anterior e DEPOIS aplica o pedido novo (antes o
        // toggle era ignorado e ficava na câmara anterior).
        addLog("Inicialização de câmera já em andamento, aguardando...");
        await startPromiseRef.current.catch(() => {});
        if (streamRef.current?.active && !opts?.force) { setStreamOn(true); return; }
        // O arranque em curso falhou: quem só estava à espera dele
        // (mount/resume automático) não arranca outro a seguir — era
        // assim que N chamadas em fila viravam retries infinitos.
        // Só force (toque do utilizador/troca) tenta outra vez.
        if (!opts?.force) return;
      }

      // Permissão entretanto concedida (Definições/prompt) limpa o
      // backoff: sem isto ficava "sem permissão" com permissão dada.
      if (!opts?.force && !streamRef.current?.active && Date.now() < failureRef.current.autoBlockedUntil) {
        const granted = await ensurePermissions().catch(() => null);
        if (granted) failureRef.current = { count: 0, autoBlockedUntil: 0 };
      }
      // Backoff das chamadas automáticas após falha (ver failureRef).
      if (!opts?.force && !streamRef.current?.active && Date.now() < failureRef.current.autoBlockedUntil) {
        addLog("startCamera automático em backoff após falha; a aguardar.");
        return;
      }

      const runStart = async () => {
        // Validação estrita para evitar SyntheticEvents ou tipos inválidos
        const activeMode: "environment" | "user" =
          preferredFacing === "environment" || preferredFacing === "user"
            ? preferredFacing
            : facingModeRef.current;

        // Câmara já activa fica como está: voltar ao scanner não é um
        // novo arranque (log/refreshDevices a cada mount poluíam a
        // consola e pareciam retries). Só force recria.
        if (!opts?.force && streamRef.current?.active) {
          setStreamOn(true);
          return;
        }
        facingModeRef.current = activeMode;
        setFacingMode(activeMode);
        addLog(`startCamera acionado. Modo pretendido: ${activeMode}`);

        // 2. Permissão nativa verificada/pedida em cada arranque.
        await ensurePermissions();

        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error("Suporte a getUserMedia indisponível no dispositivo.");
        }

        // 3. Libera o hardware da câmera anterior imediatamente!
        // No Android e WebViews, a câmera anterior precisa ter os tracks liberados
        // para que o hardware/HAL libere o sensor instantaneamente sem esperar timeout.
        if (streamRef.current) {
          addLog("Liberando sensor da câmera anterior para virar de imediato...");
          streamRef.current.getTracks().forEach((t) => {
            try {
              t.stop();
            } catch (e) {
              /* ignore */
            }
          });
          streamRef.current = null;
        }

        // 4. Alternar frontal/traseira (Zerox: traseira não abria):
        // facingMode "ideal" + fallback {video:true} devolvia a MESMA
        // câmara (frontal) e o estado virava na mesma. Agora: exact
        // primeiro, depois deviceId exacto dos sensores com label do
        // lado pedido, e verificação do facingMode REAL da track —
        // se vier o lado errado e houver alternativas, pára e tenta
        // a seguinte. Estado final = lado real obtido.
        await refreshDevices().catch(() => {});
        const labelSide = (label: string): "environment" | "user" | null => {
          const l = label.toLowerCase();
          if (/back|rear|environment|traseira|facing back/.test(l)) return "environment";
          if (/front|user|frontal|selfie|facing front/.test(l)) return "user";
          return null;
        };
        const sideDevices = devicesListRef.current.filter(
          (d) => d.deviceId && labelSide(d.label) === activeMode,
        );
        const constraintsToTry: MediaStreamConstraints[] = [
          { video: { facingMode: { exact: activeMode }, width: { ideal: 1280 }, height: { ideal: 720 } } },
          ...sideDevices.map((d) => ({
            video: { deviceId: { exact: d.deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } },
          })),
          { video: { facingMode: { ideal: activeMode }, width: { ideal: 1280 }, height: { ideal: 720 } } },
          { video: { facingMode: { ideal: activeMode } } },
          { video: true },
        ];

        let newStream: MediaStream | null = null;
        let lastError: unknown = null;
        let actualMode: "environment" | "user" | null = null;

        // Teto de tentativas por arranque: com muitos sensores a lista
        // crescia sem limite e cada arranque martelava o hardware.
        const MAX_ATTEMPTS = 6;
        let notReadableWaits = 0;
        for (let i = 0; i < Math.min(constraintsToTry.length, MAX_ATTEMPTS); i++) {
          const constraints = constraintsToTry[i];
          try {
            const candidate = await navigator.mediaDevices.getUserMedia(constraints);
            const track = candidate.getVideoTracks()[0];
            const settings = track?.getSettings?.() ?? {};
            const fromSettings =
              settings.facingMode === "environment" || settings.facingMode === "user"
                ? settings.facingMode
                : null;
            const fromLabel = labelSide(track?.label ?? "");
            actualMode = fromSettings ?? fromLabel;
            const wrongSide = actualMode !== null && actualMode !== activeMode;
            if (wrongSide && i < Math.min(constraintsToTry.length, MAX_ATTEMPTS) - 1) {
              addLog(`Câmara veio do lado errado (${actualMode}), a tentar alternativa...`);
              candidate.getTracks().forEach((t) => t.stop());
              await new Promise((r) => setTimeout(r, 250));
              continue;
            }
            newStream = candidate;
            addLog(`Câmera conectada: pedido=${activeMode} real=${actualMode ?? "?"}`);
            break;
          } catch (err) {
            lastError = err;
            const name = (err as Error)?.name;
            // Negada/sem permissão: nenhuma constraint resolve — pára já
            // em vez de repetir o pedido por cada alternativa.
            if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") break;
            if (name === "NotReadableError" || name === "AbortError") {
              // Hardware ocupado/a libertar: espera com backoff e no
              // máximo 2 esperas por arranque; depois desiste (o travão
              // automático trata do próximo retry, espaçado).
              notReadableWaits += 1;
              if (notReadableWaits > 2) break;
              await new Promise((r) => setTimeout(r, 400 * 2 ** (notReadableWaits - 1)));
            }
          }
        }

        if (!newStream) {
          throw lastError || new Error("Falha ao inicializar o vídeo da câmera.");
        }
        if (actualMode && actualMode !== activeMode) {
          // Só havia o lado errado: mantém imagem mas avisa e repõe estado real.
          facingModeRef.current = actualMode;
          setFacingMode(actualMode);
          if (!opts?.silent)
            toast.error(
              activeMode === "environment"
                ? "Não consegui abrir a câmara traseira neste dispositivo."
                : "Não consegui abrir a câmara frontal neste dispositivo.",
            );
        }

        setStreamAndRef(newStream);
        setStreamOn(true);
        setCameraError(null);
        noteCameraSuccess();

        // Atualiza a lista de dispositivos em segundo plano
        refreshDevices().catch(() => {});
      };

      startPromiseRef.current = runStart();
      try {
        await startPromiseRef.current;
      } catch (err) {
        addLog("Erro ao inicializar câmera:", err);
        const errorObj = err as Record<string, unknown> | null;
        const denied =
          errorObj?.name === "NotAllowedError" ||
          errorObj?.name === "PermissionDeniedError" ||
          errorObj?.name === "SecurityError";
        setCameraError(denied ? "denied" : "unavailable");
        noteCameraFailure(denied);
        if (!opts?.silent) {
          toast.error(
            denied
              ? "Permissão de câmera negada. Ative o acesso nas Definições."
              : "Não foi possível acessar a câmera do dispositivo.",
          );
        }
        // Cleanup: nenhum track parcial fica vivo após falha.
        if (streamRef.current) {
          const partial = streamRef.current;
          streamRef.current = null;
          partial.getTracks().forEach((t) => {
            try {
              t.stop();
            } catch {
              /* já parado */
            }
          });
        }
        setStream(null);
        setStreamOn(false);
      } finally {
        startPromiseRef.current = null;
      }
    },
    [addLog, refreshDevices, ensurePermissions, noteCameraFailure, noteCameraSuccess],
  );

  const toggleCamera = useCallback(async () => {
    if (isSwitchingRef.current) {
      addLog("[CameraContext] Troca de câmera já em andamento, ignorando toque repetido.");
      return;
    }
    isSwitchingRef.current = true;
    setIsSwitching(true);

    try {
      const current = facingModeRef.current;
      const next: "environment" | "user" = current === "environment" ? "user" : "environment";
      addLog(`[CameraContext] Virando câmera de ${current} para ${next}...`);
      facingModeRef.current = next;
      setFacingMode(next);
      await startCamera(next, { force: true });
    } catch (err) {
      addLog("[CameraContext] Erro ao alternar câmera:", err);
    } finally {
      isSwitchingRef.current = false;
      setIsSwitching(false);
    }
  }, [startCamera, addLog]);

  // Provider a desmontar: nenhum track fica vivo a segurar o sensor.
  useEffect(
    () => () => {
      const s = streamRef.current;
      streamRef.current = null;
      s?.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          /* já parado */
        }
      });
    },
    [],
  );

  useEffect(() => {
    refreshDevices();
    if (navigator.mediaDevices?.addEventListener) {
      navigator.mediaDevices.addEventListener("devicechange", refreshDevices);
      return () => {
        navigator.mediaDevices.removeEventListener("devicechange", refreshDevices);
      };
    }
  }, [refreshDevices]);

  useEffect(() => {
    const handleResume = async () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible" && streamOn) {
        if (!streamRef.current || !streamRef.current.active) {
          addLog("[CameraContext] Retornando ao app: reativando câmera...");
          await startCamera(facingModeRef.current);
        }
      }
    };

    document.addEventListener("visibilitychange", handleResume);
    return () => {
      document.removeEventListener("visibilitychange", handleResume);
    };
  }, [streamOn, startCamera, addLog]);

  return (
    <CameraContext.Provider
      value={{
        stream,
        startCamera,
        startCameraWithId,
        stopCamera,
        streamOn,
        facingMode,
        toggleCamera,
        logs,
        devicesList,
        clearLogs,
        refreshDevices,
        isSwitching,
        cameraError,
      }}
    >
      {children}
    </CameraContext.Provider>
  );
};

export const useCamera = () => {
  const context = useContext(CameraContext);
  if (!context) throw new Error("useCamera must be used within CameraProvider");
  return context;
};
