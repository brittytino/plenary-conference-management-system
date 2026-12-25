import { json, str, type Alert, type AlertPlugin } from "./types.js";

export const EVENTS = [
  { value: "registration.created", label: "New registration" },
  { value: "registration.confirmed", label: "Registration confirmed" },
  { value: "registration.cancelled", label: "Registration cancelled" },
  { value: "paper.submitted", label: "New paper" },
  { value: "paper.decided", label: "Decision on a paper" },
  { value: "message.received", label: "Contact form" },
];
const line = (a: Alert) => `${a.conference}: ${a.text}\n${a.link}`;

export const alertPlugins: AlertPlugin[] = [
  {
    id: "slack", kind: "alert", name: "Slack", about: "Posts to a channel in your team's Slack.", help: "https://api.slack.com/messaging/webhooks",
    fields: [{ key: "url", label: "Incoming webhook URL", type: "url", secret: true, required: true, hosts: ["hooks.slack.com"] }],
    connect: (v, t) => ({ send: (a) => t.request(str(v, "url"), json({ text: line(a).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") })) }),
  },
  {
    id: "discord", kind: "alert", name: "Discord", about: "Posts to a channel on your Discord server.", help: "https://support.discord.com/hc/en-us/articles/228383668",
    fields: [{ key: "url", label: "Webhook URL", type: "url", secret: true, required: true, hosts: ["discord.com", "discordapp.com"] }],
    connect: (v, t) => ({ send: (a) => t.request(str(v, "url"), json({ content: line(a).slice(0, 1900), allowed_mentions: { parse: [] } })) }),
  },
  {
    id: "google-chat", kind: "alert", name: "Google Chat", about: "Posts to a space in Google Workspace.", help: "https://developers.google.com/workspace/chat/quickstart/webhooks",
    fields: [{ key: "url", label: "Webhook URL", type: "url", secret: true, required: true, hosts: ["chat.googleapis.com"] }],
    connect: (v, t) => ({ send: (a) => t.request(str(v, "url"), json({ text: line(a).replace(/</g, "‹").replace(/>/g, "›") })) }),
  },
  {
    id: "telegram", kind: "alert", name: "Telegram", about: "A bot writes to a group or channel.", help: "https://core.telegram.org/bots/features#creating-a-new-bot",
    fields: [
      { key: "token", label: "Bot token", type: "password", secret: true, required: true, hint: "From @BotFather", pattern: "\\d+:[\\w-]+", message: "A token looks like 123456:ABC-DEF" },
      { key: "chat", label: "Chat ID", required: true, hint: "Such as -1001234567890 or @channelname. Add the bot to the group first.", pattern: "-?\\d+|@\\w+", message: "Use a number, or a name that starts with @" },
    ],
    connect: (v, t) => ({ send: (a) => t.request(`https://api.telegram.org/bot${str(v, "token")}/sendMessage`, json({ chat_id: str(v, "chat"), text: line(a), link_preview_options: { is_disabled: true } })) }),
  },
  {
    id: "webhook", kind: "alert", name: "Webhook", about: "Sends each event as JSON to your own system, or to Zapier, Make or n8n.", help: "https://github.com/brittytino/plenary-conference-management-system/blob/main/docs/plugins.md#webhook",
    fields: [
      { key: "url", label: "Address", type: "url", required: true, target: true },
      { key: "secret", label: "Signing secret", type: "password", secret: true, hint: "Lets your system check that a request came from here" },
    ],
    connect: (v, t) => ({
      async send(a) {
        const body = JSON.stringify(a), enc = new TextEncoder();
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (str(v, "secret")) {
          const key = await crypto.subtle.importKey("raw", enc.encode(str(v, "secret")), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
          headers["X-Plenary-Signature"] = `sha256=${Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(body))), (x) => x.toString(16).padStart(2, "0")).join("")}`;
        }
        return t.request(str(v, "url"), { method: "POST", headers, body });
      },
    }),
  },
];
