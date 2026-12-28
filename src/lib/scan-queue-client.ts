import { getApiUrl } from "./utils";
import type { QueueState } from "@/components/queue-status-card";
import { sendNativePushNotification } from "./notifications";
import { safeFetchJson } from "./safe-fetch";
import { apiAuthHeaders } from "./api-auth";

export interface EnqueueOptions {
  type: "food_scan" | "calibrate_hand";
  payload: any;
  userId?: string | null;
  onJobEnqueued?: (jobId: string, state: QueueState) => void;
  onQueueUpdate?: (state: QueueState) => void;
  pollIntervalMs?: number;
  signal?: AbortSignal;
}

export interface PollJobOptions {
  jobId: string;
  type: "food_scan" | "calibrate_hand";
  onQueueUpdate?: (state: QueueState) => void;
  pollIntervalMs?: number;
  maxAttempts?: number;
  notifyOnDone?: boolean;
  signal?: AbortSignal;
}

/**
 * Faz polling de um job já enfileirado no servidor até concluir/falhar.
 * Suporta cancelamento seguro via AbortSignal (ex.: ao sair do ecrã sem apagar o job no servidor).
 */
export async function pollScanQueueJob<T = any>(options: PollJobOptions): Promise<T> {
  const {
    jobId,
    type,
    onQueueUpdate,
    pollIntervalMs = 900,
    maxAttempts = 160, // ~144s timeout
    notifyOnDone = true,
    signal,
  } = options;

  return new Promise<T>((resolve, reject) => {
    let attempts = 0;
    let settled = false;
    let intervalId: number | null = null;

    const cleanup = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
      signal?.removeEventListener("abort", onAbort);
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const abortErr = new Error("POLL_ABORTED");
      abortErr.name = "AbortError";
      reject(abortErr);
    };

    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort);

    const checkOnce = async () => {
      if (settled || signal?.aborted) return;
      attempts++;
      if (attempts > maxAttempts) {
        settled = true;
        cleanup();
        reject(new Error("Tempo limite de espera na fila excedido. Tente novamente."));
        return;
      }

      try {
        const statusResult = await safeFetchJson<any>(getApiUrl(`/api/queue/status/${jobId}`), {
          headers: { ...(await apiAuthHeaders()) },
        });

        if (settled || signal?.aborted) return;

        if (!statusResult.ok) {
          if (statusResult.status === 404) {
            settled = true;
            cleanup();
            const notFoundErr = new Error("Requisição na fila não encontrada.") as Error & {
              status?: number;
            };
            notFoundErr.status = 404;
            reject(notFoundErr);
            return;
          }
          return; // ignora erros momentâneos de rede
        }

        const statusData = statusResult.data;
        if (!statusData) return;

        onQueueUpdate?.({
          jobId,
          position: statusData.position,
          totalInQueue: statusData.totalInQueue,
          status: statusData.status,
          estimatedWaitSeconds: statusData.estimatedWaitSeconds,
        });

        if (statusData.status === "completed") {
          settled = true;
          cleanup();

          if (notifyOnDone) {
            if (type === "food_scan") {
              sendNativePushNotification(
                "🔍 Análise Concluída!",
                "O escaneamento da sua refeição foi processado com sucesso.",
              );
            } else if (type === "calibrate_hand") {
              if (statusData.result?.sucesso === false) {
                sendNativePushNotification(
                  "⚠️ Atenção na Verificação da Mão",
                  statusData.result.titulo_erro ||
                    "A IA não conseguiu verificar a mão. Toque para ver o motivo e tentar novamente.",
                );
              } else {
                sendNativePushNotification(
                  "🖐️ Calibração Concluída!",
                  "A escala métrica da sua mão foi calculada com sucesso.",
                );
              }
            }
          }

          resolve(statusData.result);
        } else if (statusData.status === "failed") {
          settled = true;
          cleanup();
          reject(new Error(statusData.error || "Ocorreu um erro no processamento da imagem."));
        }
      } catch (pollErr) {
        console.warn("[Scan Queue Poll Warn]", pollErr);
      }
    };

    // Verifica imediatamente (útil quando o utilizador volta à página e o job já acabou!)
    void checkOnce();
    intervalId = window.setInterval(() => {
      void checkOnce();
    }, pollIntervalMs);
  });
}

/**
 * Enfileira uma requisição de IA (scan de alimento ou calibração de mão)
 * e faz polling automático até a conclusão, disparando push nativo no APK ao finalizar.
 */
export async function submitToScanQueue<T = any>(options: EnqueueOptions): Promise<T> {
  const { type, payload, onJobEnqueued, onQueueUpdate, pollIntervalMs = 900, signal } = options;

  // 1. Enfileirar requisição com safeFetchJson
  const enqueueResult = await safeFetchJson<{
    jobId: string;
    position: number;
    totalInQueue: number;
  }>(getApiUrl("/api/queue/enqueue"), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await apiAuthHeaders()) },
    body: JSON.stringify({ type, payload }),
  });

  if (!enqueueResult.ok || !enqueueResult.data?.jobId) {
    throw new Error(enqueueResult.error || "Falha ao entrar na fila de processamento.");
  }

  const enqueueData = enqueueResult.data;
  const jobId = enqueueData.jobId;
  const initialState: QueueState = {
    jobId,
    position: enqueueData.position,
    totalInQueue: enqueueData.totalInQueue,
    status: "queued",
    estimatedWaitSeconds: enqueueData.position > 1 ? (enqueueData.position - 1) * 3 : 2,
  };

  onJobEnqueued?.(jobId, initialState);
  onQueueUpdate?.(initialState);

  // 2. Polling de status da fila até conclusão
  return pollScanQueueJob<T>({
    jobId,
    type,
    onQueueUpdate,
    pollIntervalMs,
    signal,
    notifyOnDone: true,
  });
}
