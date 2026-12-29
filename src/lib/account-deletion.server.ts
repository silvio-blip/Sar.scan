import { hasServiceRoleKey, supabaseAdmin } from "../integrations/supabase/client.server.js";

const BUCKETS = ["avatars", "scan-photos", "audio-messages"] as const;

async function listPrefix(admin: any, bucket: string, prefix: string, depth = 0): Promise<string[]> {
  if (depth > 4) return [];
  const out: string[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await admin.storage.from(bucket).list(prefix, { limit: 1000, offset });
    if (error) throw new Error(`storage_list_${bucket}: ${error.message}`);
    for (const item of data ?? []) {
      const path = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.id) out.push(path);
      else out.push(...await listPrefix(admin, bucket, path, depth + 1));
    }
    if (!data || data.length < 1000) break;
  }
  return out;
}

function referencedPaths(userId: string, values: unknown[]): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  for (const value of values) {
    if (typeof value !== "string") continue;
    for (const bucket of BUCKETS) {
      const marker = `/${bucket}/`;
      const at = value.indexOf(marker);
      if (at < 0) continue;
      const path = decodeURIComponent(value.slice(at + marker.length).split(/[?#]/)[0]);
      if (path.split("/").includes(userId)) {
        if (!found.has(bucket)) found.set(bucket, new Set());
        found.get(bucket)!.add(path);
      }
    }
  }
  return found;
}

async function deleteStorage(admin: any, userId: string): Promise<number> {
  const urls: unknown[] = [];
  const queries = [
    admin.from("profiles").select("avatar_url").eq("id", userId),
    admin.from("community_profiles").select("avatar_url").eq("user_id", userId),
    admin.from("food_entries").select("foto_url").eq("user_id", userId),
    admin.from("meal_shares").select("photo_url").eq("user_id", userId),
    admin.from("direct_messages").select("audio_url").or(`sender_id.eq.${userId},receiver_id.eq.${userId}`),
  ];
  for (const query of queries) {
    const { data, error } = await query;
    if (error) throw new Error(`storage_refs: ${error.message}`);
    for (const row of data ?? []) urls.push(...Object.values(row));
  }
  const refs = referencedPaths(userId, urls);
  let removed = 0;
  for (const bucket of BUCKETS) {
    const paths = [...new Set([...await listPrefix(admin, bucket, userId), ...(refs.get(bucket) ?? [])])];
    for (let i = 0; i < paths.length; i += 100) {
      const batch = paths.slice(i, i + 100);
      const { data, error } = await admin.storage.from(bucket).remove(batch);
      if (error) throw new Error(`storage_remove_${bucket}: ${error.message}`);
      removed += data?.length ?? batch.length;
    }
  }
  return removed;
}

export async function processAccountDeletions() {
  if (!hasServiceRoleKey()) throw new Error("SUPABASE_SERVICE_ROLE_KEY ausente");
  const admin = supabaseAdmin as any;
  const { data: due, error } = await admin.rpc("list_account_deletions_due", { p_limit: 20 });
  if (error) throw new Error(error.message);
  const result = { due: due?.length ?? 0, completed: 0, blocked: 0, failed: 0, overdue: 0 };
  for (const item of due ?? []) {
    const requestedAt = item.requested_at;
    try {
      let counts: any = {};
      if (item.status !== "data_deleted") {
        const storageRemoved = await deleteStorage(admin, item.user_id);
        const { data, error: processError } = await admin.rpc("process_account_deletion_data", {
          p_user: item.user_id, p_requested: requestedAt,
        });
        if (processError) throw new Error(processError.message);
        counts = { ...(data ?? {}), storage_objects: storageRemoved };
        if (data?.blocked_protected) { result.blocked++; continue; }
      }
      const { error: authError } = await admin.auth.admin.deleteUser(item.user_id);
      if (authError && !/not found|user not found/i.test(authError.message)) throw new Error(`auth_delete: ${authError.message}`);
      const { error: finalError } = await admin.rpc("record_account_deletion_state", {
        p_user: item.user_id, p_requested: requestedAt, p_status: "completed", p_error: null, p_counts: counts,
      });
      if (finalError) throw new Error(finalError.message);
      result.completed++;
    } catch (err: any) {
      result.failed++;
      if (Date.now() - new Date(requestedAt).getTime() > 25 * 86400000) result.overdue++;
      console.error("[AccountDeletion] falha", item.user_id, err?.message);
      await admin.rpc("record_account_deletion_state", {
        p_user: item.user_id, p_requested: requestedAt, p_status: "failed",
        p_error: String(err?.message ?? err).slice(0, 500), p_counts: null,
      }).catch(() => undefined);
    }
  }
  await admin.rpc("cleanup_account_deletion_retention").catch(() => undefined);
  return result;
}
