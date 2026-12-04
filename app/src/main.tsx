import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/global.css";
import App from "./App.tsx";
import StoreApp from "./StoreApp.tsx";

// The farm store's own site is this app built with VITE_STORE_ONLY — see
// StoreApp.tsx. The flag is fixed at build time, so each build carries one
// of the two and never decides at run time.
const storeOnly = import.meta.env.VITE_STORE_ONLY === "true";

createRoot(document.getElementById("root")!).render(
  <StrictMode>{storeOnly ? <StoreApp /> : <App />}</StrictMode>,
);
