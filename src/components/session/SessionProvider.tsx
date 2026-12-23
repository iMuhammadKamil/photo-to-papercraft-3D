"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { api } from "@/lib/api-client";

export interface SessionUser {
  id: string;
  email: string;
  name: string | null;
  role: "USER" | "ADMIN";
}

export interface UserQuotaSnapshot {
  yearMonth: string;
  monthlyLimit: number;
  monthlyUsed: number;
  monthlyRemaining: number;
  maxSavedProjects: number;
  savedProjectsCount: number;
  savedProjectsRemaining: number;
}

type MeResponse = {
  authenticated: boolean;
  identity: "user" | "guest" | "anonymous";
  user?: SessionUser & { themePreference?: string };
  quota?: UserQuotaSnapshot;
  storageUsedBytes?: number;
  guest?: { id: string; demoGenerationsRemaining: number };
};

type SessionStatus = "loading" | "user" | "guest" | "anonymous";

interface SessionContextValue {
  status: SessionStatus;
  user: SessionUser | null;
  quota: UserQuotaSnapshot | null;
  storageUsedBytes: number;
  guestRemaining: number | null;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue>({
  status: "loading",
  user: null,
  quota: null,
  storageUsedBytes: 0,
  guestRemaining: null,
  refresh: async () => undefined,
  logout: async () => undefined,
});

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<{
    status: SessionStatus;
    user: SessionUser | null;
    quota: UserQuotaSnapshot | null;
    storageUsedBytes: number;
    guestRemaining: number | null;
  }>({
    status: "loading",
    user: null,
    quota: null,
    storageUsedBytes: 0,
    guestRemaining: null,
  });

  const refresh = useCallback(async () => {
    // Yield before writing state so mount effects never set state synchronously.
    await Promise.resolve();
    try {
      const me = await api.get<MeResponse>("/api/auth/me");
      if (me.identity === "user" && me.user) {
        setState({
          status: "user",
          user: {
            id: me.user.id,
            email: me.user.email,
            name: me.user.name,
            role: me.user.role,
          },
          quota: me.quota ?? null,
          storageUsedBytes: me.storageUsedBytes ?? 0,
          guestRemaining: null,
        });
      } else if (me.identity === "guest" && me.guest) {
        setState({
          status: "guest",
          user: null,
          quota: null,
          storageUsedBytes: 0,
          guestRemaining: me.guest.demoGenerationsRemaining,
        });
      } else {
        setState({
          status: "anonymous",
          user: null,
          quota: null,
          storageUsedBytes: 0,
          guestRemaining: null,
        });
      }
    } catch {
      setState({
        status: "anonymous",
        user: null,
        quota: null,
        storageUsedBytes: 0,
        guestRemaining: null,
      });
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async session bootstrap fetch
    void refresh();
  }, [refresh]);

  const logout = useCallback(async () => {
    await api.post("/api/auth/logout").catch(() => undefined);
    await refresh();
  }, [refresh]);

  const value = useMemo(
    () => ({ ...state, refresh, logout }),
    [state, refresh, logout]
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  return useContext(SessionContext);
}
