/**
 * Detector de Alimentos Universal em Tempo Real (On-Device Vision — Leve)
 *
 * - 100% local e gratuito (zero downloads pesados no arranque).
 * - Análise óptica rápida (48×48) com contraste centro-vs-borda, densidade de
 *   bordas/textura e suporte a alimentos claros/neutros (arroz, ovo, pão, massa,
 *   tofu, cebola) e escuros (café, chocolate, carne), reduzindo falsos positivos
 *   em superfícies uniformes (mesa lisa, parede, chão, ecrã preto).
 */

export interface FoodDetectionStatus {
  hasFood: boolean;
}

const SIZE = 48;
let isDetecting = false;
let sampleCanvas: HTMLCanvasElement | null = null;
let sampleCtx: CanvasRenderingContext2D | null = null;

/**
 * Avalia se a região central contém um objeto com estrutura orgânica/alimentar
 * distinta da moldura periférica.
 */
function analyzeVisualFoodSaliency(video: HTMLVideoElement): boolean {
  try {
    if (!sampleCanvas) {
      sampleCanvas = document.createElement("canvas");
      sampleCanvas.width = SIZE;
      sampleCanvas.height = SIZE;
      sampleCtx = sampleCanvas.getContext("2d", { willReadFrequently: true });
    }
    if (!sampleCtx) return false;

    sampleCtx.drawImage(video, 0, 0, SIZE, SIZE);
    const data = sampleCtx.getImageData(0, 0, SIZE, SIZE).data;

    let centerCount = 0;
    let borderCount = 0;
    let centerLumSum = 0;
    let centerLumSqSum = 0;
    let centerRSum = 0;
    let centerGSum = 0;
    let centerBSum = 0;
    let borderRSum = 0;
    let borderGSum = 0;
    let borderBSum = 0;
    let borderLumSum = 0;
    let edgeHits = 0;
    let organicHits = 0;
    let warmNeutralHits = 0;
    let saturatedHits = 0;

    // Amostra o centro (10..38) e a periferia (bordas 0..5 e 43..47)
    for (let y = 2; y < SIZE - 2; y += 2) {
      for (let x = 2; x < SIZE - 2; x += 2) {
        const idx = (y * SIZE + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;

        const isCenter = x >= 10 && x <= 37 && y >= 10 && y <= 37;
        const isBorder = x <= 6 || x >= 41 || y <= 6 || y >= 41;

        if (isBorder) {
          borderCount++;
          borderRSum += r;
          borderGSum += g;
          borderBSum += b;
          borderLumSum += lum;
          continue;
        }
        if (!isCenter) continue;

        centerCount++;
        centerLumSum += lum;
        centerLumSqSum += lum * lum;
        centerRSum += r;
        centerGSum += g;
        centerBSum += b;

        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const sat = max > 0 ? (max - min) / max : 0;

        // Gradiente local (horizontal + vertical) para textura/contorno real
        const rIdx = (y * SIZE + Math.min(SIZE - 1, x + 2)) * 4;
        const bIdx = (Math.min(SIZE - 1, y + 2) * SIZE + x) * 4;
        const rLum = 0.299 * data[rIdx] + 0.587 * data[rIdx + 1] + 0.114 * data[rIdx + 2];
        const bLum = 0.299 * data[bIdx] + 0.587 * data[bIdx + 1] + 0.114 * data[bIdx + 2];
        const grad = Math.abs(lum - rLum) + Math.abs(lum - bLum);
        if (grad > 22) edgeHits++;

        // Tons saturados (frutas, vegetais, molhos, carnes, ervas)
        if (sat > 0.22 && lum > 25 && lum < 238) {
          saturatedHits++;
          organicHits++;
        } else if (
          // Tons orgânicos moderados (frango, pão, batata, feijão, massa, peixe)
          (r >= g && g >= b && sat > 0.12 && lum > 35 && lum < 235) ||
          (g > b + 6 && sat > 0.1 && lum > 28 && lum < 225)
        ) {
          organicHits++;
        } else if (
          // Alimentos claros/neutros (arroz, ovo, tofu, couve-flor, leite, iogurte)
          lum > 145 &&
          lum < 248 &&
          sat <= 0.16 &&
          r >= b - 8 &&
          grad > 12
        ) {
          warmNeutralHits++;
        }
      }
    }

    if (centerCount === 0 || borderCount === 0) return false;

    const avgCenterLum = centerLumSum / centerCount;
    const lumVariance = Math.max(0, centerLumSqSum / centerCount - avgCenterLum * avgCenterLum);
    const lumStd = Math.sqrt(lumVariance);

    // Rejeita imagens muito escuras, estouradas ou superfícies completamente lisas
    if (avgCenterLum < 18 || avgCenterLum > 248 || lumStd < 12) return false;

    const avgBorderLum = borderLumSum / borderCount;
    const colorDist = Math.hypot(
      centerRSum / centerCount - borderRSum / borderCount,
      centerGSum / centerCount - borderGSum / borderCount,
      centerBSum / centerCount - borderBSum / borderCount,
    );
    const lumContrast = Math.abs(avgCenterLum - avgBorderLum);

    const edgeRatio = edgeHits / centerCount;
    const organicRatio = organicHits / centerCount;
    const neutralFoodRatio = warmNeutralHits / centerCount;
    const saturatedRatio = saturatedHits / centerCount;

    // Exige textura real (bordas) + presença de objeto distinto do fundo
    const hasTexture = edgeRatio > 0.16 && lumStd > 16;
    const hasObjectContrast = colorDist > 18 || lumContrast > 14 || edgeRatio > 0.34;
    if (!hasTexture || !hasObjectContrast) return false;

    // Caso 1: refeição colorida/variada ou prato rico em textura
    if (organicRatio > 0.34 && (saturatedRatio > 0.12 || edgeRatio > 0.28)) return true;

    // Caso 2: alimento claro/neutro com textura nítida (arroz, pão, ovo, cebola, iogurte)
    if (neutralFoodRatio > 0.18 && edgeRatio > 0.2 && colorDist > 20) return true;

    // Caso 3: comida escura ou prato altamente texturado sobre fundo contrastante
    if (avgCenterLum < 95 && edgeRatio > 0.28 && colorDist > 24) return true;

    return false;
  } catch {
    return false;
  }
}

/**
 * Analisa o frame da câmera de forma instantânea (<1ms) sem travar a GPU/UI.
 */
export async function detectFoodStatus(video: HTMLVideoElement): Promise<FoodDetectionStatus> {
  if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return { hasFood: false };
  }

  if (isDetecting) {
    return { hasFood: false };
  }

  try {
    isDetecting = true;
    const hasFood = analyzeVisualFoodSaliency(video);
    return { hasFood };
  } catch {
    return { hasFood: false };
  } finally {
    isDetecting = false;
  }
}
