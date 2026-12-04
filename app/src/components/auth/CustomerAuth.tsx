import { useState } from "react";
import { CustomerShell } from "../shell/CustomerShell";
import { sendPasswordReset, signInWithPassword, useAuth } from "../../lib/auth";
import { signUpCustomer } from "../../lib/customer";
import "./sign-in.css";

/**
 * Sign-in and sign-up for the storefront. Separate from the staff SignIn
 * because a customer's first visit is a sign-up, and because it lives inside
 * the customer shell rather than the ops one.
 */
export function CustomerAuth() {
  // A reset link that didn't work lands here: open on asking for a new one,
  // and say why.
  const { linkProblem } = useAuth();
  const [mode, setMode] = useState<"in" | "up" | "reset">(linkProblem ? "reset" : "in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(
    linkProblem
      ? linkProblem.expired
        ? "That link has expired or was already used. Send yourself a new one."
        : `That link didn't work: ${linkProblem.message}`
      : null,
  );
  const [notice, setNotice] = useState<string | null>(null);

  const goTo = (next: "in" | "up" | "reset") => {
    setMode(next);
    setError(null);
    setNotice(null);
  };
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      if (mode === "in") {
        await signInWithPassword(email, password);
      } else if (mode === "reset") {
        await sendPasswordReset(email);
        // The same words whether or not there's an account: the form says
        // nothing about who shops here.
        setMode("in");
        setNotice(
          `If there's an account for ${email.trim()}, a link to choose a new password is on its way. ` +
            "It can take a few minutes — check your spam folder too.",
        );
      } else {
        const { needsConfirmation } = await signUpCustomer({ email, password, firstName, lastName, phone });
        if (needsConfirmation) {
          setNotice("Check your email to confirm the account, then sign in.");
          setMode("in");
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <CustomerShell activeTab="Account">
      <div style={{ padding: "24px 16px" }}>
        <div className="serif" style={{ fontSize: 34, marginBottom: 4 }}>
          {mode === "in" ? "Welcome back" : mode === "up" ? "Set up an account" : "Reset your password"}
        </div>
        <p style={{ fontSize: 15, color: "var(--ink-muted)", marginBottom: 24 }} className="text-wrap-pretty">
          {mode === "in"
            ? "Sign in to reserve what you want and see your pickups."
            : mode === "up"
              ? "So we know who's collecting, and can let you know when something's ready."
              : "Enter the email you signed up with and we'll send you a link to choose a new password."}
        </p>

        <form onSubmit={submit}>
          {mode === "up" && (
            <>
              <Field label="First name" value={firstName} onChange={setFirstName} required autoComplete="given-name" />
              <Field label="Last name" value={lastName} onChange={setLastName} required autoComplete="family-name" />
              <Field label="Phone" value={phone} onChange={setPhone} type="tel" autoComplete="tel" />
            </>
          )}
          <Field label="Email" value={email} onChange={setEmail} type="email" required autoComplete="email" />
          {mode !== "reset" && (
            <Field
              label="Password"
              value={password}
              onChange={setPassword}
              type="password"
              required
              autoComplete={mode === "in" ? "current-password" : "new-password"}
            />
          )}
          {mode === "in" && (
            <button type="button" className="customer-auth__forgot" onClick={() => goTo("reset")}>
              Forgot your password?
            </button>
          )}

          {error && (
            <p style={{ color: "var(--red)", fontSize: 13, marginTop: 12 }} role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p style={{ color: "var(--herd-green)", fontSize: 13, marginTop: 12 }} role="status">
              {notice}
            </p>
          )}

          <button className="shop-reserve-btn" type="submit" disabled={busy} style={{ width: "100%", marginTop: 24 }}>
            {busy ? "One moment…" : mode === "in" ? "Sign in" : mode === "up" ? "Create account" : "Send reset link"}
          </button>
        </form>

        <button
          type="button"
          onClick={() => goTo(mode === "in" ? "up" : "in")}
          style={{
            background: "none",
            border: "none",
            color: "var(--herd-green)",
            fontSize: 13,
            marginTop: 16,
            padding: 0,
          }}
        >
          {mode === "in"
            ? "First time here? Set up an account →"
            : mode === "up"
              ? "Already have an account? Sign in →"
              : "← Back to sign in"}
        </button>
      </div>
    </CustomerShell>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  required,
  autoComplete,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  required?: boolean;
  autoComplete?: string;
}) {
  const id = `f-${label.toLowerCase().replace(/\s+/g, "-")}`;
  return (
    <div style={{ marginBottom: 12 }}>
      <label className="eyebrow" htmlFor={id} style={{ display: "block", marginBottom: 6 }}>
        {label}
      </label>
      <input
        id={id}
        className="sign-in-field"
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required={required}
        autoComplete={autoComplete}
      />
    </div>
  );
}
