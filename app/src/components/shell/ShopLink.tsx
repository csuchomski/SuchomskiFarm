import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { storeSiteFor } from "../../lib/store-sites";
import { useWorkspace } from "../../lib/workspace";

/**
 * A link to the farm store — the farm's own site when it has one (see
 * lib/store-sites.ts), otherwise the store inside Grazerbook. Its own site
 * opens in a new tab, so the farmer keeps their place here.
 */
export function ShopLink({ children, className }: { children: ReactNode; className?: string }) {
  const { business } = useWorkspace();
  const site = storeSiteFor(business?.id);
  return site ? (
    <a href={site} className={className} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ) : (
    <Link to="/shop" className={className}>
      {children}
    </Link>
  );
}
