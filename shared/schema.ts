import { z } from "zod";
import type { Quote } from "./pricing.js";

const text = (max: number) => z.string().trim().max(max);
const required = (max: number) => z.string().trim().min(1, "This field is required").max(max);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use the format YYYY-MM-DD");
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use the format HH:MM");
/** Only http(s) or same-site paths, so stored links can never run script. */
const url = z
  .string()
  .trim()
  .max(500)
  .refine((v) => v === "" || /^https?:\/\/[^\s]+$/i.test(v) || /^\/(?![/\\])[^\s\\]*$/.test(v), "Enter a full link starting with https://");
const email = z.string().trim().toLowerCase().max(200).pipe(z.email("Enter a valid email address"));
const timezone = z.string().refine((v) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: v });
    return v !== "";
  } catch {
    return false;
  }
}, "Use a time zone such as Europe/Lisbon");

/** People type spaces, brackets and hyphens, so those are dropped. */
const phone = z.string().max(40).transform((v) => v.replace(/[\s().-]/g, "")).pipe(z.string().regex(/^$|^\+[1-9]\d{7,14}$/, "Start with + and your country code, such as +91 98765 43210"));
const texting = { phone: phone.optional(), textOk: z.boolean().optional() };
const phoneNeeded = (v: { phone?: string; textOk?: boolean }) => !v.textOk || Boolean(v.phone);
const phoneMessage = { path: ["phone"], message: "Enter your number to get messages" };

export const THEMES = ["coral", "ocean", "forest", "violet"] as const;

export const settingsSchema = z
  .object({
    name: required(80),
    edition: text(160),
    tagline: text(200),
    description: text(1000),
    about: text(6000),
    startDate: day,
    endDate: day,
    timezone,
    city: text(80),
    country: text(80),
    venueName: text(160),
    venueAddress: text(300),
    venueInfo: text(3000),
    mapUrl: url,
    travelInfo: text(3000),
    visaInfo: text(3000),
    contactEmail: email,
    topics: z.array(required(80)).max(60),
    tracks: z.array(required(60)).max(20),
    submissionGuidelines: text(6000),
    templateDocxUrl: url,
    templateLatexUrl: url,
    submissionsOpen: z.boolean(),
    submissionDeadline: day,
    doubleBlind: z.boolean(),
    registrationOpen: z.boolean(),
    schedulePublished: z.boolean(),
    certificatesEnabled: z.boolean(),
    currency: z.string().regex(/^[A-Z]{3}$/, "Use a three-letter code such as EUR"),
    paymentInstructions: text(2000),
    legalName: text(200),
    legalAddress: text(500),
    taxId: text(60),
    taxLines: z.array(z.string().trim().max(60).regex(/^.*\S\s+\d{1,2}(\.\d{1,3})?\s*%?$/, "Write each tax as a name and a percentage, such as CGST 9")).max(5),
    pricesIncludeTax: z.boolean(),
    invoicePrefix: z.string().trim().max(20).regex(/^[\w\-/]*$/, "Use letters, numbers, - and /"),
    invoiceNote: text(500),
    upiId: z.string().trim().max(100).regex(/^$|^[\w.-]+@[\w.-]+$/, "Use the form name@bank"),
    signatoryName: text(120),
    signatoryTitle: text(160),
    papersPublished: z.boolean(),
    website: url,
    linkedin: url,
    theme: z.enum(THEMES),
  })
  .refine((s) => s.endDate >= s.startDate, { path: ["endDate"], message: "The end date is before the start date" });
export type Settings = z.infer<typeof settingsSchema>;

const order = z.coerce.number().int().min(0).max(9999).default(0);

export const contentSchemas = {
  speakers: z.object({
    name: required(120),
    role: text(120).default(""),
    org: text(160).default(""),
    talk: text(200).default(""),
    bio: text(3000).default(""),
    photoUrl: url.default(""),
    link: url.default(""),
    keynote: z.boolean().default(false),
    order,
  }),
  sessions: z
    .object({
      title: required(200),
      type: z.enum(["Keynote", "Talk", "Workshop", "Panel", "Poster", "Social", "Break"]),
      date: day,
      start: time,
      end: time,
      room: text(80).default(""),
      track: text(60).default(""),
      speakerIds: z.array(z.string().max(60)).max(20).default([]),
      paperIds: z.array(z.string().max(60)).max(60).default([]),
      description: text(3000).default(""),
    })
    .refine((s) => s.end > s.start, { path: ["end"], message: "The end time must be after the start time" }),
  tickets: z.object({
    name: required(80),
    description: text(300).default(""),
    price: z.coerce.number().min(0).max(10_000_000),
    currency: z.string().regex(/^$|^[A-Z]{3}$/, "Use a three-letter code such as USD").default(""),
    from: day.or(z.literal("")).default(""),
    until: day.or(z.literal("")).default(""),
    perks: z.array(required(120)).max(12).default([]),
    quantity: z.coerce.number().int().min(0).max(1_000_000).default(0),
    paymentUrl: url.default(""),
    active: z.boolean().default(true),
    featured: z.boolean().default(false),
    order,
  }),
  sponsors: z.object({
    name: required(120),
    tier: z.enum(["Platinum", "Gold", "Silver", "Partner"]),
    url: url.default(""),
    logoUrl: url.default(""),
    order,
  }),
  committee: z.object({
    name: required(120),
    group: required(80),
    role: text(120).default(""),
    org: text(160).default(""),
    order,
  }),
  faqs: z.object({ question: required(200), answer: required(2000), order }),
  announcements: z.object({ title: required(160), body: required(5000), pinned: z.boolean().default(false) }),
  stays: z.object({
    name: required(120),
    price: text(120).default(""),
    distance: text(120).default(""),
    description: text(1000).default(""),
    url: url.default(""),
    order,
  }),
  pages: z.object({
    title: required(120),
    slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use small letters, numbers and hyphens").max(60),
    body: required(30_000),
    order,
  }),
  dates: z.object({ label: required(120), date: day, note: text(200).default("") }),
} as const;

export type ContentName = keyof typeof contentSchemas;
export const CONTENT_NAMES = Object.keys(contentSchemas) as ContentName[];

export interface Rec {
  id: string;
  createdAt: string;
}
type C<K extends ContentName> = z.infer<(typeof contentSchemas)[K]> & Rec;
export type Speaker = C<"speakers">;
export type Session = C<"sessions">;
export type Ticket = C<"tickets"> & { remaining?: number | null };
export type Sponsor = C<"sponsors">;
export type Member = C<"committee">;
export type Faq = C<"faqs">;
export type Announcement = C<"announcements">;
export type ImportantDate = C<"dates">;
export type Stay = C<"stays">;
export type Page = C<"pages">;
export interface Content {
  stays: Stay[];
  pages: Page[];
  speakers: Speaker[];
  sessions: Session[];
  tickets: Ticket[];
  sponsors: Sponsor[];
  committee: Member[];
  faqs: Faq[];
  announcements: Announcement[];
  dates: ImportantDate[];
}

export const ROLES = ["member", "reviewer", "volunteer", "editor", "finance", "chair", "organizer"] as const;
export type Role = (typeof ROLES)[number];

export interface User extends Rec {
  name: string;
  email: string;
  affiliation: string;
  country: string;
  bio: string;
  expertise: string[];
  /** The role in the conference being viewed. Saved per conference, see Membership. */
  role: Role;
  /** Runs the whole server: every conference, and who else is an administrator. */
  admin?: boolean;
  /** With country code, such as +919876543210. */
  phone?: string;
  /** Agreed to get short updates by SMS or WhatsApp. */
  textOk?: boolean;
  passwordHash?: string;
}
/** A person's role in one conference. The id is the user's id. */
export interface Membership extends Rec {
  role: Role;
}
export interface ConferenceRecord extends Rec {
  slug: string;
  /** Shown on the public list of conferences. */
  listed: boolean;
}
const slug = z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use lowercase letters, numbers and hyphens").min(2, "Use at least 2 characters").max(40).refine((v) => v !== "main", "Choose another address");
export const newConferenceSchema = z.object({ name: required(80), slug, listed: z.boolean().default(false), copyFrom: z.string().max(60).default("") });
export const editConferenceSchema = z.object({ slug: slug.optional(), listed: z.boolean() });
export const siteSchema = z.object({ name: required(120), home: z.enum(["conference", "directory"]) });
export type Site = z.infer<typeof siteSchema>;
export interface ConferenceSummary extends Pick<Settings, "name" | "edition" | "startDate" | "endDate" | "city" | "country" | "theme"> {
  id: string;
  /** Address on this server: "/" or "/e/slug". */
  path: string;
}
export interface SiteAdmin {
  site: Site;
  conferences: (ConferenceSummary & { slug: string; listed: boolean; people: number; registrations: number; papers: number })[];
  admins: { id: string; name: string; email: string }[];
}
export type PublicUser = Omit<User, "passwordHash"> & { hasPassword?: boolean };
/** An account at Google or another provider that opens this account. */
export interface Identity extends Rec {
  provider: string;
  userId: string;
  /** The name or email at the provider, to recognize it. */
  label: string;
  /** The email that the provider has verified, or empty. */
  email: string;
}

const password = z.string().min(10, "Use at least 10 characters").max(200);
export const signupSchema = z.object({ name: required(120), email, password, affiliation: text(160).default("") });
export const setupSchema = signupSchema.extend({ token: z.string().max(300), sample: z.boolean().default(false),
  conference: text(80).default(""), timezone: timezone.default("UTC"), currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use a three-letter code such as INR").default("INR"),
});
export const inviteSchema = z.object({ name: required(120), email, affiliation: text(160).default(""), role: z.enum(ROLES) });
export const loginSchema = z.object({ email, password: z.string().min(1, "Enter your password").max(200) });
export const forgotSchema = z.object({ email });
export const resetSchema = z.object({ token: z.string().min(10).max(200), password });
export const passwordSchema = z.object({ current: z.string().max(200), password });
export const profileSchema = z.object({
  name: required(120),
  affiliation: text(160),
  country: text(80),
  bio: text(1000),
  expertise: z.array(required(80)).max(30),
  ...texting,
}).refine(phoneNeeded, phoneMessage);

export const registrationSchema = z.object({
  ticketId: z.string().max(60),
  badgeName: required(120),
  affiliation: text(160).default(""),
  country: text(80).default(""),
  dietary: text(300).default(""),
  accessibility: text(600).default(""),
  billingName: text(200).default(""),
  billingAddress: text(500).default(""),
  billingTaxId: text(60).default(""),
  coupon: z.string().trim().toUpperCase().max(40).default(""),
});
export const textingSchema = z.object(texting).refine(phoneNeeded, phoneMessage);
export const couponSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{3,40}$/, "Use 3 to 40 letters, numbers and hyphens"),
  percent: z.coerce.number().min(1).max(100),
  limit: z.coerce.number().int().min(0).max(1_000_000).default(0),
  until: day.or(z.literal("")).default(""),
  ticketIds: z.array(z.string().max(60)).max(50).default([]),
  note: text(200).default(""),
});
export interface Coupon extends Rec, z.infer<typeof couponSchema> {
  used?: number;
}
export interface Invoice {
  number: string;
  date: string;
  /** Copied when issued, so later changes to the settings do not alter it. */
  seller: { name: string; address: string; taxId: string; note: string };
}
export interface Registration extends Rec, z.infer<typeof registrationSchema> {
  userId: string;
  email: string;
  ticketName: string;
  /** Total to pay, tax included. */
  price: number;
  quote: Quote;
  code: string;
  status: "pending" | "confirmed" | "cancelled";
  /** Bank or UPI reference that the attendee sent us. */
  reference: string;
  paidVia: string;
  refunded: boolean;
  invoice: Invoice | null;
  checkedInAt: string | null;
}

export const PAPER_TYPES = ["Full paper", "Short paper", "Poster", "Workshop"] as const;
export const fileSchema = z.object({
  name: required(200),
  data: z.string().max(4_200_000, "The PDF must be 3 MB or smaller"),
});
export const submissionSchema = z.object({
  title: required(250),
  abstract: z.string().trim().min(50, "Write at least 50 characters").max(5000),
  keywords: z.array(required(60)).max(10),
  topic: required(80),
  type: z.enum(PAPER_TYPES),
  authors: z.array(z.object({ name: required(120), email, affiliation: text(160) })).min(1, "Add at least one author").max(20),
  file: fileSchema.optional(),
});
export type SubmissionStatus = "submitted" | "under_review" | "accepted" | "rejected" | "withdrawn";
export interface Submission extends Rec, Omit<z.infer<typeof submissionSchema>, "file"> {
  number: number;
  ownerId: string;
  status: SubmissionStatus;
  decisionNote: string;
  decidedAt: string | null;
  reviewerIds: string[];
  fileId: string | null;
  fileName: string;
  cameraReadyId: string | null;
  cameraReadyName: string;
}

const score = z.coerce.number().int().min(1).max(5);
export const reviewSchema = z.object({
  originality: score,
  quality: score,
  clarity: score,
  relevance: score,
  recommendation: z.enum(["accept", "weak_accept", "weak_reject", "reject"]),
  confidence: score,
  comments: z.string().trim().min(20, "Write at least 20 characters for the authors").max(8000),
  confidential: text(4000).default(""),
});
export interface Review extends Rec, z.infer<typeof reviewSchema> {
  submissionId: string;
  reviewerId: string;
}
/** What an author sees: no reviewer identity, no notes to the chairs. */
export type AuthorReview = Omit<Review, "reviewerId" | "confidential">;

export const contactSchema = z.object({ name: required(120), email, subject: required(200), body: required(5000) });
export interface Message extends Rec, z.infer<typeof contactSchema> {
  status: "new" | "done";
}
export interface Notification extends Rec {
  userId: string;
  title: string;
  body: string;
  link: string;
  read: boolean;
}
export interface Feedback extends Rec {
  sessionId: string;
  userId: string;
  rating: number;
  comment: string;
}
export interface Question extends Rec {
  sessionId: string;
  userId: string;
  name: string;
  text: string;
  votes: string[];
  answered: boolean;
}
export type PublicQuestion = Omit<Question, "userId" | "votes"> & { votes: number; voted: boolean; mine: boolean };
export interface PublicPaper extends Pick<Submission, "id" | "number" | "title" | "abstract" | "topic" | "type" | "keywords"> {
  authors: { name: string; affiliation: string }[];
  fileId: string | null;
}
export interface Activity extends Rec {
  actor: string;
  text: string;
}
export const broadcastSchema = z.object({
  title: required(160),
  body: required(3000),
  audience: z.enum(["everyone", "registered", "authors", "reviewers"]),
  /** Also as SMS or WhatsApp, to people who agreed. */
  text: z.boolean().default(false),
});

export interface Bootstrap {
  site: Site & { listed: number };
  settings: Settings;
  content: Content;
  me: PublicUser | null;
  needsSetup: boolean;
  emailEnabled: boolean;
  payments: { id: string; label: string; currencies?: string[] }[];
  /** Whether SMS or WhatsApp is set up. */
  texting: boolean;
  signin: { id: string; label: string }[];
  /** The spam check on public forms. */
  captcha: { script: string; global: string; siteKey: string } | null;
  analytics: { id: string; src?: string; attributes?: Record<string, string>; endpoint?: string; key?: string }[];
  papers: PublicPaper[];
  /** Present when the public schedule is hidden from this viewer. */
  scheduleHidden: boolean;
}

export type OwnSubmission = Omit<Submission, "reviewerIds"> & { reviews: AuthorReview[] };
export type Assignment = Pick<Submission, "id" | "number" | "title" | "abstract" | "keywords" | "topic" | "type" | "status" | "fileId" | "fileName"> & {
  authors: Submission["authors"] | null;
  review: Review | null;
};
export interface Workspace {
  /** Conferences on this server that the person belongs to. */
  conferences: { name: string; path: string }[];
  registration: Registration | null;
  submissions: OwnSubmission[];
  assignments: Assignment[];
  notifications: Notification[];
  bookmarks: string[];
  feedback: Feedback[];
  /** Only the parts this role may see are filled in. */
  organizer: null | {
    coupons: Coupon[];
    users: PublicUser[];
    registrations: Registration[];
    submissions: Submission[];
    reviews: Review[];
    messages: Message[];
    activity: Activity[];
    feedback: Feedback[];
  };
}
