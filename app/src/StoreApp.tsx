import { HashRouter, Route, Routes } from "react-router-dom";
import CustomerStore from "./routes/CustomerStore";
import { AuthProvider } from "./lib/auth";
import { RecoveryGate } from "./components/auth/NewPassword";

/**
 * The farm store on its own, for its own domain.
 *
 * The same code as grazerbook.com, built a second time with VITE_STORE_ONLY
 * (`npm run build:store`) and published to a second GitHub Pages site —
 * Pages gives a site one custom domain, and grazerbook.com has this one's.
 * See docs/store-site.md.
 *
 * Every address on this build is the store: a customer can't wander into the
 * farm's pages, or be shown Grazerbook's sign-in, from the store's own
 * domain. There is no workspace here either — a customer is a member of no
 * farm, and CustomerStore already reads the workspace as optional.
 */
export default function StoreApp() {
  return (
    <AuthProvider>
      {/* A password-reset link opens on choosing the new password. */}
      <RecoveryGate>
        <HashRouter>
          <Routes>
            <Route path="*" element={<CustomerStore />} />
          </Routes>
        </HashRouter>
      </RecoveryGate>
    </AuthProvider>
  );
}
