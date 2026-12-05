import { useState } from "react";
import { Button } from "../components/ui";
import {
  deleteMyAccount,
  restoreMyAccount,
  updateMyDetails,
  validateMyDetails,
  type CustomerProfile,
  type MyDetails,
} from "../lib/customer";

/**
 * The customer's side of their account, on the shop's Account tab: changing
 * their name and phone, deleting the account, and the page a deleted account
 * signs in to. Deleting keeps everything (migration 080): it's a mark the
 * farm can see, and the customer can undo.
 */

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Name and phone, edited in place of the details they show. */
export function AccountDetailsForm({
  userId,
  email,
  profile,
  onSaved,
  onCancel,
}: {
  userId: string;
  /** Where the profile row has to be created, the address to put on it. */
  email: string | null;
  profile: CustomerProfile | null;
  onSaved: () => Promise<void> | void;
  onCancel: () => void;
}) {
  const [details, setDetails] = useState<MyDetails>({
    firstName: profile?.first_name ?? "",
    lastName: profile?.last_name ?? "",
    phone: profile?.phone ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problem = validateMyDetails(details);
  const set = (key: keyof MyDetails) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setDetails((d) => ({ ...d, [key]: e.target.value }));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (problem) return;
    setBusy(true);
    setError(null);
    try {
      await updateMyDetails(userId, email, details);
      await onSaved();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <form className="shop-account__form" onSubmit={save} aria-label="Your details">
      <div className="serif shop-account__name">Your details</div>
      <div className="shop-subscribe__row">
        <label className="shop-collect__field">
          <span className="eyebrow">First name</span>
          <input className="shop-qty-field shop-text-field" autoComplete="given-name" value={details.firstName} onChange={set("firstName")} />
        </label>
        <label className="shop-collect__field">
          <span className="eyebrow">Last name</span>
          <input className="shop-qty-field shop-text-field" autoComplete="family-name" value={details.lastName} onChange={set("lastName")} />
        </label>
      </div>
      <label className="shop-collect__field">
        <span className="eyebrow">Phone</span>
        <input
          className="shop-qty-field shop-text-field"
          type="tel"
          autoComplete="tel"
          inputMode="tel"
          value={details.phone}
          onChange={set("phone")}
        />
      </label>
      {(profile?.email || email) && (
        <p className="shop-subscribe__note shop-account__email-note">
          Signed in as {profile?.email || email}. That stays as it is.
        </p>
      )}
      {(problem || error) && <p className="shop-account__error">{error ?? problem}</p>}
      <div className="shop-subscribe__row">
        <button type="submit" className="shop-reserve-btn" disabled={busy || problem !== null}>
          {busy ? "Saving…" : "Save"}
        </button>
        <Button type="button" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** At the foot of the Account tab: a quiet link, then a confirmation that
 * says what deleting does before it does it. */
export function DeleteAccount({ jars, onDeleted }: { jars: number; onDeleted: () => Promise<void> | void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!asking) {
    return (
      <button type="button" className="shop-account__delete-link" onClick={() => setAsking(true)}>
        Delete my account
      </button>
    );
  }

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await deleteMyAccount();
      await onDeleted();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <div className="shop-account__danger" role="group" aria-label="Delete my account">
      <div className="serif shop-account__name">Delete your account?</div>
      <p className="shop-account__danger-body">
        Any reservations and weekly pickups you have will be cancelled, and you won't be able to order. The farm
        keeps its record of what you've bought. You can restore the account by signing in again.
      </p>
      {jars > 0 && (
        <p className="shop-account__danger-body">
          You still have {jars === 1 ? "one of our jars" : `${jars} of our jars`}. Please bring{" "}
          {jars === 1 ? "it" : "them"} back.
        </p>
      )}
      {error && <p className="shop-account__error">{error}</p>}
      <div className="shop-subscribe__row">
        <button type="button" className="shop-reserve-btn shop-reserve-btn--danger" onClick={() => void confirm()} disabled={busy}>
          {busy ? "Deleting…" : "Delete my account"}
        </button>
        <Button type="button" onClick={() => setAsking(false)} disabled={busy}>
          Keep it
        </Button>
      </div>
    </div>
  );
}

/** What a deleted account sees on signing in, in place of the shop. */
export function DeletedAccount({
  deletedAt,
  onRestored,
  onSignOut,
}: {
  deletedAt: string;
  onRestored: () => Promise<void> | void;
  onSignOut: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const when = new Date(deletedAt).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });

  const restore = async () => {
    setBusy(true);
    setError(null);
    try {
      await restoreMyAccount();
      await onRestored();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <div className="shop-account shop-account--deleted">
      <div className="serif shop-hero__title">Your account is deleted</div>
      <p className="shop-account__danger-body">
        You deleted it on {when}. Your reservations and weekly pickups were cancelled, and the farm keeps its record
        of what you've bought.
      </p>
      <p className="shop-account__danger-body">Changed your mind? Restore it and pick up where you left off.</p>
      {error && <p className="shop-account__error">{error}</p>}
      <div className="shop-subscribe__row">
        <button type="button" className="shop-reserve-btn" onClick={() => void restore()} disabled={busy}>
          {busy ? "Restoring…" : "Restore my account"}
        </button>
        <Button type="button" onClick={onSignOut} disabled={busy}>
          Sign out
        </Button>
      </div>
    </div>
  );
}
