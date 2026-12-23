import React from "react";
import ReactDOM from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import App from "./App";
import { AuthGate } from "./components/app/AuthGate";
import "./styles.css";

registerSW({ immediate: true });
if ("caches" in window) void caches.delete("unraid-pwa-data").catch(() => {});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AuthGate>{(onLogout) => <App onLogout={onLogout} />}</AuthGate>
  </React.StrictMode>,
);
