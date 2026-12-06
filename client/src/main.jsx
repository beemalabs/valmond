import React from "react";
import { createRoot } from "react-dom/client";
import { api } from "./api.js";
import { Editor } from "./Editor.jsx";
import { Storefront } from "./Storefront.jsx";

function Preview() {
  const [site, setSite] = React.useState(null);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    let active = true;
    api("/api/editor/session")
      .then((value) => { if (active) setSite(value); })
      .catch((reason) => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, []);

  if (error) return <main className="editor-width"><p className="notice notice-error" role="alert">{error}</p><a className="button quiet" href="/editor">Return to editor</a></main>;
  if (!site) return <main className="editor-width"><p role="status">Loading preview…</p></main>;
  return <Storefront initialSite={site} preview />;
}

function App() {
  const path = window.location.pathname;
  if (path === "/editor/preview") return <Preview />;
  if (path.startsWith("/editor")) return <Editor />;
  return <Storefront />;
}

createRoot(document.getElementById("root")).render(
  <React.StrictMode><App /></React.StrictMode>,
);
