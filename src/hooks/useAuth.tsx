// ============================================================================
// AUTHENTICATION — Supabase Auth (live) or sample accounts (demo)
// ----------------------------------------------------------------------------
// • Sign-in with e-mail + password. Staff are invited by the owner; the invite
//   e-mail verifies the address and lets them set their own password.
// • Role and active status come from the `profiles` table — never from the
//   browser — so a user cannot give themselves more access.
// ============================================================================
import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { db } from '@/services/database';
import { supabase, LIVE } from '@/services/supabase';
import { ROLE_PERMISSIONS, type User, type UserRole, type LoginCredentials, type Permission } from '@/types';

export type PasswordMode = null | 'invite' | 'recovery';

interface AuthContextType {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  passwordMode: PasswordMode;
  login: (credentials: LoginCredentials) => Promise<boolean>;
  logout: () => void;
  finishPasswordSetup: (password: string) => Promise<void>;
  hasRole: (roles: UserRole[]) => boolean;
  hasPermission: (permission: Permission) => boolean;
  canDelete: () => boolean;
}

const AuthContext = createContext<AuthContextType>({
  user: null, isAuthenticated: false, isLoading: true, passwordMode: null,
  login: async () => false, logout: () => {}, finishPasswordSetup: async () => {},
  hasRole: () => false, hasPermission: () => false, canDelete: () => false,
});

function detectPasswordMode(): PasswordMode {
  if (typeof window === 'undefined') return null;
  const h = window.location.hash + window.location.search;
  if (/type=invite|invite=1/.test(h)) return 'invite';
  if (/type=recovery|reset=1/.test(h)) return 'recovery';
  return null;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [passwordMode, setPasswordMode] = useState<PasswordMode>(detectPasswordMode());

  const refresh = useCallback(async () => {
    const u = await db.getSessionUser();
    db.setSessionUserCache(u);
    setUser(u as User | null);
    return u;
  }, []);

  useEffect(() => {
    let unsub: (() => void) | undefined;
    refresh().finally(() => setIsLoading(false));
    if (LIVE && supabase) {
      const { data } = supabase.auth.onAuthStateChange((event) => {
        if (event === 'PASSWORD_RECOVERY') setPasswordMode('recovery');
        if (event === 'SIGNED_OUT') { db.setSessionUserCache(null); setUser(null); }
        if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') { setTimeout(refresh, 0); }
      });
      unsub = () => data.subscription.unsubscribe();
    }
    return () => unsub?.();
  }, [refresh]);

  const login = useCallback(async (credentials: LoginCredentials): Promise<boolean> => {
    const result = await db.login(credentials);   // throws a readable error on failure
    db.setSessionUserCache(result);
    setUser(result as User);
    return true;
  }, []);

  const logout = useCallback(() => {
    db.logout();
    db.setSessionUserCache(null);
    setUser(null);
  }, []);

  const finishPasswordSetup = useCallback(async (password: string) => {
    await db.setNewPassword(password);
    setPasswordMode(null);
    window.history.replaceState(null, '', window.location.pathname.replace(/\/login.*/, '/dashboard'));
    await refresh();
  }, [refresh]);

  const hasRole = useCallback((roles: UserRole[]) => (user ? roles.includes(user.role) : false), [user]);
  const hasPermission = useCallback((permission: Permission) => (user ? (ROLE_PERMISSIONS[user.role] || []).includes(permission) : false), [user]);
  const canDelete = useCallback(() => user?.role === 'owner', [user]);

  return (
    <AuthContext.Provider value={{ user, isAuthenticated: !!user, isLoading, passwordMode, login, logout, finishPasswordSetup, hasRole, hasPermission, canDelete }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
