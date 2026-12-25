import { conferenceConfig } from "../conference.config.js";
import { quote } from "./pricing.js";
import { MAIN } from "./scope.js";
import { carryOver } from "./starter.js";
import type * as S from "./schema.js";

/* Everything here is fictional sample data. */

const at = (daysAgo: number, now = Date.now()) => new Date(now - daysAgo * 864e5).toISOString();
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

export function sampleContent(): Record<keyof S.Content, S.Rec[]> {
  const createdAt = at(40);
  const d1 = conferenceConfig.startDate;
  const [d2, d3] = [addDays(d1, 1), addDays(d1, 2)];
  const rows = <T extends object>(prefix: string, list: T[]) => list.map((r, i) => ({ ...r, id: `${prefix}-${i + 1}`, createdAt }));
  const ordered = <T extends object>(prefix: string, list: T[]) => rows(prefix, list.map((r, order) => ({ ...r, order })));

  const speakers = ordered<Omit<S.Speaker, "id" | "createdAt" | "order">>("spk", [
    ["Ines Carvalho", "Professor of Interaction Design", "Lakeside Institute", "Designing for the days when nothing works", true, "Ines studies how people cope when everyday systems fail, from ticket machines to hospital software."],
    ["Daniel Okafor", "Research Lead", "Northlight Lab", "What a model should admit it does not know", true, "Daniel works on decision support that shows its uncertainty in ways people can act on."],
    ["Mei Tanaka", "Director of Accessibility", "Openfield Studio", "Access is a design material", true, "Mei leads a team that builds products with disabled co-designers from the first sketch."],
    ["Lukas Brandt", "Security Researcher", "Kiel Systems Group", "Passwords after passwords", false, "Lukas looks at sign-in from the point of view of people who share devices."],
    ["Amara Diallo", "Health Informatics Fellow", "Sahel Health Network", "Clinics with patchy internet", false, "Amara builds record systems for clinics that lose power and signal every week."],
    ["Sofia Lindqvist", "Learning Scientist", "Aurora University", "When classrooms teach the software", false, "Sofia follows how teachers adapt tools far beyond what their makers planned."],
    ["Rafael Mendes", "Civic Technologist", "City Works Collective", "Forms are public spaces", false, "Rafael redesigns the paperwork that stands between people and public services."],
    ["Hana Novak", "Computing and Climate Fellow", "Morava Technical University", "Measuring the footprint of a feature", false, "Hana turns energy measurements into choices that product teams can make."],
  ].map(([name, role, org, talk, keynote, bio]) => ({ name, role, org, talk, keynote, bio, photoUrl: "", link: "" }) as never));

  const ses = (date: string, start: string, end: string, type: S.Session["type"], title: string, room: string, track: string, speakerIds: string[] = [], description = "", paperIds: string[] = []) => ({
    date, start, end, type, title, room, track, speakerIds, description, paperIds,
  });
  const sessions = rows("ses", [
    ses(d1, "08:30", "09:15", "Social", "Registration and coffee", "Foyer", ""),
    ses(d1, "09:15", "10:30", "Keynote", "Designing for the days when nothing works", "Auditorium", "Main stage", ["spk-1"], "What breakdowns teach us about the systems we rely on, and how to design for recovery first."),
    ses(d1, "11:00", "12:30", "Talk", "Paper session: trust and decision support", "Room A", "Research", ["spk-2"], "Papers on explanation, uncertainty and shared decisions.", ["sub-0", "sub-1"]),
    ses(d1, "11:00", "12:30", "Workshop", "Writing forms people can finish", "Studio 1", "Practice", ["spk-7"], "Bring a form from your own work. You will leave with a shorter one."),
    ses(d1, "12:30", "14:00", "Break", "Lunch", "Terrace", ""),
    ses(d1, "14:00", "15:30", "Talk", "Paper session: privacy in shared homes", "Room A", "Research", ["spk-4"], "Studies of devices, accounts and data that belong to more than one person."),
    ses(d1, "16:00", "17:15", "Panel", "Who gets to decide what is usable?", "Auditorium", "Main stage", ["spk-1", "spk-3", "spk-7"], "Three practitioners on evidence, power and disagreement."),
    ses(d1, "18:00", "20:00", "Social", "Welcome reception", "Lake deck", ""),
    ses(d2, "09:00", "10:15", "Keynote", "What a model should admit it does not know", "Auditorium", "Main stage", ["spk-2"], "Showing uncertainty in ways that help people act."),
    ses(d2, "10:45", "12:15", "Talk", "Paper session: health and care", "Room A", "Research", ["spk-5"], "Field studies from clinics, homes and community services.", ["sub-2", "sub-3"]),
    ses(d2, "10:45", "12:15", "Workshop", "Measure your product's energy use", "Studio 1", "Practice", ["spk-8"], "A hands-on introduction to energy profiling. Bring a laptop."),
    ses(d2, "12:15", "13:45", "Break", "Lunch", "Terrace", ""),
    ses(d2, "13:45", "15:15", "Poster", "Poster session", "Foyer", "Research", [], "Meet the authors and vote for the best poster."),
    ses(d2, "15:45", "17:00", "Talk", "Learning technologies in real classrooms", "Room B", "Practice", ["spk-6"], "How teachers bend tools to fit the day."),
    ses(d2, "19:30", "22:30", "Social", "Conference dinner", "Old Town", ""),
    ses(d3, "09:30", "10:45", "Keynote", "Access is a design material", "Auditorium", "Main stage", ["spk-3"], "What changes when access shapes the first sketch."),
    ses(d3, "11:15", "12:45", "Talk", "Paper session: methods and theory", "Room A", "Research", [], "New ways to study technology in use."),
    ses(d3, "11:15", "12:45", "Workshop", "Co-design with care", "Studio 1", "Practice", ["spk-3"], "Planning sessions that respect people's time and energy."),
    ses(d3, "14:00", "15:00", "Panel", "Best paper awards and closing", "Auditorium", "Main stage", ["spk-1"], "Awards, thanks and the next host city."),
  ]);

  return {
    speakers,
    sessions,
    tickets: ordered("tkt", [
      { name: "Student, India", description: "For students at Indian institutions. Bring your ID card.", price: 2500, currency: "", from: "", until: "", perks: ["All sessions", "Lunch and coffee", "Welcome reception"], quantity: 150, paymentUrl: "", active: true, featured: false },
      { name: "Delegate, India", description: "Full access for delegates based in India.", price: 7500, currency: "", from: "", until: "", perks: ["All sessions", "Lunch and coffee", "Welcome reception", "Conference dinner"], quantity: 400, paymentUrl: "", active: true, featured: true },
      { name: "International delegate", description: "Full access for delegates from other countries.", price: 250, currency: "USD", from: "", until: "", perks: ["All sessions", "Lunch and coffee", "Conference dinner", "Invitation letter for visas"], quantity: 200, paymentUrl: "", active: true, featured: false },
      { name: "Online", description: "Join from anywhere.", price: 0, currency: "", from: "", until: "", perks: ["Live streams", "Recordings for 30 days"], quantity: 0, paymentUrl: "", active: true, featured: false },
    ]),
    sponsors: ordered("spo", [
      { name: "Northlight Lab", tier: "Platinum", url: "", logoUrl: "" },
      { name: "Openfield Studio", tier: "Gold", url: "", logoUrl: "" },
      { name: "Lakeside Institute", tier: "Gold", url: "", logoUrl: "" },
      { name: "City Works", tier: "Silver", url: "", logoUrl: "" },
      { name: "Aurora University", tier: "Partner", url: "", logoUrl: "" },
    ]),
    committee: ordered("com", [
      { name: "Ines Carvalho", group: "General chairs", role: "General chair", org: "Lakeside Institute" },
      { name: "Tomas Reyes", group: "General chairs", role: "Co-chair", org: "Deccan University" },
      { name: "Noor Haddad", group: "Programme committee", role: "Programme chair", org: "Levant School of Design" },
      { name: "Peter Vance", group: "Programme committee", role: "Papers", org: "Northlight Lab" },
      { name: "Yuna Park", group: "Programme committee", role: "Workshops", org: "Hangang Institute" },
      { name: "Clara Moretti", group: "Local team", role: "Venue and access", org: "Lakeside Institute" },
      { name: "Samuel Osei", group: "Local team", role: "Volunteers", org: "Deccan University" },
    ]),
    faqs: ordered("faq", [
      { question: "Can I attend without presenting a paper?", answer: "Yes. Most people who come to the conference are not presenting." },
      { question: "Can I join online?", answer: "Yes. The Online ticket includes live streams of the main stage and recordings for 30 days." },
      { question: "How do I pay?", answer: "Register first. You will see payment instructions with your registration code, and we confirm your place when the payment arrives." },
      { question: "Can I change my submission after sending it?", answer: "Yes, until the deadline or until review starts. Open it from your dashboard." },
      { question: "Will I get a certificate?", answer: "Yes. Check in at the venue and your certificate will appear in your dashboard." },
    ]),
    announcements: rows("ann", [
      { title: "The call for papers is open", body: "Send us your full papers, short papers, posters and workshop proposals. The deadline and templates are on the call for papers page.", pinned: true },
      { title: "Three keynote speakers confirmed", body: "Ines Carvalho, Daniel Okafor and Mei Tanaka will open each day of the conference.", pinned: false },
      { title: "Quiet room and step-free access", body: "Every room is step-free and a quiet room will be open throughout. Tell us what you need when you register.", pinned: false },
    ]),
    stays: ordered("sta", [
      { name: "Lakeside Residency", price: "From ₹5,500 a night", distance: "5 minutes on foot", description: "Conference rate until the end of July. Mention the conference when you book.", url: "" },
      { name: "Garden City Rooms", price: "From ₹2,800 a night", distance: "15 minutes by metro", description: "Simple rooms, popular with students.", url: "" },
    ]),
    pages: ordered("pag", [
      { title: "Code of conduct", slug: "code-of-conduct", body: "Everyone at the conference deserves respect. We do not accept harassment in any form, in person or online.\n\nIf something happens, tell anyone at the registration desk or write to us. We will listen, keep what you say private and act on it." },
      { title: "Refund policy", slug: "refunds", body: "This is sample text. Replace it with your own policy.\n\nYou can cancel up to 30 days before the conference for a full refund. After that, you can pass your ticket to a colleague." },
      { title: "Privacy", slug: "privacy", body: "This is sample text. Replace it with your own policy.\n\nWe use your details to run the conference: registration, badges, papers and messages about the event. You can download your data or delete your account from your profile." },
    ]),
    dates: rows("dat", [
      { label: "Submission deadline", date: conferenceConfig.submissionDeadline, note: "Papers, posters and workshops" },
      { label: "Decisions sent", date: "2027-06-25", note: "" },
      { label: "Final versions due", date: "2027-07-23", note: "Accepted papers only" },
      { label: "Conference opens", date: d1, note: "Registration desk from 08:30" },
    ]),
  };
}

/** People, papers and registrations for demo mode. */
export function demoData(): Record<string, S.Rec[]> {
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = <T,>(l: readonly T[]) => l[Math.floor(rnd() * l.length)]!;
  const content = sampleContent();
  const tickets = content.tickets as S.Ticket[];
  const topics = conferenceConfig.topics;

  const user = (id: string, name: string, role: S.Role, affiliation: string, country: string, days: number): S.User => ({
    id, name, role, affiliation, country, createdAt: at(days), email: `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@example.org`, bio: "",
    expertise: role === "reviewer" ? [pick(topics), pick(topics)] : [],
  });
  const users: S.User[] = [
    { ...user("demo-organizer", "Noor Haddad", "organizer", "Levant School of Design", "Jordan", 60), admin: true },
    user("demo-chair", "Tomas Reyes", "chair", "Deccan University", "Spain", 59),
    user("demo-finance", "Meera Iyer", "finance", "Lakeside Institute", "India", 58),
    user("demo-editor", "Clara Moretti", "editor", "Lakeside Institute", "Italy", 57),
    user("demo-volunteer", "Arjun Nair", "volunteer", "Deccan University", "India", 20),
    user("demo-author", "Elena Petrova", "member", "Danube University", "Bulgaria", 30),
    user("demo-reviewer", "Peter Vance", "reviewer", "Northlight Lab", "Ireland", 55),
    user("rev-2", "Yuna Park", "reviewer", "Hangang Institute", "South Korea", 54),
    user("rev-3", "Samuel Osei", "reviewer", "Deccan University", "Ghana", 52),
    user("rev-4", "Greta Holm", "reviewer", "Fjord College", "Norway", 50),
  ];
  const first = ["Ana", "Ben", "Chidi", "Dina", "Emil", "Farah", "Goran", "Hugo", "Isla", "Jonas", "Kavya", "Leo", "Mira", "Nadia", "Oscar", "Priya", "Quinn", "Rosa", "Sven", "Talia"];
  const last = ["Almeida", "Bauer", "Costa", "Dubois", "Eriksen", "Fischer", "Gomes", "Hughes"];
  const orgs = ["Lakeside Institute", "Aurora University", "Danube University", "Fjord College", "City Works Collective", "Hangang Institute"];
  const countries = ["India", "India", "India", "Germany", "Singapore", "Brazil", "Kenya", "Japan"];
  for (let i = 0; i < 64; i++)
    users.push(user(`usr-${i}`, `${first[i % 20]} ${last[(i * 3 + Math.floor(i / 20)) % 8]}`, "member", pick(orgs), pick(countries), Math.floor(rnd() ** 1.6 * 28)));

  const code = (i: number) => `DEMO-${String(1000 + i)}-MRDN`;
  let invoices = 0;
  const registrations: S.Registration[] = users
    .filter((u) => u.id.startsWith("usr-") || u.id === "demo-author")
    .map((u, i) => {
      const t = tickets[rnd() < 0.15 ? 3 : u.country !== "India" ? 2 : rnd() < 0.4 ? 0 : 1]!;
      const q = quote(t, null, conferenceConfig);
      const paid = q.total === 0 || u.id === "demo-author" || rnd() < 0.7;
      const n = q.total && paid ? ++invoices : 0;
      return {
        id: `reg-${i}`, createdAt: u.createdAt, userId: u.id, email: u.email, badgeName: u.name, affiliation: u.affiliation, country: u.country,
        ticketId: t.id, ticketName: t.name, price: q.total, quote: q, code: code(i), billingName: "", billingAddress: "", billingTaxId: "", coupon: "", refunded: false, paidVia: n ? "manual" : "", reference: !paid && rnd() < 0.5 ? `UPI ${400000000000 + i * 7919}` : "",
        invoice: n ? { number: `${conferenceConfig.invoicePrefix}${String(n).padStart(4, "0")}`, date: u.createdAt.slice(0, 10), seller: { name: conferenceConfig.legalName, address: conferenceConfig.legalAddress, taxId: conferenceConfig.taxId, note: "" } } : null, dietary: pick(["", "", "Vegetarian", "Vegan", "Gluten-free"]), accessibility: "",
        status: paid ? "confirmed" : "pending", checkedInAt: null,
      };
    });

  const titles = [
    "Showing doubt: confidence cues in triage software", "Shared tablets, separate lives", "A field study of offline-first health records",
    "Teachers as toolmakers", "Low-energy defaults in mobile apps", "Plain language for benefit applications", "Co-design with people who stammer",
    "Consent dialogs in family accounts", "Measuring recovery after failure", "Captions that keep up", "Notes toward a theory of repair",
    "Voice interfaces in noisy kitchens", "Trusting the second opinion", "Maps for people who avoid stairs", "What peer reviewers skip",
    "Smart meters and small kitchens", "Reading level and medical chat", "Designing for shift workers",
  ];
  const reviewers = users.filter((u) => u.role === "reviewer");
  const submissions: S.Submission[] = titles.map((title, i) => {
    const owner = i === 0 || i === 9 ? users.find((u) => u.id === "demo-author")! : users[10 + i * 3]!;
    const status: S.SubmissionStatus = i === 0 ? "accepted" : i < 5 ? "accepted" : i < 8 ? "rejected" : i < 14 ? "under_review" : "submitted";
    return {
      id: `sub-${i}`, number: 101 + i, createdAt: at(26 - i * 1.4), ownerId: owner.id, title, topic: topics[i % topics.length]!,
      type: (["Full paper", "Short paper", "Poster", "Full paper"] as const)[i % 4]!, keywords: ["field study", "design"],
      abstract: `This paper reports on ${title.toLowerCase()}. We describe the setting, the people who took part and the methods we used, and we discuss what the findings mean for designers and researchers working on ${topics[i % topics.length]!.toLowerCase()}.`,
      authors: [{ name: owner.name, email: owner.email, affiliation: owner.affiliation }],
      status, decisionNote: status === "accepted" ? "Congratulations. Please address the reviewers' comments in the final version." : "", decidedAt: i < 8 ? at(2) : null,
      reviewerIds: status === "submitted" ? [] : [reviewers[i % 4]!.id, reviewers[(i + 1) % 4]!.id], fileId: null, fileName: "", cameraReadyId: null, cameraReadyName: "",
    };
  });
  const reviews: S.Review[] = submissions.flatMap((p, i) =>
    p.reviewerIds.filter((_, k) => i < 8 || (k === 0 && i % 2 === 1)).map((reviewerId) => {
      const good = p.status !== "rejected";
      const sc = () => Math.min(5, Math.max(1, (good ? 4 : 2) + Math.floor(rnd() * 2)));
      return {
        id: `${p.id}-${reviewerId}`, createdAt: at(4), submissionId: p.id, reviewerId, originality: sc(), quality: sc(), clarity: sc(), relevance: sc(),
        recommendation: good ? pick(["accept", "weak_accept"] as const) : pick(["reject", "weak_reject"] as const), confidence: 4,
        comments: good ? "A clear study with a useful contribution. The discussion would be stronger with more detail on how participants were recruited." : "The topic matters, but the method section leaves out too much for readers to judge the findings.",
        confidential: "",
      };
    }),
  );
  return {
    ...content,
    site: [{ id: "installed", createdAt: at(60), value: true } as S.Rec],
    conferences: [{ ...MAIN, createdAt: at(60) }, { id: "harbour", createdAt: at(10), slug: "harbour-health", listed: true } as S.ConferenceRecord],
    members: users.map((u) => ({ id: u.id, createdAt: u.createdAt, role: u.role }) as S.Membership),
    ...Object.fromEntries(Object.entries({
      ...carryOver(content as unknown as S.Content),
      members: [{ id: "demo-chair", createdAt: at(10), role: "organizer" } as S.Membership],
      settings: [{ id: "main", createdAt: at(10), value: {
        ...conferenceConfig, name: "Harbour Health 2028", edition: "1st National Meeting on Community Health Technology", tagline: "Two days on care that reaches everyone.", theme: "ocean",
        description: "Harbour Health brings together clinics, public health teams and engineers from across India.", startDate: "2028-02-10", endDate: "2028-02-11", submissionDeadline: "2027-10-29",
        city: "Kochi", venueName: "Harbour Hall", venueAddress: "Marine Drive, Kochi, Kerala, India", schedulePublished: false, invoicePrefix: "HH28-",
      } } as S.Rec],
    }).map(([n, rows]) => [`harbour/${n}`, rows])),
    settings: [{ id: "main", createdAt: at(60), value: conferenceConfig } as S.Rec],
    counters: [{ id: "submissions", createdAt: at(1), value: 118 } as S.Rec, { id: "invoices", createdAt: at(1), value: invoices } as S.Rec],
    coupons: [{ id: "cou-1", createdAt: at(20), code: "SPEAKER25", percent: 25, limit: 40, until: "", ticketIds: [], note: "For invited speakers" } as S.Coupon],
    questions: [
      { id: "que-1", createdAt: at(1), sessionId: "ses-2", userId: "usr-1", name: "Ben Dubois", text: "How do you study breakdowns without causing them?", votes: ["usr-2", "usr-3", "usr-4"], answered: false } as S.Question,
    ],
    users, registrations, submissions, reviews,
    bookmarks: [{ id: "demo-author", createdAt: at(3), value: ["ses-2", "ses-3", "ses-9"] } as S.Rec],
    messages: [
      { id: "msg-1", createdAt: at(0.2), name: "Jonas Keller", email: "jonas@example.org", subject: "Group registration", body: "We are a team of eight. Can we pay with a single transfer?", status: "new" } as S.Message,
      { id: "msg-2", createdAt: at(1.5), name: "Rita Sousa", email: "rita@example.org", subject: "Hearing loop", body: "Is there a hearing loop in the auditorium?", status: "new" } as S.Message,
    ],
    notifications: [
      { id: "ntf-1", createdAt: at(2), userId: "demo-author", title: "Decision on paper #101", body: "Your paper was accepted. The reviews are in your dashboard.", link: "/dashboard/submissions", read: false } as S.Notification,
      { id: "ntf-2", createdAt: at(3), userId: "demo-reviewer", title: "New paper to review", body: "You have papers waiting for a review.", link: "/dashboard/reviews", read: false } as S.Notification,
    ],
    activity: [
      { id: "act-1", createdAt: at(0.3), actor: "Ana Almeida", text: "registered for Delegate, India" } as S.Activity,
      { id: "act-2", createdAt: at(0.8), actor: "Peter Vance", text: "reviewed #110" } as S.Activity,
      { id: "act-3", createdAt: at(2), actor: "Noor Haddad", text: "accepted #101" } as S.Activity,
    ],
    feedback: [],
  };
}
