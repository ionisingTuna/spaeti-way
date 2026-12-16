import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

createRoot(document.getElementById("root")!).render(<App />);

// Installable PWA. The worker never swaps versions mid-session:
// when an update is waiting, App shows a prompt and only then
// tells the worker to activate (see public/sw.js).
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`, { updateViaCache: "none" })
      .then((registration) => {
        const announce = (worker: ServiceWorker) => {
          window.dispatchEvent(
            new CustomEvent("spaeti-way:update-ready", { detail: worker }),
          );
        };
        if (registration.waiting && navigator.serviceWorker.controller) {
          announce(registration.waiting);
        }
        registration.addEventListener("updatefound", () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener("statechange", () => {
            if (
              installing.state === "installed" &&
              navigator.serviceWorker.controller
            ) {
              announce(installing);
            }
          });
        });
      })
      .catch(() => {
        // Offline support is a bonus, never a blocker.
      });
  });
}

