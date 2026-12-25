import type { Bootstrap, Workspace } from "@shared/schema";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { conference } from "./base";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public fields: Record<string, string> = {},
  ) {
    super(message);
  }
}
type Raw = { status: number; body: unknown };

// The project website is built with --mode demo and has no server.
let mode: "live" | "demo" | null = import.meta.env.MODE === "demo" ? "demo" : null;
export const isDemo = () => mode === "demo";

async function live(method: string, path: string, body?: unknown): Promise<Raw | "no-backend"> {
  let res: Response;
  try {
    res = await fetch(`/api${conference}${path}`, {
      method,
      headers: { "X-Plenary": "1", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "You seem to be offline. Check your connection and try again.");
  }
  const json = res.headers.get("content-type")?.includes("application/json");
  if (!json) {
    // A static host answers /api with a page or a 404: there is no backend.
    if (mode === null && (res.ok || res.status === 404)) return "no-backend";
    throw new ApiError(res.status, res.status === 413 ? "The upload is too large" : "The server is not responding. Try again in a moment.");
  }
  const data = (await res.json()) as { code?: string };
  return mode === null && data.code === "no_database" ? "no-backend" : { status: res.status, body: data };
}

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Raw | undefined;
  if (mode !== "demo") {
    const r = await live(method, path, body);
    if (r === "no-backend") mode = "demo";
    else {
      if (r.status < 500) mode = "live";
      res = r;
    }
  }
  res ??= await (await import("./demo-store")).demoRequest(method, conference + path, body);
  if (res.status >= 400) {
    const e = res.body as { error?: string; fields?: Record<string, string> };
    throw new ApiError(res.status, e.error ?? "Something went wrong", e.fields);
  }
  return res.body as T;
}

export const useBootQuery = () => useQuery({ queryKey: ["boot"], queryFn: () => api<Bootstrap>("GET", "/bootstrap") });
/** Only for components below <App>, which waits for this data. */
export const useBoot = () => useBootQuery().data!;
export function useWorkspace() {
  const me = useBoot().me;
  return useQuery({ queryKey: ["work", me?.id], queryFn: () => api<Workspace>("GET", "/workspace"), enabled: Boolean(me), refetchInterval: 60_000 });
}

/** Runs a change, refreshes everything, and reports the result. */
export function useAct() {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: ({ method, path, body }: { method: string; path: string; body?: unknown }) => api<unknown>(method, path, body),
    onSettled: () => qc.invalidateQueries(),
  });
  return {
    busy: m.isPending,
    /** Resolves with the result, or null after showing the error. */
    run: async <T = { ok: true }>(method: string, path: string, body?: unknown, done?: string): Promise<T | null> => {
      try {
        const r = (await m.mutateAsync({ method, path, body })) as T;
        if (done) toast.success(done);
        return r;
      } catch (e) {
        toast.error((e as Error).message);
        return null;
      }
    },
  };
}
