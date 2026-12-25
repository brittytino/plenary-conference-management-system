import type { Settings } from "./shared/schema.js";

/**
 * Your conference, in one file.
 *
 * These values are the defaults for a fresh install and for demo mode.
 * After setup, organizers can change all of them in Dashboard → Settings.
 */
export const conferenceConfig: Settings = {
  name: "Meridian 2027",
  edition: "4th International Conference on Human-Centred Technology",
  tagline: "Three days on technology that people can live with.",
  description:
    "Meridian brings together researchers, designers and engineers who build technology around people. Present new work, take part in hands-on workshops and meet the community behind it.",
  about:
    "Meridian started as a one-day workshop and is now an annual meeting for people working across computing, design and the social sciences.\n\nThe programme mixes peer-reviewed papers, invited keynotes and practical workshops. Every accepted paper gets a full presentation slot and time for questions, and the schedule leaves room for the conversations that happen between sessions.",
  startDate: "2027-09-16",
  endDate: "2027-09-18",
  timezone: "Europe/Lisbon",
  city: "Lisbon",
  country: "Portugal",
  venueName: "Riverside Congress Hall",
  venueAddress: "Waterfront district, Lisbon, Portugal",
  venueInfo:
    "The venue is on the waterfront, a short metro ride from the city centre. All rooms are step-free, and there is a quiet room open throughout the conference.",
  mapUrl: "https://www.openstreetmap.org/#map=14/38.7223/-9.1393",
  travelInfo:
    "Lisbon airport is about 20 minutes from the city centre by metro. We suggest booking accommodation early, since September is a busy month.",
  visaInfo:
    "Some visitors need a visa to enter Portugal. Once your registration is confirmed, contact us with your passport name and affiliation and we will send an invitation letter.",
  contactEmail: "hello@example.org",
  topics: [
    "Accessible and inclusive design",
    "AI and decision support",
    "Privacy and security",
    "Health and wellbeing",
    "Learning technologies",
    "Sustainable computing",
    "Civic and public technology",
    "Methods and theory",
  ],
  tracks: ["Main stage", "Research", "Practice"],
  submissionGuidelines:
    "Submit original work that is not under review elsewhere.\nFull papers run to 8 pages, short papers to 4 and posters to 2, not counting references.\nUse the conference template and upload a single PDF of up to 3 MB.\nRemove author names and affiliations from the PDF, because review is double-blind.\nAt least one author of each accepted paper must register and present.",
  templateDocxUrl: "/conference-template.docx",
  templateLatexUrl: "/conference-latex-template.zip",
  submissionsOpen: true,
  submissionDeadline: "2027-05-14",
  doubleBlind: true,
  registrationOpen: true,
  schedulePublished: true,
  certificatesEnabled: true,
  currency: "EUR",
  paymentInstructions:
    "Pay by bank transfer within 14 days and quote your registration code as the reference. We confirm your place when the payment arrives.",
  website: "",
  linkedin: "",
  theme: "coral",
};
