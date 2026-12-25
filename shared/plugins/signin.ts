import { str, type PluginField, type SigninFlow, type SigninPlugin, type Tools, type Values } from "./types.js";

const keys = (id = "Client ID", secret = "Client secret"): PluginField[] => [{ key: "id", label: id, required: true }, { key: "secret", label: secret, type: "password", secret: true, required: true }];

interface Endpoints { authorize: string; token: string; userinfo?: string; issuers: string[] }
type Claims = Record<string, unknown>;
const text = (x: unknown) => (typeof x === "string" ? x : "");

function authorizeUrl(base: string, v: Values, scope: string, o: Parameters<SigninFlow["begin"]>[0], extra: Record<string, string> = {}) {
  const u = new URL(base);
  for (const [k, x] of Object.entries({ response_type: "code", client_id: str(v, "id"), redirect_uri: o.redirectUri, scope, state: o.state, code_challenge: o.challenge, code_challenge_method: "S256", ...extra })) u.searchParams.set(k, x);
  return u.href;
}
const exchange = (t: Tools, url: string, v: Values, o: Parameters<SigninFlow["finish"]>[0]) =>
  t.request(url, { method: "POST", headers: { Accept: "application/json" }, body: new URLSearchParams({ grant_type: "authorization_code", client_id: str(v, "id"), client_secret: str(v, "secret"), code: o.code, redirect_uri: o.redirectUri, code_verifier: o.verifier }) });
/** An invalid code tells whether the client itself is known. */
async function probe(run: () => Promise<Claims>) {
  const said = await run().then((r) => JSON.stringify(r), (e: Error) => e.message);
  if (/invalid_client|unauthorized_client|incorrect_client|AADSTS(7000215|700016|90002)|answered (401|403|404|5\d\d)|did not answer/.test(said)) throw new Error(said);
}
/**
 * OpenID Connect. The ID token comes straight from the provider over HTTPS in answer to
 * our client secret, so the standard lets us trust it without checking the signature.
 */
function oidc(v: Values, t: Tools, find: () => Promise<Endpoints>, profile: (c: Claims) => { name: string; email: string; verified: boolean }, extra?: Record<string, string>): SigninFlow {
  return {
    begin: async (o) => authorizeUrl((await find()).authorize, v, "openid email profile", o, { nonce: o.nonce, ...extra }),
    async finish(o) {
      const at = await find(), r = await exchange(t, at.token, v, o);
      let c: Claims;
      try {
        c = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(text(r.id_token).split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/")), (x) => x.charCodeAt(0)))) as Claims;
      } catch {
        throw new Error("The provider sent no ID token");
      }
      const aud = Array.isArray(c.aud) ? (c.aud as unknown[]) : [c.aud];
      if (!at.issuers.includes(text(c.iss)) || !aud.includes(str(v, "id")) || c.nonce !== o.nonce || Number(c.exp) * 1000 < Date.now() - 60_000 || !text(c.sub)) throw new Error("The ID token is not for this site");
      if (!c.email && at.userinfo) {
        const more = await t.request(at.userinfo, { headers: { Authorization: `Bearer ${text(r.access_token)}` } });
        if (more.sub === c.sub) c = { ...more, ...c };
      }
      return { id: `${text(c.iss)}|${text(c.sub)}`, ...profile(c) };
    },
    check: () => find().then((at) => probe(() => exchange(t, at.token, v, { code: "test", verifier: "test".repeat(12), nonce: "", redirectUri: "https://example.org/signin/callback" }))),
  };
}

export const signinPlugins: SigninPlugin[] = [
  {
    id: "google", kind: "signin", name: "Google", about: "Gmail and Google Workspace accounts.", help: "https://console.cloud.google.com/apis/credentials",
    fields: [...keys(), { key: "domain", label: "Suggest accounts from", hint: "Your Google Workspace domain. This is only a suggestion: other Google accounts can still sign in.", pattern: "[a-z0-9.-]+", message: "Enter only the domain" }],
    connect: (v, t) => oidc(v, t, async () => ({ authorize: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token", issuers: ["https://accounts.google.com", "accounts.google.com"] }),
      (c) => ({ name: text(c.name), email: text(c.email), verified: c.email_verified === true }), { prompt: "select_account", ...(str(v, "domain") && { hd: str(v, "domain") }) }),
  },
  {
    id: "microsoft", kind: "signin", name: "Microsoft", about: "Work and school accounts of one organization, through Entra ID.", help: "https://entra.microsoft.com",
    fields: [...keys("Application (client) ID"), { key: "tenant", label: "Directory (tenant) ID", required: true, target: true, pattern: "[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}", message: "It has 36 characters, such as 1a2b3c4d-…", hint: "People of this organization can sign in" }],
    connect(v, t) {
      const base = `https://login.microsoftonline.com/${str(v, "tenant")}`;
      return oidc(v, t, async () => ({ authorize: `${base}/oauth2/v2.0/authorize`, token: `${base}/oauth2/v2.0/token`, issuers: [`${base}/v2.0`] }),
        // Microsoft does not check the email field. The sign-in name is on a domain that the organization has proven to own, except for guests.
        (c) => { const upn = text(c.preferred_username), ok = /^[^\s@#]+@[^\s@]+\.[^\s@]+$/.test(upn); return { name: text(c.name), email: ok ? upn : "", verified: ok }; });
    },
  },
  {
    id: "orcid", kind: "signin", name: "ORCID", label: "ORCID iD", about: "The researcher ID used by universities and publishers.", help: "https://orcid.org/developer-tools",
    fields: [...keys(), { key: "mode", label: "Mode", type: "select", required: true, default: "live", target: true, options: [{ value: "live", label: "Live" }, { value: "test", label: "Sandbox" }] }],
    connect(v, t) {
      const base = `https://${v.mode === "test" ? "sandbox." : ""}orcid.org/oauth`;
      return {
        begin: async (o) => authorizeUrl(`${base}/authorize`, v, "/authenticate", o),
        async finish(o) {
          const r = await exchange(t, `${base}/token`, v, o);
          if (!/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(text(r.orcid))) throw new Error("ORCID sent no iD");
          return { id: `${v.mode === "test" ? "sandbox:" : ""}${text(r.orcid)}`, name: text(r.name), email: "", verified: false }; // ORCID keeps email addresses private
        },
        check: () => probe(() => exchange(t, `${base}/token`, v, { code: "test", verifier: "test".repeat(12), nonce: "", redirectUri: "https://example.org/signin/callback" })),
      };
    },
  },
  {
    id: "github", kind: "signin", name: "GitHub", about: "For technical communities.", help: "https://github.com/settings/developers",
    fields: keys(),
    connect: (v, t) => {
      const swap = (o: Parameters<SigninFlow["finish"]>[0]) => exchange(t, "https://github.com/login/oauth/access_token", v, o);
      return {
        begin: async (o) => authorizeUrl("https://github.com/login/oauth/authorize", v, "read:user user:email", o),
        async finish(o) {
          const r = await swap(o);
          if (!r.access_token) throw new Error(`GitHub answered: ${text(r.error_description) || text(r.error)}`);
          const init = { headers: { Authorization: `Bearer ${text(r.access_token)}`, Accept: "application/vnd.github+json", "User-Agent": "Plenary" } };
          const [u, mails] = await Promise.all([t.request("https://api.github.com/user", init), t.request("https://api.github.com/user/emails", init) as unknown as Promise<{ email: string; primary: boolean; verified: boolean }[]>]);
          if (typeof u.id !== "number") throw new Error("GitHub sent no account");
          const mail = Array.isArray(mails) ? mails.find((m) => m.primary && m.verified) : undefined;
          return { id: String(u.id), name: text(u.name) || text(u.login), email: mail?.email ?? "", verified: Boolean(mail) };
        },
        check: () => probe(() => swap({ code: "test", verifier: "test".repeat(12), nonce: "", redirectUri: "https://example.org/signin/callback" })),
      };
    },
  },
  {
    id: "openid", kind: "signin", name: "Your institution (OpenID Connect)", about: "Keycloak, Authentik, Okta, Auth0 and other systems that support OpenID Connect.",
    fields: [{ key: "label", label: "Text on the button", required: true, hint: "Such as University of Pune. It appears after “Continue with”.", default: "your institution" }, { key: "issuer", label: "Issuer address", type: "url", required: true, target: true, hint: "Such as https://login.example.org/realms/staff" }, ...keys()],
    connect: (v, t) => oidc(v, t, async () => {
      const issuer = str(v, "issuer").replace(/\/+$/, ""), c = await t.request(`${issuer}/.well-known/openid-configuration`);
      if (text(c.issuer).replace(/\/+$/, "") !== issuer || !c.authorization_endpoint || !c.token_endpoint) throw new Error("This address does not describe an OpenID Connect service");
      return { authorize: text(c.authorization_endpoint), token: text(c.token_endpoint), userinfo: text(c.userinfo_endpoint) || undefined, issuers: [text(c.issuer)] };
    }, (c) => ({ name: text(c.name) || text(c.preferred_username), email: text(c.email), verified: c.email_verified === true })),
  },
];
