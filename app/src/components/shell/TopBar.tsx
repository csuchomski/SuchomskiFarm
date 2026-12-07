import { useWorkspace } from "../../lib/workspace";
import { signOut } from "../../lib/auth";
import "./topbar.css";
import { Wordmark } from "../ui";
import { GlobalSearch } from "./GlobalSearch";

export function TopBar({
  searchPlaceholder = "Search everything",
  navOpen = false,
  onToggleNav,
}: {
  searchPlaceholder?: string;
  navOpen?: boolean;
  onToggleNav?: () => void;
}) {
  const { businesses, business, role, loading, setBusinessId } = useWorkspace();

  return (
    <header className="topbar">
      <div className="topbar__left">
        {onToggleNav && (
          <button
            className="topbar__menu"
            onClick={onToggleNav}
            aria-label={navOpen ? "Close menu" : "Open menu"}
            aria-expanded={navOpen}
          >
            {navOpen ? "✕" : "☰"}
          </button>
        )}
        <Wordmark className="topbar__wordmark" />
      </div>
      <div className="topbar__right">
        {/* Animals, customers, products and pages, as you type. On a phone
            it's a button that opens the box across the bar. */}
        <GlobalSearch placeholder={searchPlaceholder} />

        {loading ? (
          <span className="eyebrow">…</span>
        ) : businesses.length > 1 ? (
          <select
            className="topbar__business"
            value={business?.id ?? ""}
            onChange={(e) => setBusinessId(Number(e.target.value))}
            aria-label="Business"
          >
            {businesses.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        ) : (
          <span className="eyebrow topbar__farm">{business?.name ?? "No business"}</span>
        )}

        {role && <span className="eyebrow topbar__role">{role}</span>}

        <button className="topbar__signout eyebrow" onClick={() => void signOut()}>
          Sign out
        </button>
      </div>
    </header>
  );
}
