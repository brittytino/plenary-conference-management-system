import { conferenceConfig } from "../conference.config.js";
import type { Content, Settings } from "./schema.js";

/** Settings for a new, real conference: nothing from the sample one, and nothing open yet. */
export function starterSettings(o: Partial<Settings> = {}, now = new Date()): Settings {
  const day = (n: number) => new Date(now.getTime() + n * 864e5).toISOString().slice(0, 10);
  return {
    ...conferenceConfig,
    name: "My conference", edition: "", tagline: "", description: "", about: "", startDate: day(180), endDate: day(181), submissionDeadline: day(90),
    city: "", country: "", venueName: "", venueAddress: "", venueInfo: "", mapUrl: "", travelInfo: "", visaInfo: "", contactEmail: "",
    topics: [], tracks: [], submissionsOpen: false, registrationOpen: false, schedulePublished: false, papersPublished: false, paymentInstructions: "",
    legalName: "", legalAddress: "", taxId: "", taxLines: [], invoicePrefix: "INV-", invoiceNote: "", upiId: "", signatoryName: "", signatoryTitle: "", website: "", linkedin: "",
    ...o,
  };
}
/** What a new edition takes over from an earlier conference. Speakers, sessions, dates and news stay behind. */
export const carryOver = (c: Content) => ({
  tickets: c.tickets.map(({ remaining: _r, ...t }) => ({ ...t, from: "", until: "" })),
  sponsors: c.sponsors, committee: c.committee, faqs: c.faqs, stays: c.stays, pages: c.pages,
});
