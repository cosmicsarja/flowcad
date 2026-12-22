import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

export type AuthModalMode = "signin" | "signup" | "forgot" | "update-password";

export interface UserProfile {
  id: string;
  email: string | null;
  full_name: string | null;
  avatar_url: string | null;
  generations_this_month: number;
  month_reset_at: string;
}

interface AuthResult {
  error: string | null;
  needsEmailConfirmation?: boolean;
}

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: UserProfile | null;
  loading: boolean;
  isRecovery: boolean;
  modalOpen: boolean;
  modalMode: AuthModalMode;
  openAuthModal: (mode?: AuthModalMode) => void;
  closeAuthModal: () => void;
  setModalMode: (mode: AuthModalMode) => void;
  signIn: (email: string, password: string) => Promise<AuthResult>;
  signUp: (email: string, password: string, fullName: string) => Promise<AuthResult>;
  signOut: () => Promise<void>;
  requestPasswordReset: (email: string) => Promise<AuthResult>;
  updatePassword: (newPassword: string) => Promise<AuthResult>;
  resendConfirmation: (email: string) => Promise<AuthResult>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function friendlyAuthError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes("invalid login credentials")) {
    return "Incorrect email or password. Please try again.";
  }
  if (lower.includes("email not confirmed")) {
    return "Please verify your email address before signing in. Check your inbox or resend the confirmation link.";
  }
  if (lower.includes("user already registered")) {
    return "An account with this email already exists. Try signing in instead.";
  }
  if (lower.includes("password should be at least")) {
    return "Password must be at least 6 characters long.";
  }
  if (lower.includes("rate limit") || lower.includes("too many requests")) {
    return "Too many attempts. Please wait a minute and try again.";
  }
  if (lower.includes("unable to validate email")) {
    return "Please enter a valid email address.";
  }
  if (lower.includes("missing supabase environment variable")) {
    return "Authentication is not configured on this deployment (set VITE_SUPABASE_URL in Vercel Environment Variables).";
  }
  return message;
}

function getRedirectOrigin(): string {
  if (typeof window !== "undefined") return window.location.origin;
  return "";
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [isRecovery, setIsRecovery] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<AuthModalMode>("signin");

  const user = session?.user ?? null;

  const fetchProfile = useCallback(async (u: User | null) => {
    if (!u) {
      setProfile(null);
      return;
    }
    try {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, email, full_name, avatar_url, generations_this_month, month_reset_at")
        .eq("id", u.id)
        .maybeSingle();

      if (error) {
        console.warn("[auth] Failed to load profile:", error.message);
        return;
      }

      if (data) {
        setProfile(data);
        return;
      }

      // First sign-in after confirmation: ensure a profile row exists
      const fallbackName =
        typeof u.user_metadata?.["full_name"] === "string"
          ? u.user_metadata["full_name"]
          : (u.email?.split("@")[0] ?? "Engineer");

      const { data: created } = await supabase
        .from("profiles")
        .upsert(
          {
            id: u.id,
            email: u.email ?? null,
            full_name: fallbackName,
          },
          { onConflict: "id" },
        )
        .select("id, email, full_name, avatar_url, generations_this_month, month_reset_at")
        .maybeSingle();

      if (created) setProfile(created);
    } catch (err) {
      console.warn("[auth] Profile sync skipped:", err);
    }
  }, []);

  useEffect(() => {
    let active = true;
    let subscription: { unsubscribe: () => void } | null = null;

    try {
      const { data } = supabase.auth.onAuthStateChange((event, nextSession) => {
        if (!active) return;
        setSession(nextSession);
        setLoading(false);
        if (event === "PASSWORD_RECOVERY") {
          setIsRecovery(true);
        }
        if (event === "SIGNED_OUT") {
          setProfile(null);
          setIsRecovery(false);
          return;
        }
        // Defer profile query to avoid calling Supabase inside the auth state callback directly
        window.setTimeout(() => {
          if (active) void fetchProfile(nextSession?.user ?? null);
        }, 0);
      });
      subscription = data.subscription;

      void supabase.auth
        .getSession()
        .then(({ data: sessionData }) => {
          if (!active) return;
          setSession(sessionData.session);
          setLoading(false);
          void fetchProfile(sessionData.session?.user ?? null);
        })
        .catch(() => {
          if (active) setLoading(false);
        });
    } catch (err) {
      console.warn(
        "[auth] Supabase unavailable — continuing without auth:",
        err instanceof Error ? err.message : err,
      );
      if (active) setLoading(false);
    }

    return () => {
      active = false;
      subscription?.unsubscribe();
    };
  }, [fetchProfile]);

  const openAuthModal = useCallback((mode: AuthModalMode = "signin") => {
    setModalMode(mode);
    setModalOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    setModalOpen(false);
  }, []);

  const signIn = useCallback(async (email: string, password: string): Promise<AuthResult> => {
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) return { error: friendlyAuthError(error.message) };
      return { error: null };
    } catch (err) {
      return { error: friendlyAuthError(err instanceof Error ? err.message : String(err)) };
    }
  }, []);

  const signUp = useCallback(
    async (email: string, password: string, fullName: string): Promise<AuthResult> => {
      try {
        const origin = getRedirectOrigin();
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            ...(origin ? { emailRedirectTo: `${origin}/` } : {}),
            data: {
              full_name: fullName.trim(),
            },
          },
        });
        if (error) return { error: friendlyAuthError(error.message) };

        // When email confirmation is enabled, session is null until the user clicks the link
        const needsEmailConfirmation = !data.session;
        if (data.session?.user) {
          await fetchProfile(data.session.user);
        }
        return { error: null, needsEmailConfirmation };
      } catch (err) {
        return { error: friendlyAuthError(err instanceof Error ? err.message : String(err)) };
      }
    },
    [fetchProfile],
  );

  const signOut = useCallback(async () => {
    try {
      await supabase.auth.signOut();
    } catch {
      // Clear local session state even if Supabase isn't configured
    }
    setSession(null);
    setProfile(null);
    setIsRecovery(false);
  }, []);

  const requestPasswordReset = useCallback(async (email: string): Promise<AuthResult> => {
    try {
      const origin = getRedirectOrigin();
      const { error } = await supabase.auth.resetPasswordForEmail(
        email.trim(),
        origin ? { redirectTo: `${origin}/reset-password` } : undefined,
      );
      if (error) return { error: friendlyAuthError(error.message) };
      return { error: null };
    } catch (err) {
      return { error: friendlyAuthError(err instanceof Error ? err.message : String(err)) };
    }
  }, []);

  const updatePassword = useCallback(async (newPassword: string): Promise<AuthResult> => {
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) return { error: friendlyAuthError(error.message) };
      setIsRecovery(false);
      return { error: null };
    } catch (err) {
      return { error: friendlyAuthError(err instanceof Error ? err.message : String(err)) };
    }
  }, []);

  const resendConfirmation = useCallback(async (email: string): Promise<AuthResult> => {
    try {
      const origin = getRedirectOrigin();
      const { error } = await supabase.auth.resend({
        type: "signup",
        email: email.trim(),
        ...(origin ? { options: { emailRedirectTo: `${origin}/` } } : {}),
      });
      if (error) return { error: friendlyAuthError(error.message) };
      return { error: null };
    } catch (err) {
      return { error: friendlyAuthError(err instanceof Error ? err.message : String(err)) };
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    await fetchProfile(session?.user ?? null);
  }, [fetchProfile, session]);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user,
      profile,
      loading,
      isRecovery,
      modalOpen,
      modalMode,
      openAuthModal,
      closeAuthModal,
      setModalMode,
      signIn,
      signUp,
      signOut,
      requestPasswordReset,
      updatePassword,
      resendConfirmation,
      refreshProfile,
    }),
    [
      session,
      user,
      profile,
      loading,
      isRecovery,
      modalOpen,
      modalMode,
      openAuthModal,
      closeAuthModal,
      signIn,
      signUp,
      signOut,
      requestPasswordReset,
      updatePassword,
      resendConfirmation,
      refreshProfile,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside <AuthProvider>");
  }
  return ctx;
}
