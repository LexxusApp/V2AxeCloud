import { resolveAppTenantScope, shouldShowAppBootstrapSpinner } from './lib/appBootstrapState';
import React, { useState, useEffect, useRef, useMemo } from "react";

import {useTenantModuleAccess} from './hooks/useTenantModuleAccess';
import SubscriptionLock from "./components/SubscriptionLock";
import { supabase } from "./lib/supabase";
import { authFetch } from "./lib/authenticatedFetch";
import { Session } from "@supabase/supabase-js";
import { Loader2, ShieldAlert } from "lucide-react";
import { cn } from "./lib/utils";
import { ROUTES } from "./lib/routes";


import { isFinancialNavTab } from "./constants/appNav";
// Views pesadas viram chunks separados, carregados sob demanda.
import AppViewRouter, {
  type AppTenantData,
} from "./components/app/AppViewRouter";
import AppShellRenderer from "./components/app/AppShellRenderer";
import { useWebPush } from "./hooks/useWebPush";
import { SYSTEM_VERSION as BASE_SYSTEM_VERSION } from "./config/version";
import {
  clearCachedTenantIdForUser,
  peekCachedTenantId,
  readCachedTenantIdForUser,
  writeCachedTenantIdForUser,
} from "./lib/tenantCache";
import {
  resolveTenantFromSupabase,
  resolveTerreiroNomeFromSupabase,
} from "./lib/resolveTenantFromSupabase";
import { AuthScreenBackground } from "./components/AuthScreenBackground";
import { CURRENT_LEGAL_TERMS_VERSION } from "./config/legal";
import {
  hasAcceptedLegalTerms,
  writeLocalLegalAcceptance,
} from "./lib/legalTerms";
import {
  performFastLogout,
  performVersionBumpLogout,
  emergencyAuthCircuitBreaker,
  performEmergencyClientReset,
} from "./lib/logout";
import { goToLogin } from "./lib/navigation";
import { withCompatibleAbortTimeout } from "./lib/browserCapabilities";
import {
  FILHO_ALLOWED_TABS,
  isFilhoIdentity,
  markSessionReadyGlobal,
  normalizeFilhoTab,
  normalizeZeladorDeepLinkTab,
  persistFilhoFlag,
  readPersistedFilhoFlag,
  readTenantAnchorFromStorage,
  readUserRoleAnchor,
  requestedTabFromLocation,
  resolveTerreiroNomeFallback,
  writeTenantAnchorToStorage,
  writeUserRoleAnchor,
} from "./lib/appSessionAnchors";
export { getIsSessionReady } from "./lib/appSessionAnchors";

const SYSTEM_VERSION = BASE_SYSTEM_VERSION + 78;

export type AppSurface = "login" | "dashboard";

export default function App({
  surface = "dashboard",
}: {
  surface?: AppSurface;
}) {
  const earlyTenantAnchor = readTenantAnchorFromStorage();
  const earlyRoleAnchor = readUserRoleAnchor();
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [isInitializing, setIsInitializing] = useState(true);

  const [isAdminGlobal, setIsAdminGlobal] = useState(false);
  const [userRole, setUserRole] = useState<"admin" | "filho" | null>(null);
  const [activeTab, setActiveTab] = useState("dashboard");
  const moduleAccess=useTenantModuleAccess(session,activeTab,surface==='dashboard');
  const [isBlocked, setIsBlocked] = useState(false);
  const [isDeleted, setIsDeleted] = useState(false);
  const [tenantData, setTenantData] = useState<AppTenantData | null>(null);
  const [verifiedMemberScope, setVerifiedMemberScope] = useState<{userId:string;tenantId:string}|null>(null);
  const [selectedChildId, setSelectedChildId] = useState<string | null>(null);
  const [filhoFotoUrl, setFilhoFotoUrl] = useState<string | null>(null);
  /** Falha ao recuperar tenant após API + fallback (evita shell “zumbi”). */
  const [tenantRecoveryFailed, setTenantRecoveryFailed] = useState(false);
  const [isSessionHydrating, setIsSessionHydrating] = useState(false);
  const [sessionExpiredState, setSessionExpiredState] = useState(false);
  /** Evita recoverTenantAfterFailure em loop quando userRole não hidrata. */
  const roleRecoveryOnceForUserRef = useRef<string | null>(null);
  const [showConnectionResetCta, setShowConnectionResetCta] = useState(false);
  const [tenantAnchorId, setTenantAnchorId] = useState<string | null>(
    earlyTenantAnchor,
  );
  const [roleAnchor, setRoleAnchor] = useState<"admin" | "filho" | null>(
    earlyRoleAnchor === "filho" || earlyRoleAnchor === "admin"
      ? earlyRoleAnchor
      : null,
  );
  const [isSessionReady, setIsSessionReady] = useState(false);
  const [legalTermsAccepted, setLegalTermsAccepted] = useState<boolean | null>(
    null,
  );
  const [legalTermsAccepting, setLegalTermsAccepting] = useState(false);

  const lastAuthUserIdRef = useRef<string | null>(null);

  const requiresMemberScope = Boolean(session?.user && (isFilhoIdentity(session.user) || readPersistedFilhoFlag(session.user.id) || userRole === "filho"));
  const effectiveTenantId = resolveAppTenantScope({
    userId: session?.user?.id, isMember: requiresMemberScope,
    candidate: tenantData?.tenant_id || tenantAnchorId, confirmed: verifiedMemberScope,
  });
  const memberScopePending = requiresMemberScope && !effectiveTenantId;
  const isFilhoForPush = userRole === "filho" && !memberScopePending;
  const {
    permission,
    subscribe,
    loading: pushLoading,
  } = useWebPush(
    session?.user?.id || null,
    effectiveTenantId,
    isFilhoForPush,
  );

  const initializedRef = useRef(false);
  const authFirstEventHandledRef = useRef(false);
  const tenantLoadInFlightRef = useRef<string | null>(null);
  const loadingRef = useRef(loading);
  loadingRef.current = loading;

  const pendingFilhoHydration = useMemo(
    () =>
      !!session?.user &&
      (readPersistedFilhoFlag(session.user.id) || roleAnchor === "filho") &&
      (userRole !== "filho" || tenantData?.role !== "filho" || memberScopePending),
    [session?.user, userRole, roleAnchor, tenantData?.role, memberScopePending],
  );

  const blockingSpinnerActive = shouldShowAppBootstrapSpinner({
    hasSession: !!session?.user,
    userRole,
    effectiveTenantId,
    isInitializing,
    loading,
    tenantRecoveryFailed,
    isSessionHydrating,
    pendingFilhoHydration,
  });

  useEffect(() => {
    const ready =
      !!session?.user &&
      !!userRole &&
      !!effectiveTenantId &&
      !(roleAnchor === "filho" && userRole !== "filho");
    markSessionReadyGlobal(ready);
    setIsSessionReady(ready);
  }, [session?.user, userRole, effectiveTenantId, roleAnchor]);

  useEffect(() => {
    const liveTenant = String(tenantData?.tenant_id || "").trim();
    if (liveTenant) {
      writeTenantAnchorToStorage(liveTenant);
      setTenantAnchorId(liveTenant);
      return;
    }
    // NUNCA limpar âncora de tenant durante boot, recarga de atualização ou hidratação de sessão
    const hasSavedAuth =
      typeof window !== "undefined" &&
      Boolean(localStorage.getItem("axecloud-auth-token"));
    if (
      !session?.user &&
      !isInitializing &&
      !loading &&
      !isSessionHydrating &&
      !hasSavedAuth
    ) {
      writeTenantAnchorToStorage(null);
      setTenantAnchorId(null);
    }
  }, [
    tenantData?.tenant_id,
    session?.user?.id,
    isInitializing,
    loading,
    isSessionHydrating,
  ]);

  useEffect(() => {
    if (userRole) {
      writeUserRoleAnchor(userRole);
      setRoleAnchor(userRole);
      return;
    }
    // NUNCA limpar âncora de role durante boot, recarga de atualização ou hidratação de sessão
    const hasSavedAuth =
      typeof window !== "undefined" &&
      Boolean(localStorage.getItem("axecloud-auth-token"));
    if (
      !session?.user &&
      !isInitializing &&
      !loading &&
      !isSessionHydrating &&
      !hasSavedAuth
    ) {
      writeUserRoleAnchor(null);
      setRoleAnchor(null);
    }
  }, [
    userRole,
    session?.user?.id,
    isInitializing,
    loading,
    isSessionHydrating,
  ]);

  useEffect(() => {
    if (!session?.user?.id) return;
    if (tenantData?.tenant_id) return;
    if (!tenantAnchorId) return;
    setTenantData((prev) =>
      prev
        ? { ...prev, tenant_id: tenantAnchorId }
        : {
            nome: resolveTerreiroNomeFallback(session.user.id),
            plan: "premium",
            tenant_id: tenantAnchorId,
            role: userRole ?? undefined,
          },
    );
  }, [session?.user?.id, tenantData?.tenant_id, tenantAnchorId, userRole]);

  useEffect(() => {
    if (!blockingSpinnerActive) {
      setShowConnectionResetCta(false);
      return;
    }
    const id = window.setTimeout(() => setShowConnectionResetCta(true), 8000);
    return () => {
      window.clearTimeout(id);
    };
  }, [blockingSpinnerActive]);

  useEffect(() => {
    document.documentElement.style.overscrollBehavior = "none";
    document.body.style.overscrollBehavior = "none";
  }, []);

  // Safety global: se o spinner inicial ficar travado (auth listener nunca finalizar,
  // lock do Supabase entre abas, etc.), libera para a UI poder seguir — Login se sem sessão,
  // recovery/erro se com sessão sem tenant. Evita "tela de loading eterna" ao reabrir o app.
  useEffect(() => {
    if (!isInitializing) return;
    const id = window.setTimeout(() => {
      console.warn(
        "[SYSTEM] isInitializing > 6s — forçando liberação do spinner.",
      );
      authFirstEventHandledRef.current = true;
      setIsInitializing(false);
      setLoading(false);
      setIsSessionHydrating(false);
    }, 6000);
    return () => window.clearTimeout(id);
  }, [isInitializing]);

  useEffect(() => {
    const handleSessionExpired = async () => {
      try {
        const {
          collectClientUiPrefsFromStorage,
          restoreClientUiPrefsToStorage,
        } = await import("./lib/notificationPrefs");
        const preservedUiPrefs = collectClientUiPrefsFromStorage();
        localStorage.clear();
        sessionStorage.clear();
        localStorage.setItem("axecloud_version", SYSTEM_VERSION);
        restoreClientUiPrefsToStorage(preservedUiPrefs);
      } catch {
        // no-op
      }
      persistFilhoFlag(false);
      writeTenantAnchorToStorage(null);
      writeUserRoleAnchor(null);
      setTenantAnchorId(null);
      setRoleAnchor(null);
      setTenantData(null);
      setUserRole(null);
      setSessionExpiredState(true);
      setLoading(false);
      setIsInitializing(false);
      setIsSessionHydrating(false);
      try {
        await supabase.auth.signOut({ scope: "local" });
      } catch {
        // no-op
      }
    };

    const onExpired = () => {
      void handleSessionExpired();
    };
    window.addEventListener(
      "axecloud:session-expired",
      onExpired as EventListener,
    );
    return () =>
      window.removeEventListener(
        "axecloud:session-expired",
        onExpired as EventListener,
      );
  }, []);

  /** Ao voltar para a aba: re-hidrata sessão se o estado React perdeu o user mas o storage ainda tem sessão. */
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      void supabase.auth.getSession().then(({ data: { session: s } }) => {
        if (!s?.user) return;
        setSession((prev) => (prev?.user?.id ? prev : s));
      });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);



  /**
   * Após falha do tenant-info ou timeout: valida sessão real com getSession(),
   * hidrata tenant do cache ou resolveTenantFromSupabase. Filho sem vínculo não recebe tenant_id falso.
   */
  const recoverTenantAfterFailure = async (
    userId: string,
    userEmail?: string | null,
    authRole?: string,
  ): Promise<boolean> => {
    setTenantRecoveryFailed(false);
    try {
      const {
        data: { session: fresh },
      } = await supabase.auth.getSession();
      if (!fresh?.user || fresh.user.id !== userId) {
        setSession(null);
        setTenantData(null);
        setUserRole(null);
        lastAuthUserIdRef.current = null;
        return false;
      }

      const persistedFilho = readPersistedFilhoFlag(userId);
      const isFilhoAuth = persistedFilho || isFilhoIdentity(fresh.user, undefined, authRole);
      // A previous house in storage is a display hint, never a confirmed member scope.
      let tid = isFilhoAuth ? '' : readCachedTenantIdForUser(userId);
      if (!tid || (persistedFilho && tid === userId)) {
        tid = await resolveTenantFromSupabase(userId, userEmail ?? undefined, {member:isFilhoAuth});
        if (tid) writeCachedTenantIdForUser(userId, tid);
      }

      persistFilhoFlag(isFilhoAuth, userId);

      if (tid) {
        const nomeTerreiro = await resolveTerreiroNomeFromSupabase(tid);
        if (lastAuthUserIdRef.current !== userId) return false;
        setSession(fresh);
        setUserRole(isFilhoAuth ? "filho" : "admin");
        writeUserRoleAnchor(isFilhoAuth ? "filho" : "admin");
        setRoleAnchor(isFilhoAuth ? "filho" : "admin");
        setTenantData({
          nome: resolveTerreiroNomeFallback(userId, nomeTerreiro),
          plan: "premium",
          tenant_id: tid,
          role: isFilhoAuth ? "filho" : "admin",
        });
        if (isFilhoAuth) setVerifiedMemberScope({userId,tenantId:tid});
        writeCachedTenantIdForUser(userId, tid, nomeTerreiro);
        setIsAdminGlobal(false);
        setLegalTermsAccepted(
          isFilhoAuth
            ? true
            : hasAcceptedLegalTerms(userId, null)
              ? true
              : null,
        );
        if (isFilhoAuth) {
          setActiveTab((prev) => normalizeFilhoTab(prev));
        }
        return true;
      }

      if (!isFilhoAuth) {
        writeCachedTenantIdForUser(userId, userId);
        setSession(fresh);
        setUserRole("admin");
        writeUserRoleAnchor("admin");
        setRoleAnchor("admin");
        setTenantData({
          nome: resolveTerreiroNomeFallback(userId),
          plan: "premium",
          tenant_id: userId,
          role: "admin",
        });
        setIsAdminGlobal(false);
        setLegalTermsAccepted(
          hasAcceptedLegalTerms(userId, null) ? true : null,
        );
        return true;
      }

      setTenantRecoveryFailed(true);
      return false;
    } catch (e) {
      console.error("[recoverTenantAfterFailure]", e);
      setTenantRecoveryFailed(true);
      return false;
    }
  };

  const loadAllTenantData = async (
    userId: string,
    userEmail?: string,
    authRole?: string,
    accessToken?: string | null,
  ) => {
    if (tenantLoadInFlightRef.current === userId) return;
    tenantLoadInFlightRef.current = userId;
    setVerifiedMemberScope(null);

    // Timeouts curtos: melhor cair pro cache+recovery do que travar a UI.
    // Quem ja tem cache hidratado nao ve o spinner — esse fetch e essencialmente
    // "background refresh" da maioria das vezes.
    let retries = 2;
    const isFilhoAuth =
      readPersistedFilhoFlag(userId) ||
      isFilhoIdentity(null, userEmail, authRole);
    persistFilhoFlag(isFilhoAuth, userId);

    if (!isFilhoAuth && hasAcceptedLegalTerms(userId, null)) {
      setLegalTermsAccepted(true);
    }

    const cachedSnap = peekCachedTenantId(userId);
    if (cachedSnap) {
      setTenantData((prev) => ({
        nome: prev?.nome?.trim()
          ? prev.nome
          : resolveTerreiroNomeFallback(userId),
        plan: prev?.plan ?? "premium",
        tenant_id: cachedSnap,
        expires_at: prev?.expires_at,
        status: prev?.status,
        foto_url: prev?.foto_url,
        cargo: prev?.cargo ?? undefined,
        role: prev?.role ?? undefined,
      }));
    }

    // Aborta fetches em andamento quando o safety timeout dispara, para destravar o await principal.
    const safetyAbort = new AbortController();
    let safetyFired = false;

    // Safety Net: Garantia de que o loader sairá em no máximo 6s.
    const safetyTimeout = setTimeout(() => {
      safetyFired = true;
      console.warn(
        "[SYSTEM] Safety timeout (6s) — caindo para recuperação por cache/Supabase.",
      );
      try {
        safetyAbort.abort();
      } catch {
        /* noop */
      }
      void recoverTenantAfterFailure(userId, userEmail, authRole).then((ok) => {
        if (!ok) setTenantRecoveryFailed(true);
      });
    }, 6000);

    try {
      setTenantRecoveryFailed(false);
      while (retries > 0) {
        try {
          const url = `/api/tenant-info?userId=${userId}&email=${encodeURIComponent(userEmail || "")}`;
          // Timeout compatível com WebViews que não possuem AbortSignal.timeout/any.
          const response = await withCompatibleAbortTimeout(
            safetyAbort.signal,
            3500,
            (signal) => authFetch(url, { signal }, accessToken ?? undefined),
          );

          if (response.status === 401) {
            console.warn('[App] /api/tenant-info retornou 401 - recuperando via cache/Supabase sem deslogar.');
            const ok = await recoverTenantAfterFailure(userId, userEmail, authRole);
            if (!ok) setTenantRecoveryFailed(true);
            return;
          }

          if (response.status === 403) {
            const errorData = await response.json();
            if (errorData.status === "blocked") setIsBlocked(true);
            if (errorData.status === "deleted") setIsDeleted(true);
            return;
          }

          if (!response.ok)
            throw new Error(`HTTP error! status: ${response.status}`);
          const data = await response.json();
          if (lastAuthUserIdRef.current !== userId) return;

          // Reset block/delete states on successful load
          setIsBlocked(false);
          setIsDeleted(false);

          // 1. Role & Admin Status
          // Normaliza: apenas 'filho' é tratado como filho — qualquer outro valor (admin, lider, zelador, etc.) é gestor.
          const rawRole = (data.role || "admin").toLowerCase().trim();
          const role: "admin" | "filho" =
            rawRole === "filho" || isFilhoAuth ? "filho" : "admin";
          setUserRole(role);
          writeUserRoleAnchor(role);
          setRoleAnchor(role);
          persistFilhoFlag(role === "filho", userId);
          const termsOk =
            role === "filho" ||
            hasAcceptedLegalTerms(
              userId,
              data.terms_accepted_version as string | undefined,
            );
          setLegalTermsAccepted(role === "filho" ? true : termsOk);

          // 2. Tenant Info
          const plan = (data.plan || "premium").toLowerCase().trim();
          const isGlobalAdmin = !!data.is_admin_global;
          let nome = resolveTerreiroNomeFallback(userId, data.nome_terreiro);
          let tenantId =
            role === "filho" ? data.tenant_id || "" : data.tenant_id || userId;
          let tenantFotoUrl = data.foto_url;

          if (role === "admin" && !tenantFotoUrl) {
            try {
              const { data: leaderPhoto } = await supabase
                .from("perfil_lider")
                .select("foto_url")
                .eq("id", userId)
                .maybeSingle();
              if (leaderPhoto?.foto_url) {
                tenantFotoUrl = leaderPhoto.foto_url;
              }
            } catch {
              // no-op
            }
          }

          // Filhos podem acessar direto sem passar pelo Dashboard do zelador.
          // Por isso resolvemos o terreiro pelo vínculo do filho antes de montar as abas.
          if (role === "filho") {
            let { data: childData, error: childError } = await supabase
              .from("filhos_de_santo")
              .select("id, foto_url, lider_id, tenant_id")
              .eq("user_id", userId)
              .maybeSingle();

            if (!childData && userEmail) {
              const byEmail = await supabase
                .from("filhos_de_santo")
                .select("id, foto_url, lider_id, tenant_id")
                .eq("email", userEmail)
                .eq("user_id", userId)
                .maybeSingle();
              childData = byEmail.data;
              childError = byEmail.error;
            }

            if (childError) {
              console.error("Erro ao buscar vínculo de filho:", childError);
            } else if (childData) {
              setSelectedChildId(childData.id);
              setFilhoFotoUrl(childData.foto_url || null);

              const profileFilters = [
                childData.lider_id ? `id.eq.${childData.lider_id}` : null,
                childData.tenant_id
                  ? `tenant_id.eq.${childData.tenant_id}`
                  : null,
                childData.tenant_id ? `id.eq.${childData.tenant_id}` : null,
              ]
                .filter(Boolean)
                .join(",");

              if (profileFilters) {
                const { data: leaderProfile, error: leaderError } =
                  await supabase
                    .from("perfil_lider")
                    .select("id, nome_terreiro, tenant_id, foto_url")
                    .or(profileFilters)
                    .maybeSingle();

                if (leaderError) {
                  console.error(
                    "Erro ao buscar terreiro do filho:",
                    leaderError,
                  );
                } else if (leaderProfile) {
                  nome = leaderProfile.nome_terreiro || nome;
                  tenantId =
                    leaderProfile.tenant_id ||
                    leaderProfile.id ||
                    childData.lider_id ||
                    childData.tenant_id ||
                    tenantId;
                  tenantFotoUrl = leaderProfile.foto_url || tenantFotoUrl;
                } else {
                  tenantId =
                    childData.lider_id || childData.tenant_id || tenantId;
                }
              } else {
                tenantId =
                  childData.lider_id || childData.tenant_id || tenantId;
              }
            }
          }

          setTenantData({
            nome,
            nome_terreiro: data.nome_terreiro || nome,
            zelador: data.cargo || "Zelador",
            plan,
            tenant_id: String(tenantId || "").trim() || undefined,
            expires_at: data.expires_at,
            status: data.status,
            is_trial: data.is_trial === true,
            billing_cycle: data.billing_cycle || undefined,
            foto_url: tenantFotoUrl,
            cargo: data.cargo ?? undefined,
            role: role,
            tradicao: data.tradicao || "mista",
            whatsapp_missing: data.whatsapp_missing === true,
          });
          if (String(tenantId || "").trim()) {
            if (role === 'filho') setVerifiedMemberScope({userId,tenantId:String(tenantId).trim()});
            writeCachedTenantIdForUser(userId, String(tenantId), nome);
          }

          setIsAdminGlobal(isGlobalAdmin);

          if (activeTab === "admin") {
            setActiveTab("dashboard");
          }

          // Se for filho, garante que ele caia no Perfil (profile)
          if (role === "filho") {
            setActiveTab((prev) => normalizeFilhoTab(prev));
          }

          // Module access is verified independently by the server; cache cannot grant it.
          return;
        } catch (err: any) {
          console.warn(
            `[WARN] Recuperando Tenant (Tentativa ${4 - retries}): ${err?.message || "Failed to fetch"}`,
          );
          // Se o safety timeout já disparou, não adianta retentar — recovery já foi acionado em paralelo.
          if (safetyFired) {
            return;
          }
          const {
            data: { session: alive },
          } = await supabase.auth.getSession();
          if (!alive?.user) {
            setSession(null);
            setTenantData(null);
            setUserRole(null);
            lastAuthUserIdRef.current = null;
            return;
          }
          retries--;

          if (retries > 0) {
            // Atraso breve antes de tentar novamente — total maximo ~7s para 2 tentativas.
            await new Promise((resolve) => setTimeout(resolve, 600));
            continue;
          }

          // Nunca exibir tela de assinatura/lock só porque a API caiu (5xx) ou rede falhou
          console.warn(
            "[WARN] tenant-info indisponível — validando sessão e recuperando tenant.",
          );
          const recovered = await recoverTenantAfterFailure(
            userId,
            userEmail,
            authRole,
          );
          if (!recovered) setTenantRecoveryFailed(true);
          return;
        }
      }
    } finally {
      clearTimeout(safetyTimeout);
      if (tenantLoadInFlightRef.current === userId) {
        tenantLoadInFlightRef.current = null;
      }
      setLoading(false);
    }
  };

  useEffect(() => {
    const markAuthInitialized = () => {
      if (authFirstEventHandledRef.current) return;
      authFirstEventHandledRef.current = true;
      setIsInitializing(false);
    };

    const lastVersion = localStorage.getItem("axecloud_version");
    if (lastVersion !== SYSTEM_VERSION) {
      // SOFT version bump: apenas registra a nova versão e segue o fluxo normal.
      // A sessão Supabase é preservada — o novo bundle JS já foi carregado pelo SW
      // (src/main.tsx → onNeedRefresh fez o reload). O usuário NÃO é deslogado.
      console.log("[SYSTEM] Nova versão detectada (soft):", SYSTEM_VERSION);
      void performVersionBumpLogout(SYSTEM_VERSION);
    }

    // Auth Listener — única fonte de getSession no boot (evita contenção de lock com
    // initializeAuth + INITIAL_SESSION simultâneos, que gerava aviso supabase-lock).
    // Dispara INITIAL_SESSION imediatamente ao subscrever.
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, session) => {
      // Quando trocamos de aba, o Supabase muitas vezes dispara eventos espúrios.
      // Se não há alteração real na sessão e ela já estava setada, nós ignoramos chamadas extras custosas de fetch (INITIAL_SESSION/SIGNED_IN)
      if (
        (event === "INITIAL_SESSION" || event === "SIGNED_IN") &&
        session &&
        initializedRef.current &&
        lastAuthUserIdRef.current === session.user.id
      ) {
        const {
          data: { session: fresh },
        } = await supabase.auth.getSession();
        const effective = fresh ?? session;
        setSession(effective);
        if (effective?.user) {
          lastAuthUserIdRef.current = effective.user.id;
          const cachedMerge = peekCachedTenantId(effective.user.id);
          if (cachedMerge) {
            setTenantData((prev) =>
              prev?.tenant_id
                ? prev
                : {
                    nome: prev?.nome ?? "",
                    plan: prev?.plan ?? "premium",
                    tenant_id: cachedMerge,
                    expires_at: prev?.expires_at,
                    status: prev?.status,
                    foto_url: prev?.foto_url,
                    cargo: prev?.cargo ?? undefined,
                    role: prev?.role ?? undefined,
                  },
            );
          }
        }
        return;
      }

      // Evento disparado silenciamente ao trocar de aba sem alterar o usuário
      if (event === "TOKEN_REFRESHED" || event === "USER_UPDATED") {
        if (session) setSession(session);
        return;
      }

      try {
        let currentSession = session;
        const hasStoredAuthToken =
          typeof window !== "undefined" &&
          Boolean(localStorage.getItem("axecloud-auth-token"));

        // Se GoTrue disparou INITIAL_SESSION com session nula, mas há token salvo no storage:
        // O token pode estar no meio de um refresh assíncrono (ex: access_token expirado após atualização).
        // Recuperamos explicitamente via getSession() / refreshSession() antes de decidir!
        if (
          !currentSession &&
          (event === "INITIAL_SESSION" || !initializedRef.current) &&
          hasStoredAuthToken
        ) {
          try {
            const { data: getRes } = await supabase.auth.getSession();
            if (getRes?.session?.user) {
              currentSession = getRes.session;
            } else {
              const { data: refRes } = await supabase.auth.refreshSession();
              if (refRes?.session?.user) {
                currentSession = refRes.session;
              }
            }
          } catch (e) {
            console.warn(
              "[AUTH] Erro ao recuperar sessão em INITIAL_SESSION:",
              e,
            );
          }
        }

        setSession(currentSession);
        if (currentSession) {
          lastAuthUserIdRef.current = currentSession.user.id;
          if (
            event === "INITIAL_SESSION" ||
            event === "SIGNED_IN" ||
            !initializedRef.current
          ) {
            // Garante que qualquer papel residual de sessão anterior não vaze para a UI
            // enquanto os dados do novo usuário ainda estão sendo carregados.
            roleRecoveryOnceForUserRef.current = null;
            setTenantRecoveryFailed(false);
            const cachedImmediate = peekCachedTenantId(currentSession.user.id);
            const cachedRoleAnchor = readUserRoleAnchor();
            const hasFullCache = !!cachedImmediate && !!cachedRoleAnchor;

            // Hidratação otimista: se há cache valido, hidratamos a UI IMEDIATAMENTE
            // sem mostrar spinner. O loadAllTenantData roda em background e atualiza
            // detalhes quando responder.
            if (hasFullCache) {
              setUserRole(cachedRoleAnchor);
              setTenantData({
                nome: resolveTerreiroNomeFallback(currentSession.user.id),
                plan: "premium",
                tenant_id: cachedImmediate,
                role: cachedRoleAnchor,
              });
              setIsAdminGlobal(false);
              setLoading(false);
              setIsSessionHydrating(false);
            } else {
              setUserRole(null);
              setLoading(true);
              setIsSessionHydrating(true);
              if (cachedImmediate) {
                setTenantData({
                  nome: resolveTerreiroNomeFallback(currentSession.user.id),
                  plan: "premium",
                  tenant_id: cachedImmediate,
                });
              }
            }

            // Preserva o módulo solicitado no primeiro boot da sessão.
            const isFilhoAuth =
              readPersistedFilhoFlag(currentSession.user.id) ||
              isFilhoIdentity(currentSession.user);
            persistFilhoFlag(isFilhoAuth, currentSession.user.id);
            const requestedTab = requestedTabFromLocation();
            const initialTab = isFilhoAuth
              ? normalizeFilhoTab(requestedTab || "profile")
              : (requestedTab
                  ? normalizeZeladorDeepLinkTab(requestedTab)
                  : null) || "dashboard";
            setActiveTab(initialTab);
            if (isFilhoAuth) {
              setUserRole("filho");
              setIsAdminGlobal(false);
            }
            await loadAllTenantData(
              currentSession.user.id,
              currentSession.user.email,
              currentSession.user.user_metadata?.role,
              currentSession.access_token,
            );
            if (currentSession.access_token) {
              const { trackSessionActivity } = await import(
                "./lib/trackSessionActivity"
              );
              void trackSessionActivity(currentSession.access_token);
            }
            initializedRef.current = true;
          }
        } else {
          // Só limpa o estado se NÃO há token salvo no storage OU se foi um evento explícito SIGNED_OUT
          if (!hasStoredAuthToken || event === "SIGNED_OUT") {
            const uidOut = lastAuthUserIdRef.current;
            if (uidOut) clearCachedTenantIdForUser(uidOut);
            lastAuthUserIdRef.current = null;
            roleRecoveryOnceForUserRef.current = null;
            setUserRole(null);
            setLegalTermsAccepted(null);
            setIsAdminGlobal(false);
            setTenantData(null);
            writeTenantAnchorToStorage(null);
            setTenantAnchorId(null);
            writeUserRoleAnchor(null);
            setRoleAnchor(null);
            setVerifiedMemberScope(null);
            setSelectedChildId(null);
            setFilhoFotoUrl(null);
            setTenantRecoveryFailed(false);
            setIsSessionHydrating(false);
            setActiveTab("dashboard");
            initializedRef.current = false;
            persistFilhoFlag(false);
          }
        }
      } catch (error: any) {
        const errorMessage = String(error?.message || "").toLowerCase();
        if (errorMessage.includes("jwt") && errorMessage.includes("expir")) {
          window.dispatchEvent(
            new CustomEvent("axecloud:session-expired", {
              detail: { source: "auth_listener" },
            }),
          );
          return;
        }
        if (
          error &&
          error.message &&
          (error.message.includes("stole it") || error.message.includes("Lock"))
        ) {
          if (session?.user) {
            void recoverTenantAfterFailure(
              session.user.id,
              session.user.email,
              session.user.user_metadata?.role,
            );
          }
          return;
        }
        console.error("Error in onAuthStateChange:", error);
        if (session?.user) {
          void recoverTenantAfterFailure(
            session.user.id,
            session.user.email,
            session.user.user_metadata?.role,
          ).then((ok) => {
            if (!ok) setTenantRecoveryFailed(true);
          });
        }
      } finally {
        const hasStoredAuthToken =
          typeof window !== "undefined" &&
          Boolean(localStorage.getItem("axecloud-auth-token"));
        const canResolveInitialization =
          Boolean(session) ||
          event === "SIGNED_OUT" ||
          (event === "INITIAL_SESSION" && !hasStoredAuthToken);
        if (canResolveInitialization) {
          setLoading(false);
          setIsSessionHydrating(false);
          markAuthInitialized();
        }
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (surface !== "dashboard") return;
    if (loading || isInitializing || isSessionHydrating) return;
    // Se o storage ainda possui o token do Supabase, não redireciona prematuramente
    if (
      typeof window !== "undefined" &&
      localStorage.getItem("axecloud-auth-token")
    )
      return;
    if (!session) {
      void supabase.auth.getSession().then(({ data: { session: confirmed } }) => {
        if (!confirmed) {
          const hasToken =
            typeof window !== "undefined" &&
            Boolean(localStorage.getItem("axecloud-auth-token"));
          if (!hasToken) {
            goToLogin();
          }
        }
      });
    }
  }, [surface, session, loading, isInitializing, isSessionHydrating]);

  useEffect(() => {
    const uid = session?.user?.id;
    if (!uid || userRole !== "admin") return;
    if (hasAcceptedLegalTerms(uid, null)) {
      setLegalTermsAccepted(true);
    }
  }, [session?.user?.id, userRole]);

  useEffect(() => {
    if (loading || !session?.user || userRole) return;
    if (roleRecoveryOnceForUserRef.current === session.user.id) return;
    roleRecoveryOnceForUserRef.current = session.user.id;
    void recoverTenantAfterFailure(
      session.user.id,
      session.user.email,
      session.user.user_metadata?.role,
    ).then((ok) => {
      if (!ok) setTenantRecoveryFailed(true);
    });
  }, [loading, session?.user?.id, userRole]);

  useEffect(() => {
    if (!session?.user?.id) return;
    if (effectiveTenantId) return;
    const timer = window.setTimeout(async () => {
      const {
        data: { session: freshSession },
      } = await supabase.auth.getSession();
      if (!freshSession?.user) return;
      if (effectiveTenantId) return;
      const storageAnchor = readTenantAnchorFromStorage();
      if (storageAnchor) {
        setTenantAnchorId(storageAnchor);
        setTenantData((prev) =>
          prev
            ? { ...prev, tenant_id: storageAnchor }
            : {
                nome: resolveTerreiroNomeFallback(session.user.id),
                plan: "premium",
                tenant_id: storageAnchor,
                role: userRole ?? undefined,
              },
        );
        return;
      }
      // Tenta fallback do Supabase antes de acionar corta-circuito
      const fallback = await resolveTenantFromSupabase(
        session.user.id,
        session.user.email,
      );
      if (fallback) {
        writeCachedTenantIdForUser(session.user.id, fallback);
        writeTenantAnchorToStorage(fallback);
        setTenantAnchorId(fallback);
        setTenantData((prev) =>
          prev
            ? { ...prev, tenant_id: fallback }
            : {
                nome: resolveTerreiroNomeFallback(session.user.id),
                plan: "premium",
                tenant_id: fallback,
                role: userRole ?? undefined,
              },
        );
        return;
      }
      console.warn(
        "[SESSION] tenant_id ausente após 8s — corta-circuito (logout sem redirect).",
      );
      persistFilhoFlag(false);
      await emergencyAuthCircuitBreaker();
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [session?.user?.id, effectiveTenantId, userRole]);

  /** Se o tenant não veio do tenant-info/props, tenta perfil_lider / filhos (JWT) e atualiza o estado. */
  useEffect(() => {
    if (!session?.user?.id || !tenantData) return;
    const raw = tenantData.tenant_id;
    if (String(raw || "").trim()) {
      return;
    }
    let cancelled = false;
    void (async () => {
      const fallback = await resolveTenantFromSupabase(
        session.user.id,
        session.user.email,
      );
      if (cancelled) return;
      if (fallback) {
        writeCachedTenantIdForUser(session.user.id, fallback);
        setTenantData((prev) =>
          prev ? { ...prev, tenant_id: fallback } : prev,
        );
        if (import.meta.env.DEV) {
          console.warn("[TenantContext][App]", {
            userId: session.user.id,
            tenant_id: fallback,
            origem: "supabase_fallback_cliente",
          });
        }
      } else if (import.meta.env.DEV) {
        console.warn("[TenantContext][App]", {
          userId: session.user.id,
          tenant_id: null,
          alerta:
            "tenant_id continua vazio após login e fallback Supabase — finanças/membros podem zerar",
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session?.user?.id, session?.user?.email, tenantData?.tenant_id]);

  useEffect(() => {
    const handleNavigateToSubscription = () => {
      setActiveTab("subscription");
    };

    window.addEventListener(
      "navigate-to-subscription",
      handleNavigateToSubscription,
    );
    return () =>
      window.removeEventListener(
        "navigate-to-subscription",
        handleNavigateToSubscription,
      );
  }, []);

  useEffect(() => {
    const onTradicaoUpdated = (e: Event) => {
      const tradicao = (e as CustomEvent<{ tradicao?: string }>).detail
        ?.tradicao;
      if (!tradicao) return;
      setTenantData((prev) => (prev ? { ...prev, tradicao } : prev));
    };
    window.addEventListener("axecloud:tradicao-updated", onTradicaoUpdated);
    return () =>
      window.removeEventListener(
        "axecloud:tradicao-updated",
        onTradicaoUpdated,
      );
  }, []);

  useEffect(() => {
    if (userRole === "filho" && !FILHO_ALLOWED_TABS.has(activeTab)) {
      setActiveTab("profile");
    }
  }, [userRole, activeTab]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const tab = requestedTabFromLocation();
    if (!tab) return;
    if (userRole === "filho") {
      if (FILHO_ALLOWED_TABS.has(tab) || isFinancialNavTab(tab))
        setActiveTab(isFinancialNavTab(tab) ? "financial" : tab);
      return;
    }
    // Zelador / admin: links diretos de todos os módulos do painel.
    const normalizedTab = normalizeZeladorDeepLinkTab(tab);
    if (normalizedTab) setActiveTab(normalizedTab);
  }, [userRole]);

  /** Loading prolongado: evita recarga automática para não entrar em loop no mobile. */
  useEffect(() => {
    if (!loading) return;
    const timer = window.setTimeout(() => {
      if (!loadingRef.current) return;
      setShowConnectionResetCta(true);
    }, 32000);
    return () => window.clearTimeout(timer);
  }, [loading]);

  const refreshAllData = async (newData?: {
    nome_terreiro?: string;
    foto_url?: string;
    cargo?: string | null;
  }) => {
    if (session?.user) {
      if (newData) {
        setTenantData((prev) =>
          prev
            ? {
                ...prev,
                nome: newData.nome_terreiro || prev.nome,
                nome_terreiro:
                  newData.nome_terreiro || prev.nome_terreiro || prev.nome,
                foto_url:
                  newData.foto_url !== undefined
                    ? newData.foto_url
                    : prev.foto_url,
                cargo: newData.cargo !== undefined ? newData.cargo : prev.cargo,
                zelador:
                  newData.cargo !== undefined ? newData.cargo : prev.zelador,
              }
            : null,
        );
      } else {
        await loadAllTenantData(
          session.user.id,
          session.user.email,
          session.user.user_metadata?.role,
          session.access_token,
        );
      }
    }
  };

  const connectionEmergencyCta =
    showConnectionResetCta &&
    blockingSpinnerActive &&
    !tenantAnchorId &&
    !readTenantAnchorFromStorage() ? (
      <button
        type="button"
        onClick={() => void performEmergencyClientReset()}
        className="relative z-20 mt-10 w-[min(96vw,28rem)] px-6 py-5 rounded-2xl bg-red-600 text-white text-sm sm:text-base font-black uppercase tracking-wide text-center shadow-xl border border-red-400/40 active:scale-[0.98] transition-transform"
      >
        ERRO DE CONEXÃO: CLIQUE AQUI PARA RESETAR
      </button>
    ) : null;

  if (sessionExpiredState) {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center p-6 relative overflow-hidden">
        <AuthScreenBackground variant="dark" className="fixed inset-0" />
        <div className="relative z-10 max-w-md w-full bg-card border border-white/10 rounded-[32px] p-8 text-center space-y-6">
          <ShieldAlert className="w-14 h-14 text-red-500 mx-auto" />
          <h2 className="text-xl font-black text-white tracking-tight">
            Sessão expirada
          </h2>
          <p className="text-sm text-gray-400 font-medium">
            Sua sessão não pôde ser recuperada com segurança. Faça login
            novamente para continuar.
          </p>
          <button
            type="button"
            onClick={() => {
              window.location.href = ROUTES.login;
            }}
            className="w-full py-4 bg-primary text-black font-black rounded-2xl hover:opacity-95 transition-opacity"
          >
            Fazer Login Novamente
          </button>
        </div>
      </div>
    );
  }

  if (
    (isInitializing || loading) &&
    (!session?.user || blockingSpinnerActive)
  ) {
    return (
      <div className="min-h-screen bg-black flex flex-col items-center justify-center relative overflow-hidden px-4">
        <AuthScreenBackground className="fixed inset-0" />
        <Loader2 className="w-12 h-12 text-primary animate-spin relative z-10" />
        {connectionEmergencyCta}
      </div>
    );
  }

  if (!session) {
    return (
      <div className="min-h-screen bg-[#0a0a0a] flex items-center justify-center">
        <AuthScreenBackground className="fixed inset-0 opacity-30" />
        <Loader2 className="relative z-10 h-10 w-10 animate-spin text-primary" />
      </div>
    );
  }

  if (['checking','error','revoked'].includes(moduleAccess.state)) {
    return <div className="min-h-screen bg-black flex flex-col items-center justify-center p-6 text-center gap-5 text-white">
      <AuthScreenBackground className="fixed inset-0"/>
      <div className="relative z-10 max-w-md space-y-5">
        {moduleAccess.state==='checking'?<Loader2 className="w-10 h-10 animate-spin text-primary mx-auto"/>:<ShieldAlert className="w-10 h-10 text-amber-500 mx-auto"/>}
        <h2 className="text-xl font-bold">{moduleAccess.state==='checking'?'Verificando o acesso à sua casa':'Não foi possível confirmar seu acesso'}</h2>
        <p className="text-gray-400">{moduleAccess.state==='checking'?'Aguarde a confirmação da sua conta e assinatura.':'Confira sua conexão e tente novamente. Seus dados continuam guardados.'}</p>
        {moduleAccess.state!=='checking'&&<button className="bg-primary text-black rounded-xl px-6 py-3 font-bold" onClick={moduleAccess.retry}>Tentar novamente</button>}
        <button className="block mx-auto text-gray-300" onClick={()=>void performFastLogout()}>Sair da conta</button>
      </div>
    </div>;
  }

  if (isDeleted || moduleAccess.state==='deleted') {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center p-6 relative overflow-hidden">
        <AuthScreenBackground className="fixed inset-0" />
        <div className="max-w-md w-full bg-card border border-white/5 p-12 rounded-[40px] text-center space-y-6 relative z-10">
          <div className="w-20 h-20 bg-red-500/10 rounded-3xl flex items-center justify-center mx-auto">
            <ShieldAlert className="w-10 h-10 text-red-500" />
          </div>
          <h2 className="text-3xl font-black text-white tracking-tighter">
            CONTA EXCLUÍDA
          </h2>
          <p className="text-gray-400 font-medium">
            Esta conta foi removida do sistema. Entre em contato com o suporte
            para mais informações.
          </p>
          <button
            onClick={() => performFastLogout()}
            className="w-full py-4 bg-white/5 hover:bg-white/10 text-white font-bold rounded-2xl transition-all"
          >
            VOLTAR AO LOGIN
          </button>
        </div>
      </div>
    );
  }

  if (isBlocked || moduleAccess.state==='blocked') {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center p-6 relative overflow-hidden">
        <AuthScreenBackground className="fixed inset-0" />
        <div className="max-w-md w-full bg-card border border-white/5 p-12 rounded-[40px] text-center space-y-6 relative z-10">
          <div className="w-20 h-20 bg-amber-500/10 rounded-3xl flex items-center justify-center mx-auto">
            <ShieldAlert className="w-10 h-10 text-amber-500" />
          </div>
          <h2 className="text-3xl font-black text-white tracking-tighter">
            ACESSO SUSPENSO
          </h2>
          <p className="text-gray-400 font-medium">
            Seu acesso ao AxéCloud foi temporariamente suspenso por um
            administrador.
          </p>
          <button
            onClick={() => performFastLogout()}
            className="w-full py-4 bg-white/5 hover:bg-white/10 text-white font-bold rounded-2xl transition-all"
          >
            VOLTAR AO LOGIN
          </button>
        </div>
      </div>
    );
  }

  // Show lock screen if subscription is not active AND user is not admin
  // Admins and Children should always have access to the system
  if (moduleAccess.state==='subscription_expired') {
    return (
      <SubscriptionLock
        session={session}
        onAccessRestored={() => window.location.assign("/dashboard")}
        plan={tenantData?.plan}
        subscriptionStatus={tenantData?.status}
      />
    );
  }

  if (blockingSpinnerActive) {
    return (
      <div className="min-h-screen bg-[#0a0a0a] flex flex-col items-center justify-center relative overflow-hidden px-4">
        <AuthScreenBackground className="fixed inset-0" />
        <Loader2 className="w-12 h-12 text-primary animate-spin relative z-10" />
        <p className="relative z-10 mt-6 text-sm font-bold uppercase tracking-widest text-gray-400">
          Carregando Perfil...
        </p>
        {connectionEmergencyCta}
      </div>
    );
  }

  if (!effectiveTenantId) {
    if (tenantRecoveryFailed) {
      return (
        <div className="min-h-screen bg-black flex flex-col items-center justify-center p-6 relative overflow-hidden">
          <AuthScreenBackground className="fixed inset-0" />
          <div className="relative z-10 max-w-md w-full bg-card border border-white/10 rounded-[32px] p-8 text-center space-y-6">
            <ShieldAlert className="w-14 h-14 text-amber-500 mx-auto" />
            <h2 className="text-xl font-black text-white tracking-tight">
              Não foi possível carregar o terreiro
            </h2>
            <p className="text-sm text-gray-400 font-medium">
              A sessão existe, mas os dados do terreiro não foram recuperados.
              Tente recarregar ou saia e entre de novo.
            </p>
            <div className="flex flex-col gap-3">
              <button
                type="button"
                onClick={() => {
                  setTenantRecoveryFailed(false);
                  setLoading(true);
                  void loadAllTenantData(
                    session.user.id,
                    session.user.email,
                    session.user.user_metadata?.role,
                    session.access_token,
                  );
                }}
                className="w-full py-4 bg-primary text-black font-black rounded-2xl hover:opacity-95 transition-opacity"
              >
                Tentar novamente
              </button>
              <button
                type="button"
                onClick={() => void performFastLogout()}
                className="w-full py-4 bg-white/5 hover:bg-white/10 text-white font-bold rounded-2xl transition-all"
              >
                Sair
              </button>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="min-h-screen bg-[#0a0a0a] flex flex-col items-center justify-center relative overflow-hidden px-4">
        <AuthScreenBackground className="fixed inset-0" />
        <Loader2 className="w-12 h-12 text-primary animate-spin relative z-10" />
        {connectionEmergencyCta}
      </div>
    );
  }

  const navigateToTab = (tab: string) => {
    const requestedTab = tab === "atendimentos" ? "consulentes" : tab;
    const nextTab =
      userRole === "filho" ? normalizeFilhoTab(requestedTab) : requestedTab;
    if (nextTab === activeTab) return;
    setActiveTab(nextTab);
  };
  const renderView = () => (
    <AppViewRouter
      activeTab={activeTab}
      isAdminGlobal={isAdminGlobal}
      isSessionReady={isSessionReady}
      navigateToTab={navigateToTab}
      refreshAllData={refreshAllData}
      selectedChildId={selectedChildId}
      session={session}
      setSelectedChildId={setSelectedChildId}
      systemVersion={SYSTEM_VERSION}
      tenantData={tenantData}
      userRole={userRole}
    />
  );

  const handleAcceptLegalTerms = async () => {
    const userId = session?.user?.id;
    if (!userId) return;
    setLegalTermsAccepting(true);
    try {
      const {
        data: { session: authSession },
      } = await supabase.auth.getSession();
      if (!authSession?.access_token) {
        throw new Error("Sessão expirada");
      }
      const response = await authFetch("/api/v1/legal/accept-terms", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authSession.access_token}`,
        },
        body: JSON.stringify({ version: CURRENT_LEGAL_TERMS_VERSION }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(
          payload?.error || "Não foi possível registrar o aceite",
        );
      }
      writeLocalLegalAcceptance(userId);
      setLegalTermsAccepted(true);
    } catch (err) {
      console.warn("[legal] Falha ao persistir aceite no servidor:", err);
      // Cache local + preservação no logout evitam reexibir o modal na mesma conta/dispositivo.
      writeLocalLegalAcceptance(userId);
      setLegalTermsAccepted(true);
    } finally {
      setLegalTermsAccepting(false);
    }
  };

  const showLegalTermsModal =
    !blockingSpinnerActive &&
    !!effectiveTenantId &&
    userRole === "admin" &&
    legalTermsAccepted === false;

  return (
    <AppShellRenderer
      activeTab={activeTab}
      blockingSpinnerActive={blockingSpinnerActive}
      filhoFotoUrl={filhoFotoUrl}
      isAdminGlobal={isAdminGlobal}
      legalTermsAccepting={legalTermsAccepting}
      navigateToTab={navigateToTab}
      onAcceptLegalTerms={handleAcceptLegalTerms}
      permission={permission}
      pushLoading={pushLoading}
      selectedChildId={selectedChildId}
      session={session}
      setFilhoFotoUrl={setFilhoFotoUrl}
      showLegalTermsModal={showLegalTermsModal}
      subscribe={subscribe}
      tenantData={tenantData}
      userRole={userRole}
      view={renderView()}
    />
  );
}
