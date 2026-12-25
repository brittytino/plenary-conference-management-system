/** Address of the conference being viewed: "" for the first one, "/e/slug" for the others. */
export const base = /^\/e\/[\w-]+/.exec(location.pathname)?.[0] ?? "";
