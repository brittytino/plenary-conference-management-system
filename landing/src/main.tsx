import "@fontsource-variable/manrope";
import "../../src/index.css";
import "./landing.css";
import { StrictMode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { Landing } from "./Landing";

const root = document.getElementById("root")!;
const page = <StrictMode><Landing /></StrictMode>;
if (root.hasChildNodes()) hydrateRoot(root, page);
else createRoot(root).render(page);
