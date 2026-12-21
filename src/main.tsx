import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { reportProtocolVersion } from "./gateway/computer.ts";
import { App } from "./ui/App.tsx";
import { ErrorBoundary } from "./ui/ErrorBoundary.tsx";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("The page is missing its #root element.");
createRoot(root).render(<StrictMode><ErrorBoundary><App /></ErrorBoundary></StrictMode>);

reportProtocolVersion();

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register("/sw.js").catch((error: unknown) => console.error("Service worker registration failed; the app still works online.", error));
}
