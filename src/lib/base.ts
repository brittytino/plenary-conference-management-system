import { root } from "./root";

/** The conference being viewed, as the API names it: "" for the first one, "/e/slug" for the others. */
export const conference = /^\/e\/[\w-]+/.exec(location.pathname.slice(root.length))?.[0] ?? "";
/** Its address in the browser. */
export const base = root + conference;
