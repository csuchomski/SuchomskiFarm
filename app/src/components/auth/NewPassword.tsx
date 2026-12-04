import { useState, type ReactNode } from "react";
import { CustomerShell } from "../shell/CustomerShell";
import { setNewPassword, useAuth } from "../../lib/auth";
import { MIN_PASSWORD, validateNewPassword } from "../../lib/auth-landing";
import "./sign-in.css";

/**
 * Whatever the page is, a password-reset link opens on this first. The link
 * has signed them in; choosing the new password is the reason they came.
 */
export function RecoveryGate({ children }: { children: ReactNode }) {
  const { recovering } = useAuth();
  return recovering ? <NewPassword /> : <>{children}</>;
}

/**
 * Choosing a new password, after following the emailed link. In the store's
 * look whichever site the link came back to: the person resetting is almost
 * always a customer.
 */
export function NewPassword() {
  const { finishRecovery } = useAuth();
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  // Only once they've typed in both, so the form doesn't open on a complaint.
  const problem = password !== "" && again !== "" ? validateNewPassword(password, again) : null;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const wrong = validateNewPassword(password, again);
    if (wrong) {
      setError(wrong);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await setNewPassword(password);
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const toStore = () => {
    finishRecovery();
    // On grazerbook.com the store is a route; on the store's own site every
    // route is the store. Either way, this is where they were going.
    window.location.hash = "#/shop";
  };

  return (
    <CustomerShell activeTab="Account">
      <div style={{ padding: "24px 16px" }}>
        {done ? (
          <>
            <div className="serif" style={{ fontSize: 34, marginBottom: 4 }}>
              Password changed
            </div>
            <p style={{ fontSize: 15, color: "var(--ink-muted)", marginBottom: 24 }} className="text-wrap-pretty">
              You're signed in. Use the new password next time.
            </p>
            <button className="shop-reserve-btn" type="button" onClick={toStore} style={{ width: "100%" }}>
              Go to the store
            </button>
          </>
        ) : (
          <>
            <div className="serif" style={{ fontSize: 34, marginBottom: 4 }}>
              Choose a new password
            </div>
            <p style={{ fontSize: 15, color: "var(--ink-muted)", marginBottom: 24 }} className="text-wrap-pretty">
              At least {MIN_PASSWORD} characters.
            </p>
            <form onSubmit={save}>
              <PasswordField label="New password" value={password} onChange={setPassword} />
              <PasswordField label="New password again" value={again} onChange={setAgain} />
              {(error ?? problem) && (
                <p style={{ color: "var(--red)", fontSize: 13, marginTop: 12 }} role="alert">
                  {error ?? problem}
                </p>
              )}
              <button
                className="shop-reserve-btn"
                type="submit"
                disabled={busy || problem !== null}
                style={{ width: "100%", marginTop: 24 }}
              >
                {busy ? "Saving…" : "Save new password"}
              </button>
            </form>
          </>
        )}
      </div>
    </CustomerShell>
  );
}

function PasswordField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const id = `np-${label.toLowerCase().replace(/\s+/g, "-")}`;
  return (
    <div style={{ marginBottom: 12 }}>
      <label className="eyebrow" htmlFor={id} style={{ display: "block", marginBottom: 6 }}>
        {label}
      </label>
      <input
        id={id}
        className="sign-in-field"
        type="password"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required
        minLength={MIN_PASSWORD}
        autoComplete="new-password"
      />
    </div>
  );
}
