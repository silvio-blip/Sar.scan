import { getApiUrl } from "./utils";
import { apiAuthHeaders } from "./api-auth";

type Body = Record<string, unknown> | undefined;

export const invokeEdge = async (data: { name: string; body?: Body }) => {
  const url = "/api/edge";
  const absoluteUrl = getApiUrl(url);
  console.log(`[EdgeProxy] Calling: ${absoluteUrl}`);
  try {
    const res = await fetch(absoluteUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await apiAuthHeaders()) },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const text = await res.text();
      console.error(`[EdgeProxy] Error response: ${res.status} ${text}`);
      throw new Error(`Erro na chamada de API: ${res.status}`);
    }
    const jsonResponse = await res.json();
    if (jsonResponse.error && jsonResponse.ok !== false) {
      throw new Error(jsonResponse.error);
    }
    return jsonResponse;
  } catch (e) {
    console.error(`[EdgeProxy] Fetch failed to URL ${url}:`, e);
    throw e;
  }
};
