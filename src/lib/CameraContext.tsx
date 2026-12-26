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

  const ensurePermissions = useCallback(async () => {
    if (permissionCheckedRef.current) return;
    try {
      await initAppNotifications();
      const cap = typeof window !== "undefined" && (window as any).Capacitor;
      if (cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform()) {
        const { Camera } = cap.Plugins || {};
        if (Camera && typeof Camera.checkPermissions === "function") {
          const check = await Camera.checkPermissions();
          if (check?.camera !== "granted" && typeof Camera.requestPermissions === "function") {
            addLog("[CameraContext] Solicitando permissão nativa inicial de câmera...");
            await Camera.requestPermissions({ permissions: ["camera"] });
          } else {
            addLog("[CameraContext] Permissão nativa de câmera já concedida.");
          }
        }
      }
      permissionCheckedRef.current = true;
    } catch (e) {
      addLog("[CameraContext] Erro na verificação inicial de permissão nativa:", e);
      permissionCheckedRef.current = true;
    }
  }, [addLog]);

  const stopCamera = useCallback(
    (keepState = false) => {
      if (streamRef.current) {
        addLog(`Parando câmera ativa (keepState: ${keepState})...`);
        streamRef.current.getTracks().forEach((track) => {
          try {
            track.stop();
          } catch (e) {
            addLog("Erro ao parar track:", e);
          }
        });
        setStreamAndRef(null);
        if (!keepState) {
          setStreamOn(false);
        }
      }
    },
    [addLog],
  );

  const startCameraWithId = useCallback(
    async (deviceId: string) => {
      addLog(`startCameraWithId: Solicitado ID específico: ${deviceId}`);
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
        } catch {
          // ID guardado pode já não existir/estar ocupado: cai para a
          // câmara traseira simples em vez de mostrar erro de permissão.
          mediaStream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: "environment" } },
          });
        }
        setStreamAndRef(mediaStream);
        setStreamOn(true);
        await refreshDevices();
      } catch (error) {
        addLog(`startCameraWithId: Falha ao abrir ID ${deviceId}`, error);
        setCameraError(
          (error as Error)?.name === "NotAllowedError" ? "denied" : "unavailable",
        );
      }
    },
    [stopCamera, addLog, refreshDevices],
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
      }

      const runStart = async () => {
        // Validação estrita para evitar SyntheticEvents ou tipos inválidos
        const activeMode: "environment" | "user" =
          preferredFacing === "environment" || preferredFacing === "user"
            ? preferredFacing
            : facingModeRef.current;

        facingModeRef.current = activeMode;
        setFacingMode(activeMode);
        addLog(`startCamera acionado. Modo pretendido: ${activeMode}`);

        // 1. Câmara já activa fica como está — nunca deitar abaixo um
        // stream bom por inferência de label. Só recria com force (troca).
        if (!opts?.force && streamRef.current?.active) {
          setStreamOn(true);
          return;
        }

        // 2. Permissão nativa: force (toque em reativar / dados limpos)
        // volta a pedir — sem isto ficava preso em "sem permissão".
        if (opts?.force) permissionCheckedRef.current = false;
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

        for (let i = 0; i < constraintsToTry.length; i++) {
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
            if (wrongSide && i < constraintsToTry.length - 1) {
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
            if ((err as Error)?.name === "NotReadableError") {
              await new Promise((r) => setTimeout(r, 400));
            }
            if ((err as Error)?.name === "NotAllowedError") break;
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
          errorObj?.name === "NotAllowedError" || errorObj?.name === "PermissionDeniedError";
        setCameraError(denied ? "denied" : "unavailable");
        if (!opts?.silent) {
          toast.error(
            denied
              ? "Permissão de câmera negada. Ative o acesso nas Definições."
              : "Não foi possível acessar a câmera do dispositivo.",
          );
        }
        setStreamAndRef(null);
        setStreamOn(false);
      } finally {
        startPromiseRef.current = null;
      }
    },
    [addLog, refreshDevices, ensurePermissions],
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
