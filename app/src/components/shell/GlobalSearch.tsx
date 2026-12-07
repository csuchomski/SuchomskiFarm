import { useEffect, useId, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useWorkspace } from "../../lib/workspace";
import { KIND_LABEL, loadSearchItems, searchItems, type SearchItem } from "../../lib/global-search";

/**
 * The search box in the top bar. Type, and animals, customers, products and
 * pages that match appear under it; arrow keys and Enter, or a click, open
 * one. "/" anywhere jumps to it. On a phone it's a button that opens the box
 * across the top bar.
 *
 * What it can find is read the first time it's used, and again when the
 * business changes, not on every page.
 */
export function GlobalSearch({ placeholder }: { placeholder: string }) {
  const { farmId, business, modules, role } = useWorkspace();
  const businessId = business?.id ?? null;
  const navigate = useNavigate();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  // On a phone the box is hidden until the search button opens it.
  const [openOnPhone, setOpenOnPhone] = useState(false);
  const [items, setItems] = useState<SearchItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const loadedFor = useRef<string | null>(null);

  // A different business is a different set of animals and customers.
  const scope = `${businessId ?? ""}|${farmId ?? ""}|${modules.join(",")}|${role ?? ""}`;
  useEffect(() => {
    setItems(null);
    loadedFor.current = null;
  }, [scope]);

  const ensureLoaded = () => {
    if (loadedFor.current === scope) return;
    loadedFor.current = scope;
    setLoading(true);
    loadSearchItems({ farmId, businessId, modules, isOwner: role === "owner" })
      .then((loaded) => {
        if (loadedFor.current === scope) setItems(loaded);
      })
      .finally(() => setLoading(false));
  };

  // "/" anywhere that isn't already a field jumps to the box.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      e.preventDefault();
      setOpenOnPhone(true);
      inputRef.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (openOnPhone) inputRef.current?.focus();
  }, [openOnPhone]);

  const results = items && query.trim() ? searchItems(items, query) : [];
  const showList = focused && query.trim() !== "";

  const close = () => {
    setQuery("");
    setActive(0);
    setOpenOnPhone(false);
    inputRef.current?.blur();
  };

  const choose = (item: SearchItem) => {
    close();
    navigate(item.to);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (results.length ? (i + 1) % results.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (results.length ? (i - 1 + results.length) % results.length : 0));
    } else if (e.key === "Enter") {
      const item = results[Math.min(active, results.length - 1)];
      if (item) {
        e.preventDefault();
        choose(item);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  };

  const optionId = (i: number) => `${listId}-option-${i}`;

  return (
    <>
      <button
        type="button"
        className="topbar__search-toggle"
        aria-label="Search"
        aria-expanded={openOnPhone}
        onClick={() => setOpenOnPhone(true)}
      >
        <span className="mono" aria-hidden="true">
          ⌕
        </span>
      </button>
      <div className={`topbar__search ${openOnPhone ? "topbar__search--open" : ""}`} role="search">
        <span className="mono topbar__search-icon" aria-hidden="true">
          ⌕
        </span>
        <input
          ref={inputRef}
          className="topbar__search-input"
          type="search"
          placeholder={placeholder}
          aria-label="Search Grazerbook"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && results.length ? optionId(Math.min(active, results.length - 1)) : undefined}
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            ensureLoaded();
          }}
          onFocus={() => {
            setFocused(true);
            ensureLoaded();
          }}
          onBlur={() => {
            setFocused(false);
            // Tapping away on a phone puts the button back.
            if (!query.trim()) setOpenOnPhone(false);
          }}
          onKeyDown={onKeyDown}
        />
        {openOnPhone && (
          <button type="button" className="topbar__search-close" aria-label="Close search" onClick={close}>
            ✕
          </button>
        )}
        {showList && (
          <div className="topbar__results">
            {loading && !items ? (
              <p className="topbar__results-note">Searching…</p>
            ) : results.length === 0 ? (
              <p className="topbar__results-note">Nothing matches “{query.trim()}”.</p>
            ) : null}
            <ul id={listId} role="listbox" aria-label="Search results" className="topbar__results-list">
              {results.map((item, i) => (
                <li
                  key={`${item.kind}-${item.to}`}
                  id={optionId(i)}
                  role="option"
                  aria-selected={i === Math.min(active, results.length - 1)}
                  className={`topbar__result ${i === Math.min(active, results.length - 1) ? "topbar__result--active" : ""}`}
                  // Before the input's blur, so the click lands.
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => choose(item)}
                >
                  <span className="topbar__result-text">
                    <span className="topbar__result-label">{item.label}</span>
                    {item.detail && <span className="topbar__result-detail">{item.detail}</span>}
                  </span>
                  <span className="eyebrow topbar__result-kind">{KIND_LABEL[item.kind]}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </>
  );
}
