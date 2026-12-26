import fs from "fs";
import type { SupabaseClient } from "@supabase/supabase-js";

let inMemoryBlocked = false;
let lastCheckTime = 0;
let cachedDbBlocked = false;

export function setMetaBlockedState(blocked: boolean): void {
  inMemoryBlocked = blocked;
}

export function getMetaBlockedState(): boolean {
  if (
    process.env.META_MAINTENANCE_MODE === "true" ||
    process.env.WA_DISCONNECTED === "true" ||
    process.env.META_BLOCKED === "true"
  ) {
    return true;
  }
  return inMemoryBlocked;
}

export async function isMetaBlockedStateActive(sb?: SupabaseClient | null): Promise<boolean> {
  // 1. Explicit env flag
  if (
    process.env.META_MAINTENANCE_MODE === "true" ||
    process.env.WA_DISCONNECTED === "true" ||
    process.env.META_BLOCKED === "true"
  ) {
    return true;
  }

  // Check for maintenance touch file in workspace or VPS root
  try {
    if (
      fs.existsSync("/var/www/axecloud/.meta_maintenance") ||
      fs.existsSync("./.meta_maintenance")
    ) {
      return true;
    }
  } catch {
    // ignore filesystem errors
  }

  // 2. In-memory flag from runtime message sending errors
  if (inMemoryBlocked) {
    return true;
  }

  // 3. Query Supabase for recent Meta payment errors if client provided (cached for 60s)
  if (sb) {
    const now = Date.now();
    if (now - lastCheckTime < 60_000) {
      return cachedDbBlocked;
    }
    lastCheckTime = now;

    try {
      // Check last 24h for Meta payment or restriction errors
      const since = new Date(now - 24 * 60 * 60 * 1000).toISOString();
      const { data } = await sb
        .from("whatsapp_logs")
        .select("id, status, error, error_message, error_code")
        .eq("status", "failed")
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(10);

      const hasMetaBlock = (data || []).some((row: any) => {
        const code = String(row.error_code || "");
        const msg = String(row.error || row.error_message || "").toLowerCase();
        return (
          code === "131031" ||
          code === "131042" ||
          code === "131000" ||
          msg.includes("payment") ||
          msg.includes("restricted") ||
          msg.includes("account has payment issue") ||
          msg.includes("manutenção") ||
          msg.includes("manutencao")
        );
      });

      cachedDbBlocked = hasMetaBlock;
      return cachedDbBlocked;
    } catch {
      return cachedDbBlocked;
    }
  }

  return false;
}
