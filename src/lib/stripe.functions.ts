import { type PackId } from "./packs";
import { getApiUrl } from "./utils";

async function post(path: string, token: string, body: Record<string, unknown> = {}) {
  const res = await fetch(getApiUrl(path), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Erro Stripe.");
  return data;
}

export const syncStripePlans = (data: { token: string }) => post("/api/stripe/sync", data.token);

export const createStripePaymentIntent = (data: {
  token: string;
  plan: PackId;
  savePaymentMethod: boolean;
  method?: string;
  country?: string;
}) => post("/api/stripe/payment-intent", data.token, data);

export const verifyStripePaymentIntent = (data: { token: string; paymentIntentId: string }) =>
  post("/api/stripe/verify-payment", data.token, data);

export type StripeSavedMethod = {
  id: string;
  type: string;
  brand: string | null;
  last4: string | null;
  expMonth: number | null;
  expYear: number | null;
  isDefault: boolean;
};

export const listStripePaymentMethods = (token: string) =>
  post("/api/stripe/payment-methods", token) as Promise<{
    publishableKey: string | null;
    methods: StripeSavedMethod[];
  }>;

export const createStripeSetupIntent = (token: string, method?: string) =>
  post("/api/stripe/setup-intent", token, { method });

export const setDefaultStripePaymentMethod = (token: string, paymentMethodId: string) =>
  post("/api/stripe/payment-methods/default", token, { paymentMethodId });

export const deleteStripePaymentMethod = (token: string, paymentMethodId: string) =>
  post("/api/stripe/payment-methods/delete", token, { paymentMethodId });

export const listStripeCountryMethods = (token: string, country: string) =>
  post("/api/stripe/country-methods", token, { country }) as Promise<{
    country: string; methods: string[]; source: string;
  }>;
