import type { Role } from "./schema.js";

/** What each role may do. The server checks these on every request. */
export const CAPS = ["review", "papers", "registrations", "checkin", "content", "messages", "admin"] as const;
export type Cap = (typeof CAPS)[number];

const grants: Record<Role, readonly Cap[]> = {
  member: [],
  reviewer: ["review"],
  volunteer: ["checkin"],
  editor: ["content", "messages"],
  finance: ["registrations", "checkin"],
  chair: ["review", "papers"],
  organizer: CAPS,
};
export const can = (role: Role | undefined, cap: Cap) => Boolean(role && grants[role].includes(cap));
export const isStaff = (role: Role | undefined) => Boolean(role && grants[role].some((c) => c !== "review"));

export const ROLE_INFO: Record<Role, { label: string; text: string }> = {
  member: { label: "Member", text: "Registers, submits papers and plans an agenda" },
  reviewer: { label: "Reviewer", text: "Also reviews assigned papers" },
  volunteer: { label: "Volunteer", text: "Also checks people in at the door" },
  editor: { label: "Editor", text: "Also edits the website and answers messages" },
  finance: { label: "Finance", text: "Also handles registrations, payments, invoices and discounts" },
  chair: { label: "Programme chair", text: "Also assigns reviewers and decides on papers" },
  organizer: { label: "Administrator", text: "Can do everything, including roles and settings" },
};
