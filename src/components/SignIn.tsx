import { useState } from "react";
import { toast } from "sonner";
import { api, useBoot } from "@/lib/api";
import { Button } from "./ui";

const KEY = "plenary-signin";
export const signinKey = () => { try { return sessionStorage.getItem(KEY) ?? ""; } catch { return ""; } };

/** Leaves for the provider's page. Only this tab can finish the sign-in, because it keeps the key. */
export async function leaveFor(id: string, body: object) {
  const r = await api<{ url: string; key: string }>("POST", `/auth/signin/${id}`, body);
  sessionStorage.setItem(KEY, r.key);
  location.assign(r.url);
}
export function SignInWith({ next, or }: { next: string; or: string }) {
  const { signin } = useBoot();
  const [busy, setBusy] = useState("");
  if (!signin.length) return null;
  return (
    <div className="mb-5">
      <ul className="space-y-2.5">{signin.map((p) => <li key={p.id}><Button kind="soft" className="w-full justify-center" busy={busy === p.id} disabled={Boolean(busy)} onClick={() => { setBusy(p.id); leaveFor(p.id, { next }).catch((e: Error) => { toast.error(e.message); setBusy(""); }); }}>Continue with {p.label}</Button></li>)}</ul>
      <p className="mt-7 border-t border-line pt-5 font-semibold text-muted">{or}</p>
    </div>
  );
}
