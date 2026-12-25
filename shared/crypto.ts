/** Web Crypto only, so the same code runs in Node and in the browser. */
const enc = new TextEncoder();
const hex = (b: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(b as ArrayBuffer), (x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (s: string) => new Uint8Array((s.match(/../g) ?? []).map((x) => parseInt(x, 16)));

export const randomToken = (bytes = 32) => hex(crypto.getRandomValues(new Uint8Array(bytes)));
export const newId = () => randomToken(10);
export const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));

/** Ticket code without look-alike characters, e.g. K7MP-Q2RW-9XTD. */
export function ticketCode() {
  const abc = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // 32 symbols, so a byte maps evenly
  const s = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => abc[b % 32]).join("");
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}

const ITERATIONS = 600_000;
async function derive(password: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, key, 256));
}
export async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITERATIONS}$${hex(salt)}$${hex(await derive(password, salt, ITERATIONS))}`;
}
export function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
export async function verifyPassword(password: string, stored: string) {
  const [, iterations, salt, hash] = stored.split("$");
  if (!iterations || !salt || !hash) return false;
  return safeEqual(hex(await derive(password, unhex(salt), Number(iterations))), hash);
}

/* Keys of outside services are stored encrypted, so a copy of the database alone does not reveal them. */
const aes = async (secret: string) => crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", enc.encode(`plenary-integrations:${secret}`)), "AES-GCM", false, ["encrypt", "decrypt"]);
/** `label` is bound to the result, so an encrypted value cannot be moved to another place. */
export async function seal(text: string, secret: string, label: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return `v1$${hex(iv)}$${hex(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(label) }, await aes(secret), enc.encode(text)))}`;
}
export async function unseal(sealed: string, secret: string, label: string) {
  const [, iv, data] = sealed.split("$");
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unhex(iv!), additionalData: enc.encode(label) }, await aes(secret), unhex(data!)));
}
