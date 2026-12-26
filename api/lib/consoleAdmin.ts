/** Console access requires a server-maintained identity allowlist and live profile. */
export function getConsoleAdminEmailAllowlist(): string[] {
  return (process.env.ADMIN_CONSOLE_EMAILS || process.env.ADMIN_EMAILS || '')
    .split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
}
export function getConsoleAdminUserAllowlist(): string[] {
  return (process.env.ADMIN_CONSOLE_USER_IDS || '')
    .split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
}
// Retained for callers; privilege decisions no longer use a positive cache.
export function clearConsoleAdminCache(): void {}
export async function isConsoleGlobalAdmin(
  supabaseAdmin: { from: (table: string) => any },
  user: { id: string; email?: string | null },
): Promise<boolean> {
  const ids = getConsoleAdminUserAllowlist();
  const emails = getConsoleAdminEmailAllowlist();
  const id = String(user.id || '').toLowerCase();
  const email = String(user.email || '').trim().toLowerCase();
  // UUID pinning takes precedence over an e-mail match or profile flag.
  if (ids.length ? !ids.includes(id) : !email || !emails.includes(email)) return false;
  const { data, error } = await supabaseAdmin.from('perfil_lider')
    .select('is_admin_global,is_blocked,deleted_at').eq('id', user.id).maybeSingle();
  return !error && data?.is_admin_global === true && !data.is_blocked && !data.deleted_at;
}
