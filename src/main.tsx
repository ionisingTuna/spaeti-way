import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

createRoot(document.getElementById("root")!).render(<App />);

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  void navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}offline-worker.js`, { updateViaCache: "none" })
    .catch(() => { /* The compass still works online when browser storage is unavailable. */ });
}
