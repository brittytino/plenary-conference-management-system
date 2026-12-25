import "@fontsource-variable/manrope";
import "./index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { Toaster } from "sonner";
import { App } from "./App";
import { base } from "./lib/base";

const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } });
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <BrowserRouter basename={base || "/"}><App /></BrowserRouter>
      <Toaster position="bottom-right" toastOptions={{ style: { fontFamily: "inherit", borderRadius: 18, background: "#10131f", color: "#fff", border: "1px solid #343a50", fontWeight: 600, fontSize: 14 } }} />
    </QueryClientProvider>
  </StrictMode>,
);
