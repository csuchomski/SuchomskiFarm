import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../components/ui";
import {
  deleteMyAccount,
  restoreMyAccount,
  updateMyDetails,
  validateMyDetails,
  type CustomerProfile,
  type MyDetails,
} from "../lib/customer";
import { requestStoreAccess, type AccessStatus, type AskResult } from "../lib/store-access";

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

/**
 * In place of the shop until the farm lets them in (082). The first visit
 * asks — the customer does nothing but sign in — and from then on it says
 * where they stand. A login without a profile row tells the farm its name
 * first, since the farm can't approve someone it can't see.
 */
export function StoreAccessGate({
  farmId,
  farmName,
  status,
  userId,
  email,
  profile,
  farmPicker,
  onAsked,
  onCheckAgain,
  onProfileSaved,
  onSignOut,
}: {
  farmId: number;
  farmName: string | null;
  /** Undefined until they've asked this farm. */
  status: AccessStatus | undefined;
  userId: string;
  email: string | null;
  profile: CustomerProfile | null;
  /** The choice of farm, where there is one to make. */
  farmPicker?: ReactNode;
  onAsked: (result: AskResult) => void;
  onCheckAgain: () => Promise<void> | void;
  onProfileSaved: () => Promise<void> | void;
  onSignOut: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  // One ask per farm per visit. Asking twice is harmless, but a render loop
  // shouldn't be able to make it ask forever.
  const asked = useRef(new Set<number>());
  // The page's latest handler, so a re-render mid-ask can't drop the answer.
  const latestOnAsked = useRef(onAsked);
  useEffect(() => {
    latestOnAsked.current = onAsked;
  });

  // Asked on a first visit, and again on each visit while they wait: the farm
  // is emailed about them once (083), and a visit is when a missed email gets
  // another try. Never once they're approved or declined.
  useEffect(() => {
    if ((status !== undefined && status !== "pending") || !profile || asked.current.has(farmId)) return;
    asked.current.add(farmId);
    requestStoreAccess(farmId)
      .then((result) => latestOnAsked.current(result))
      .catch((err) => setError(errorText(err)));
  }, [farmId, status, profile]);

  const farm = farmName ?? "The farm";

  const checkAgain = async () => {
    setChecking(true);
    try {
      await onCheckAgain();
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="shop-account shop-account--deleted" role="region" aria-label="Your account">
      {farmPicker}
      {!profile ? (
        <>
          <div className="serif shop-hero__title">Tell us who you are</div>
          <p className="shop-account__danger-body">
            {farm} approves every new account before it can order. Add your name so they know who's asking.
          </p>
          <AccountDetailsForm userId={userId} email={email} profile={null} onSaved={onProfileSaved} onCancel={onSignOut} />
        </>
      ) : status === "declined" ? (
        <>
          <div className="serif shop-hero__title">Not approved</div>
          <p className="shop-account__danger-body">
            {farm} hasn't approved this account for its store. If you think that's a mistake, get in touch with them.
          </p>
        </>
      ) : (
        <>
          <div className="serif shop-hero__title">Thanks for signing up!</div>
          <p className="shop-account__danger-body">
            {farm} approves every new account before it can order. Once they've approved yours, the store opens
            here.
          </p>
          {status === "pending" && <p className="shop-account__danger-body">Check back soon.</p>}
        </>
      )}
      {error && <p className="shop-account__error">{error}</p>}
      {profile && (
        <div className="shop-subscribe__row">
          {status !== "declined" ? (
            <button type="button" className="shop-reserve-btn" onClick={() => void checkAgain()} disabled={checking}>
              {checking ? "Checking…" : "Check again"}
            </button>
          ) : (
            <span />
          )}
          <Button type="button" onClick={onSignOut}>
            Sign out
          </Button>
        </div>
      )}
    </div>
  );
}
