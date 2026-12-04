import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { authLanding, supabase } from "./supabase";
import type { AuthLanding } from "./auth-landing";

interface AuthState {
  session: Session | null;
  loading: boolean;
  /** Opened from a password-reset link: signed in, with a new password to
   *  choose before anything else. */
  recovering: boolean;
  /** Done choosing it — or chose not to. */
  finishRecovery: () => void;
  /** An emailed link that didn't work (expired, or used already). */
  linkProblem: Extract<AuthLanding, { kind: "link-error" }> | null;
}

const AuthContext = createContext<AuthState>({
  session: null,
  loading: true,
  recovering: false,
  finishRecovery: () => {},
  linkProblem: null,
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [recovering, setRecovering] = useState(authLanding?.kind === "recovery");
  const linkProblem = authLanding?.kind === "link-error" ? authLanding : null;

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((event, newSession) => {
      setSession(newSession);
      if (event === "PASSWORD_RECOVERY") setRecovering(true);
      if (event === "SIGNED_OUT") setRecovering(false);
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  return (
    <AuthContext.Provider
      value={{ session, loading, recovering, finishRecovery: () => setRecovering(false), linkProblem }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}

export async function signInWithPassword(email: string, password: string) {
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

/**
 * Email a link to choose a new password. It comes back to the page it was
 * asked for from — suchomskifarm.com/store/ or grazerbook.com — without the
 * #/route, which the link's own fragment would collide with. Supabase only
 * follows an address listed in its auth settings.
 *
 * Says nothing about whether the address has an account: Supabase answers the
 * same either way, so the form can't be used to find out who shops here.
 */
export async function sendPasswordReset(email: string) {
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
    redirectTo: window.location.origin + window.location.pathname,
  });
  if (error) throw error;
}

/** Set the signed-in account's password — after a reset link, the only way in. */
export async function setNewPassword(password: string) {
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw error;
}

export async function signOut() {
  await supabase.auth.signOut();
}
