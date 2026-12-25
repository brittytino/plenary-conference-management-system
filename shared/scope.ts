import type { ConferenceRecord, Membership, Rec, User } from "./schema.js";
import type { Store } from "./store.js";

/** The first conference. It lives at the root address and its collections have no prefix. */
export const MAIN: ConferenceRecord = { id: "main", createdAt: "", slug: "main", listed: true };
/** Shared by every conference on the server. Everything else belongs to one conference. */
const SHARED = new Set(["users", "sessions_auth", "resets", "limits", "conferences", "site", "payments", "server_integrations", "server_integration_problems", "identities", "signins"]);
export const prefixOf = (id: string) => (id === MAIN.id ? "" : `${id}/`);

/**
 * One conference's view of the store. Accounts are shared, but `role` is the
 * person's role here, and listing users gives only the people of this conference.
 */
export class Scope implements Store {
  constructor(
    private base: Store,
    private id: string,
  ) {}
  private name = (c: string) => (SHARED.has(c) ? c : prefixOf(this.id) + c);
  private async withRole(u: User): Promise<User> {
    const role = u.admin ? "organizer" : (await this.base.get<Membership>(this.name("members"), u.id))?.role;
    return { ...u, role: role ?? "member" };
  }
  private async roles<T extends Rec>(c: string, rows: T[]) {
    return c === "users" ? ((await Promise.all(rows.map((u) => this.withRole(u as unknown as User)))) as unknown as T[]) : rows;
  }
  async get<T extends Rec>(c: string, id: string): Promise<T | null> {
    const r = await this.base.get<T>(this.name(c), id);
    return r && (await this.roles(c, [r]))[0]!;
  }
  async list<T extends Rec>(c: string): Promise<T[]> {
    if (c !== "users") return this.base.list<T>(this.name(c));
    const roles = new Map((await this.list<Membership>("members")).map((m) => [m.id, m.role]));
    return (await this.base.list<User>("users")).filter((u) => roles.has(u.id)).map((u) => ({ ...u, role: u.admin ? "organizer" : roles.get(u.id)! })) as unknown as T[];
  }
  async find<T extends Rec>(c: string, field: string, value: string): Promise<T[]> {
    return this.roles(c, await this.base.find<T>(this.name(c), field, value));
  }
  put(c: string, r: Rec) {
    return this.putMany(c, [r]);
  }
  putMany(c: string, rs: Rec[]) {
    // The role belongs to the conference, so it is never saved on the shared account.
    return this.base.putMany(this.name(c), c === "users" ? rs.map((r) => ({ ...r, role: undefined }) as Rec) : rs);
  }
  delete(c: string, id: string) {
    return this.base.delete(this.name(c), id);
  }
  deleteWhere(c: string, field: string, value: string) {
    return this.base.deleteWhere(this.name(c), field, value);
  }
  clear(): Promise<void> {
    throw new Error("Not available inside a conference");
  }
  tx<T>(fn: (s: Store) => Promise<T>): Promise<T> {
    return this.base.tx((s) => fn(new Scope(s, this.id)));
  }
}
