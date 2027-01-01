#!/usr/bin/env node
// Loads a fictional demo workspace through the public API, so every record passes the same rules, permissions, audit
// and history as one made by hand. Node 22, no dependencies. Normally run by `docker compose run --rm demo`.
//
// Environment:
//   API_URL        where the API answers, such as http://api:3001 (inside the stack) or https://localhost
//   WEB_ORIGIN     the site's origin, sent as Origin on every change (CSRF protection)
//   DEMO_EMAIL, DEMO_PASSWORD   the demo Owner, created beforehand by `operator create-demo-account`
//   MAILPIT_URL    optional. When set (local mail catcher), three teammates are invited and join through the links in
//                  their invitation emails. Without it no invitation is sent and the Owner holds every record.
//
// Every person, company, address and phone number is invented. Email addresses use the reserved .example domain and
// phone numbers the UK range set aside for drama (020 7946 0xxx), so nothing reaches a real person.
// Runs once per Owner: when the demo workspace exists it only adds the meetings, tickets, segments and consents
// that it lacks.
import { randomUUID } from "node:crypto";

const env = (name, fallback) => {
  const value = process.env[name] ?? fallback;
  if (!value) {
    console.error(`Set ${name}.`);
    process.exit(2);
  }
  return value;
};
const API = env("API_URL").replace(/\/$/, "");
const ORIGIN = new URL(env("WEB_ORIGIN")).origin;
const OWNER = { email: env("DEMO_EMAIL"), password: env("DEMO_PASSWORD") };
const MAILPIT = env("MAILPIT_URL", "-").replace(/\/$/, "");
const invites = MAILPIT !== "-";
const WORKSPACE = "Fernhill & Wren";

// ---------------------------------------------------------------------------------------------------------------
// HTTP: one cookie jar and CSRF token per person; waits out 429 answers instead of failing.

class ApiError extends Error {
  constructor(method, path, status, body) {
    super(`${method} ${path} answered ${status}: ${JSON.stringify(body?.error ?? body).slice(0, 400)}`);
    this.status = status;
    this.code = body?.error?.code;
  }
}

class Session {
  cookies = new Map();
  csrf = undefined;

  async request(method, path, body, headers = {}) {
    for (let attempt = 0; ; attempt += 1) {
      const all = { Accept: "application/json", ...headers };
      if (this.cookies.size) all.Cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
      if (method !== "GET") {
        all.Origin = ORIGIN;
        if (this.csrf) all["X-CSRF-Token"] = this.csrf;
        if (body !== undefined) all["Content-Type"] = "application/json";
      }
      const response = await fetch(`${API}${path}`, { method, headers: all, body: body === undefined ? undefined : JSON.stringify(body) });
      for (const cookie of response.headers.getSetCookie()) {
        const [pair] = cookie.split(";");
        const at = pair.indexOf("=");
        const name = pair.slice(0, at).trim();
        const value = pair.slice(at + 1).trim();
        if (/max-age=0|expires=thu, 01 jan 1970/i.test(cookie) || value === "") this.cookies.delete(name);
        else this.cookies.set(name, value);
      }
      if (response.status === 429 && attempt < 20) {
        const wait = Math.min(Number(response.headers.get("retry-after")) || 5, 60);
        process.stdout.write(`  (rate limit: waiting ${wait} s)\n`);
        await new Promise((resolve) => setTimeout(resolve, wait * 1000));
        continue;
      }
      const text = await response.text();
      const json = text ? JSON.parse(text) : null;
      if (!response.ok) throw new ApiError(method, path, response.status, json);
      return json?.data ?? json;
    }
  }

  get = (path) => this.request("GET", path);
  post = (path, body, headers) => this.request("POST", path, body, headers);
  put = (path, body) => this.request("PUT", path, body);
  patch = (path, body) => this.request("PATCH", path, body);

  async start() {
    this.csrf = (await this.get("/api/v1/auth/csrf")).token;
    return this;
  }

  async signIn(email, password) {
    await this.start();
    await this.post("/api/v1/auth/login", { email, password });
    // A new session comes with a new CSRF token.
    await this.start();
    return this;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Time helpers. Activities are dated in the past; tasks and close dates around today.

const DAY = 86_400_000;
const at = (daysAgo, hour = 10, minute = 0) => {
  const date = new Date(Date.now() - daysAgo * DAY);
  date.setUTCHours(hour, minute, 0, 0);
  // Never more than 5 minutes ahead of the server's clock (BR-ENG-010).
  return new Date(Math.min(date.getTime(), Date.now() - 60_000)).toISOString();
};
const dueIn = (days, hour = 15) => {
  const date = new Date(Date.now() + days * DAY);
  date.setUTCHours(hour, 0, 0, 0);
  return date.toISOString();
};
const dateIn = (days) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
let phoneSerial = 0;
const slug = (text) => text.normalize("NFD").toLowerCase().replace(/[^a-z]+/g, "");
const address = (first, last, domain) => `${slug(first)}.${slug(last)}@${domain}`;
const phone = () => `+44 20 7946 0${String(100 + (phoneSerial++ % 900)).padStart(3, "0")}`;

// ---------------------------------------------------------------------------------------------------------------
// The demo company: Fernhill & Wren, a small London design and web agency selling to local businesses.

const TEAMMATES = [
  { key: "priya", name: "Priya Nandakumar", email: "priya.nandakumar@fernhillwren.example", role: "MANAGER" },
  { key: "tomas", name: "Tomás Reyes", email: "tomas.reyes@fernhillwren.example", role: "REP" },
  { key: "hannah", name: "Hannah Becker", email: "hannah.becker@fernhillwren.example", role: "REP" },
];

const COMPANIES = [
  { key: "oakridge", name: "Oakridge Dental Practice", domain: "oakridge-dental.example", industry: "Healthcare", owner: "tomas", address: "14 Canonbury Lane, London N1 2AS" },
  { key: "bramble", name: "Bramble & Rye Bakery", domain: "brambleandrye.example", industry: "Food and drink", owner: "hannah", address: "3 Market Row, London SE15 4QT" },
  { key: "kestrel", name: "Kestrel Logistics", domain: "kestrel-logistics.example", industry: "Logistics", owner: "priya", address: "Unit 7, Riverside Park, London E16 2QA" },
  { key: "lumen", name: "Lumen Physiotherapy", domain: "lumenphysio.example", industry: "Healthcare", owner: "tomas", address: "88 Holloway Road, London N7 8JG" },
  { key: "copperleaf", name: "Copperleaf Interiors", domain: "copperleaf.example", industry: "Retail", owner: "hannah", address: "21 Bermondsey Street, London SE1 3XF" },
  { key: "northgate", name: "Northgate Accountants", domain: "northgate-accounts.example", industry: "Professional services", owner: "owner", address: "5 Cheapside Court, London EC2V 6AA" },
  { key: "saltmarsh", name: "Saltmarsh Cycles", domain: "saltmarshcycles.example", industry: "Retail", owner: "tomas", address: "112 Mare Street, London E8 3SG" },
  { key: "greenway", name: "Greenway Property Lettings", domain: "greenway-lettings.example", industry: "Real estate", owner: "priya", address: "40 Upper Street, London N1 0PN" },
  { key: "atlas", name: "Atlas Fitness Studios", domain: "atlasfitness.example", industry: "Fitness", owner: "hannah", address: "9 Kingsland Road, London E2 8AA" },
  { key: "morrow", name: "Morrow Legal LLP", domain: "morrowlegal.example", industry: "Legal", owner: "owner", address: "2 Gray's Inn Square, London WC1R 5JA" },
  { key: "halcyon", name: "Halcyon Tea Rooms", domain: "halcyontea.example", industry: "Food and drink", owner: "tomas", address: "17 Church Street, London N16 0LU" },
  { key: "vantage", name: "Vantage Engineering", domain: "vantage-eng.example", industry: "Manufacturing", owner: "priya", address: "Bay 3, Thames Works, London SE28 0BF" },
];

const CONTACTS = [
  ["oakridge", "Amara", "Okafor", "Practice Manager", true],
  ["oakridge", "Daniel", "Hughes", "Principal Dentist", false],
  ["bramble", "Sofia", "Marchetti", "Co-founder", true],
  ["bramble", "Ewan", "Fraser", "Co-founder", false],
  ["kestrel", "Grace", "Adeyemi", "Operations Director", true],
  ["kestrel", "Liam", "O'Connell", "IT Manager", false],
  ["kestrel", "Nadia", "Haddad", "Marketing Lead", false],
  ["lumen", "Oliver", "Grant", "Clinic Owner", true],
  ["copperleaf", "Isla", "Pemberton", "Creative Director", true],
  ["copperleaf", "Raj", "Malhotra", "Finance Manager", false],
  ["northgate", "Catherine", "Doyle", "Managing Partner", true],
  ["northgate", "Ben", "Whitaker", "Office Manager", false],
  ["saltmarsh", "Jonah", "Clarke", "Owner", true],
  ["greenway", "Fatima", "Rahman", "Lettings Director", true],
  ["greenway", "Marcus", "Bell", "Marketing Executive", false],
  ["atlas", "Chloe", "Nwosu", "Studio Manager", true],
  ["atlas", "Ryan", "Doherty", "Head Coach", false],
  ["morrow", "Eleanor", "Vance", "Senior Partner", true],
  ["halcyon", "Mei", "Lin", "Owner", true],
  ["vantage", "Patrick", "Sullivan", "Commercial Director", true],
  ["vantage", "Anika", "Shah", "Procurement Lead", false],
  [null, "Harriet", "Cole", "Freelance Copywriter", false],
].map(([company, firstName, lastName, jobTitle, primary]) => ({ company, firstName, lastName, jobTitle, primary }));

// Deals: stage is where they end up. Won and Lost deals pass through the Open stages first, so the funnel, stage
// durations and deal history have something to show.
const DEALS = [
  { title: "Website redesign", company: "oakridge", owner: "tomas", amount: "8400", stage: "Negotiation", close: 12 },
  { title: "Online booking integration", company: "lumen", owner: "tomas", amount: "3200", stage: "Proposal", close: 21 },
  { title: "Brand refresh and packaging", company: "bramble", owner: "hannah", amount: "6500", stage: "Qualified", close: 35 },
  { title: "Fleet tracking dashboard", company: "kestrel", owner: "priya", amount: "18500", stage: "Proposal", close: 28 },
  { title: "E-commerce shop", company: "copperleaf", owner: "hannah", amount: "12750", stage: "Negotiation", close: 9 },
  { title: "Client portal", company: "northgate", owner: "owner", amount: "9800", stage: "New", close: 60 },
  { title: "Spring campaign landing pages", company: "saltmarsh", owner: "tomas", amount: "2400", stage: "Won", closing: "2250" },
  { title: "Property search website", company: "greenway", owner: "priya", amount: "15000", stage: "Won", closing: "15000" },
  { title: "Class timetable app", company: "atlas", owner: "hannah", amount: "7200", stage: "Lost", reason: "Chose a ready-made booking platform with a monthly fee." },
  { title: "Website maintenance retainer", company: "morrow", owner: "owner", amount: "4800", stage: "Won", closing: "4800" },
  { title: "Menu and ordering site", company: "halcyon", owner: "tomas", amount: "2900", stage: "Qualified", close: 40 },
  { title: "Product catalogue and quote tool", company: "vantage", owner: "priya", amount: "22000", stage: "Negotiation", close: 18 },
  { title: "Recruitment microsite", company: "kestrel", owner: "priya", amount: "3600", stage: "Lost", reason: "Budget moved to next financial year." },
  { title: "Newsletter templates", company: "bramble", owner: "hannah", amount: "1200", stage: "Won", closing: "1200" },
  { title: "Accessibility audit", company: "lumen", owner: "tomas", amount: "1800", stage: "New", close: 45 },
];

// Leads: status is where they end up; "convert" turns a qualified lead into a contact, company and deal.
const LEADS = [
  { firstName: "Theo", lastName: "Barnes", companyName: "Barnes & Daughter Butchers", source: "WALK_IN", owner: "hannah", status: "NEW" },
  { firstName: "Lucia", lastName: "Romero", companyName: "Romero Language School", source: "WEBSITE", owner: "tomas", status: "CONTACTED" },
  { firstName: "Samuel", lastName: "Osei", companyName: "Osei Architects", source: "REFERRAL", owner: "priya", status: "QUALIFIED" },
  { firstName: "Ivy", lastName: "Chambers", companyName: "Chambers Florist", source: "SOCIAL_MEDIA", owner: "hannah", status: "CONTACTED" },
  { firstName: "Arjun", lastName: "Kapoor", companyName: "Kapoor Pharmacy", source: "EVENT", owner: "tomas", status: "NEW" },
  { firstName: "Megan", lastName: "Lloyd", companyName: "Lloyd Yoga", source: "ADVERTISING", owner: "hannah", status: "DISQUALIFIED", reason: "Looking for a free template, not a custom site." },
  { firstName: "George", lastName: "Fitzgerald", companyName: "Fitzgerald Wine Merchants", source: "REFERRAL", owner: "priya", status: "CONVERTED", deal: { title: "Wine club website", amount: "5400", stage: "Qualified" } },
  { firstName: "Zara", lastName: "Ahmed", companyName: "Ahmed Opticians", source: "PHONE", owner: "tomas", status: "CONVERTED", deal: { title: "Appointment booking site", amount: "3900", stage: "Proposal" } },
  { firstName: "Callum", lastName: "Reid", companyName: null, source: "WEBSITE", owner: "owner", status: "NEW" },
  { firstName: "Elena", lastName: "Petrova", companyName: "Petrova Translation", source: "EMAIL", owner: "hannah", status: "QUALIFIED" },
  { firstName: "Noah", lastName: "Turner", companyName: "Turner Garage", source: "PARTNER", owner: "tomas", status: "DISQUALIFIED", reason: "Outside our service area." },
  { firstName: "Rosa", lastName: "Delgado", companyName: "Delgado Catering", source: "EVENT", owner: null, status: "NEW" },
];

const ACTIVITY_LINES = {
  CALL: ["Discovery call", "Follow-up call about scope", "Call to review the proposal", "Quick check-in call"],
  EMAIL: ["Sent the proposal", "Shared case studies", "Sent revised estimate", "Answered questions on hosting"],
  MEETING: ["Kick-off meeting at their office", "Design workshop", "Proposal walkthrough", "Site visit"],
  NOTE: ["Prefers email over calls", "Decision expected after the board meeting", "Budget confirmed for this quarter", "Competitor quoted lower but slower"],
};
// Meetings by days from now (weekends move to Monday), start hour and minutes long; an outcome only for past ones.
const MEETINGS = [
  ["Kick-off meeting", -8, 10, 60, "COMPLETED"],
  ["Design review", -6, 14, 45, "COMPLETED"],
  ["Introduction call", -5, 11, 30, "NO_SHOW"],
  ["Proposal walkthrough", -1, 15, 45, "COMPLETED"],
  ["Site visit", 1, 9, 90],
  ["Content planning", 2, 13, 60],
  ["Contract questions", 3, 10, 30],
  ["Homepage workshop", 5, 11, 120],
  ["Launch check", 8, 14, 45],
  ["Quarterly review", 12, 10, 60],
];
// Tickets with the statuses they pass through, in the order they came in.
const TICKETS = [
  ["Invoice shows the old address", "LOW", ["PENDING", "RESOLVED", "CLOSED"]],
  ["Newsletter sign-up sends two emails", "NORMAL", ["RESOLVED"]],
  ["How do I change our opening hours?", "LOW", ["RESOLVED"]],
  ["Contact form does not arrive", "URGENT", []],
  ["Photos look blurred on phones", "NORMAL", ["PENDING"]],
  ["Please add a second user", "NORMAL", []],
  ["Booking page shows the wrong prices", "HIGH", []],
  ["Domain renewal: what do we need to do?", "LOW", ["PENDING"]],
];
// Saved groups of people; the conditions are those of the form on the Segments page.
const SEGMENTS = [
  ["Decision makers", "CONTACT", "or", [["jobTitle", "contains", "Owner"], ["jobTitle", "contains", "Director"], ["jobTitle", "contains", "Partner"], ["jobTitle", "contains", "Founder"]]],
  ["Marketing contacts", "CONTACT", "or", [["jobTitle", "contains", "Marketing"], ["jobTitle", "contains", "Creative"]]],
  ["Open leads from the website and referrals", "LEAD", "and", [["source", "in", ["WEBSITE", "REFERRAL"]], ["status", "in", ["NEW", "CONTACTED", "QUALIFIED"]]]],
];
// Who said what about messages, by last name; several answers on a channel leave a history.
const CONSENTS = [
  ["Okafor", "EMAIL", ["SUBSCRIBED"]],
  ["Okafor", "WHATSAPP", ["UNSUBSCRIBED"]],
  ["Marchetti", "EMAIL", ["SUBSCRIBED"]],
  ["Adeyemi", "EMAIL", ["SUBSCRIBED", "UNSUBSCRIBED"]],
  ["Haddad", "EMAIL", ["SUBSCRIBED"]],
  ["Haddad", "WHATSAPP", ["SUBSCRIBED"]],
  ["Grant", "EMAIL", ["UNSUBSCRIBED"]],
  ["Pemberton", "EMAIL", ["SUBSCRIBED"]],
  ["Doyle", "EMAIL", ["UNSUBSCRIBED", "SUBSCRIBED"]],
  ["Lin", "WHATSAPP", ["SUBSCRIBED"]],
];
// Targets in working minutes, long enough that the daily refresh of the dates keeps most tickets in time.
const TARGETS = [["URGENT", 960, 2400], ["HIGH", 960, 2880], ["NORMAL", 1440, 3840], ["LOW", 2400, 4800]];
const DESCRIPTIONS = [
  "Went through goals, timeline and who signs off. Next step agreed.",
  "They want to launch before the summer. Content is mostly ready.",
  "Asked for two options: a fixed price and a phased plan.",
  "",
];

// ---------------------------------------------------------------------------------------------------------------

async function main() {
  console.log(`Loading the demo workspace through ${API}`);
  const owner = await new Session().signIn(OWNER.email, OWNER.password);
  const existing = await owner.get("/api/v1/workspaces");
  const loaded = existing.find((w) => w.name === WORKSPACE);
  if (loaded) {
    console.log(`"${WORKSPACE}" already exists for ${OWNER.email}.`);
    await addLaterParts(owner, `/api/v1/workspaces/${loaded.id}`);
    return;
  }

  const created = await owner.post(
    "/api/v1/workspaces",
    { name: WORKSPACE, currency: "GBP", timezone: "Europe/London", defaultPhoneRegion: "GB" },
    { "Idempotency-Key": randomUUID() },
  );
  const ws = `/api/v1/workspaces/${created.id}`;
  console.log(`Workspace "${WORKSPACE}" created.`);

  // People. Each gets their own session, so the timeline shows who did what.
  const sessions = { owner };
  if (invites) {
    for (const mate of TEAMMATES) {
      await owner.post(`${ws}/invitations`, { email: mate.email, role: mate.role });
      const token = await invitationToken(mate.email);
      const guest = await new Session().start();
      await guest.post("/api/v1/invitations/join", { token, name: mate.name, password: OWNER.password });
      sessions[mate.key] = await new Session().signIn(mate.email, OWNER.password);
    }
    console.log(`Teammates joined: ${TEAMMATES.map((m) => `${m.name} (${m.role.toLowerCase()})`).join(", ")}.`);
  } else {
    console.log("No MAILPIT_URL: no invitations sent; the Owner holds every record.");
  }
  const members = new Map();
  for (const m of await owner.get(`${ws}/memberships?limit=100`)) members.set(m.email.toLowerCase(), m.membershipId);
  const memberOf = (key) => {
    const email = key === "owner" ? OWNER.email : TEAMMATES.find((m) => m.key === key)?.email;
    return (email && members.get(email.toLowerCase())) ?? members.get(OWNER.email.toLowerCase());
  };
  const actor = (key) => sessions[key] ?? owner;

  if (invites) {
    const sales = await owner.post(`${ws}/teams`, { name: "New business" });
    await owner.put(`${ws}/teams/${sales.teamId}/members/${memberOf("priya")}`, { isManager: true });
    await owner.put(`${ws}/teams/${sales.teamId}/members/${memberOf("tomas")}`, { isManager: false });
    await owner.put(`${ws}/teams/${sales.teamId}/members/${memberOf("hannah")}`, { isManager: false });
    const accounts = await owner.post(`${ws}/teams`, { name: "Accounts" });
    // Only a member with the Manager role may manage a team.
    await owner.put(`${ws}/teams/${accounts.teamId}/members/${memberOf("priya")}`, { isManager: true });
    await owner.put(`${ws}/teams/${accounts.teamId}/members/${memberOf("hannah")}`, { isManager: false });
    console.log("Teams: New business, Accounts.");
  }

  // Pipeline: the workspace's own when it has one, otherwise the standard stages.
  let [pipeline] = await owner.get(`${ws}/pipelines`);
  if (!pipeline) {
    pipeline = await owner.post(`${ws}/pipelines`, {
      name: "New business",
      stages: [
        { name: "New", category: "OPEN", probability: 10 },
        { name: "Qualified", category: "OPEN", probability: 25 },
        { name: "Proposal", category: "OPEN", probability: 50 },
        { name: "Negotiation", category: "OPEN", probability: 75 },
        { name: "Won", category: "WON", probability: 100 },
        { name: "Lost", category: "LOST", probability: 0 },
      ],
    });
  }
  const stages = new Map(pipeline.stages.map((s) => [s.name, s]));
  const stageId = (name) => {
    const found = stages.get(name) ?? pipeline.stages.find((s) => s.category === { Won: "WON", Lost: "LOST" }[name]);
    if (!found) throw new Error(`The pipeline has no stage "${name}".`);
    return found.id;
  };
  const openStages = pipeline.stages.filter((s) => s.category === "OPEN").map((s) => s.name);
  console.log(`Pipeline "${pipeline.name}": ${pipeline.stages.map((s) => s.name).join(", ")}.`);

  // Companies and contacts.
  const companies = new Map();
  for (const c of COMPANIES) {
    const company = await owner.post(`${ws}/companies`, {
      name: c.name,
      domain: c.domain,
      website: `https://www.${c.domain}`,
      industry: c.industry,
      phone: phone(),
      address: c.address,
      ownerMembershipId: memberOf(c.owner),
    });
    companies.set(c.key, { ...company, owner: c.owner });
  }
  const contacts = [];
  for (const p of CONTACTS) {
    const company = p.company ? companies.get(p.company) : undefined;
    const domain = p.company ? COMPANIES.find((c) => c.key === p.company).domain : "freelance.example";
    const contact = await owner.post(`${ws}/contacts`, {
      firstName: p.firstName,
      lastName: p.lastName,
      email: address(p.firstName, p.lastName, domain),
      phone: phone(),
      jobTitle: p.jobTitle,
      ...(company ? { companyId: company.id } : {}),
      ownerMembershipId: memberOf(company?.owner ?? "owner"),
    });
    contacts.push({ ...contact, company: p.company, primary: p.primary, owner: company?.owner ?? "owner" });
  }
  console.log(`${companies.size} companies and ${contacts.length} contacts.`);

  // Deals, moved stage by stage to where they end up.
  const deals = [];
  for (const d of DEALS) {
    const company = companies.get(d.company);
    const people = contacts.filter((c) => c.company === d.company).slice(0, 2);
    const closed = d.stage === "Won" || d.stage === "Lost";
    const path = closed ? openStages.slice(0, 3) : openStages.slice(0, Math.max(1, openStages.indexOf(d.stage) + 1));
    let deal = await owner.post(`${ws}/deals`, {
      title: d.title,
      amount: d.amount,
      pipelineId: pipeline.id,
      stageId: stageId(path[0] ?? d.stage),
      companyId: company.id,
      contacts: people.map((c, i) => ({ contactId: c.id, isPrimary: i === 0, relationshipLabel: c.jobTitle ?? undefined })),
      ownerMembershipId: memberOf(d.owner),
      expectedCloseDate: d.close === undefined ? dateIn(-5) : dateIn(d.close),
    });
    for (const next of path.slice(1)) {
      deal = await owner.post(`${ws}/deals/${deal.id}/move`, { expectedVersion: deal.version, targetStageId: stageId(next) });
    }
    if (d.stage === "Won") {
      deal = await owner.post(`${ws}/deals/${deal.id}/move`, { expectedVersion: deal.version, targetStageId: stageId("Won"), closingAmount: d.closing });
    } else if (d.stage === "Lost") {
      deal = await owner.post(`${ws}/deals/${deal.id}/move`, { expectedVersion: deal.version, targetStageId: stageId("Lost"), lostReason: d.reason });
    }
    deals.push({ ...deal, owner: d.owner, company: d.company });
  }
  console.log(`${deals.length} deals (${DEALS.filter((d) => d.stage === "Won").length} won, ${DEALS.filter((d) => d.stage === "Lost").length} lost).`);

  // Leads through their statuses; two are converted into a contact, a company and a deal.
  const leads = [];
  for (const [i, l] of LEADS.entries()) {
    const email = address(l.firstName, l.lastName, `${slug(l.companyName ?? "home")}.example`);
    let lead = await owner.post(`${ws}/leads`, {
      firstName: l.firstName,
      lastName: l.lastName,
      ...(l.companyName ? { companyName: l.companyName } : {}),
      email,
      ...(i % 3 === 0 ? { phone: phone() } : {}),
      source: l.source,
      ...(l.owner ? { ownerMembershipId: memberOf(l.owner) } : {}),
    });
    const steps = { NEW: [], CONTACTED: ["CONTACTED"], QUALIFIED: ["CONTACTED", "QUALIFIED"], CONVERTED: ["CONTACTED", "QUALIFIED"], DISQUALIFIED: ["CONTACTED"] }[l.status];
    for (const toStatus of steps) {
      lead = await owner.post(`${ws}/leads/${lead.id}/transition`, { expectedVersion: lead.version, toStatus });
    }
    if (l.status === "DISQUALIFIED") {
      lead = await owner.post(`${ws}/leads/${lead.id}/transition`, { expectedVersion: lead.version, toStatus: "DISQUALIFIED", reason: l.reason });
    }
    if (l.status === "CONVERTED") {
      const result = await owner.post(
        `${ws}/leads/${lead.id}/convert`,
        {
          contact: { mode: "create", fields: { firstName: l.firstName, lastName: l.lastName, email } },
          company: { mode: "create", fields: { name: l.companyName } },
          deal: { title: l.deal.title, amount: l.deal.amount, pipelineId: pipeline.id, stageId: stageId(l.deal.stage) },
        },
        { "Idempotency-Key": randomUUID() },
      );
      deals.push({ id: result.dealId, stage: { category: "OPEN" }, owner: l.owner, company: null });
    }
    leads.push({ ...lead, owner: l.owner ?? "owner", status: l.status });
  }
  console.log(`${leads.length} leads (${LEADS.filter((l) => l.status === "CONVERTED").length} converted, ${LEADS.filter((l) => l.status === "DISQUALIFIED").length} disqualified).`);

  // Activities over the last eight weeks, logged by the record's owner.
  const types = Object.keys(ACTIVITY_LINES);
  let activityCount = 0;
  const log = async (who, target, n, daysBack) => {
    for (let k = 0; k < n; k += 1) {
      const type = types[(activityCount + k) % types.length];
      const lines = ACTIVITY_LINES[type];
      const description = DESCRIPTIONS[(activityCount + k) % DESCRIPTIONS.length];
      await actor(who).post(`${ws}/activities`, {
        type,
        subject: lines[(activityCount + k) % lines.length],
        ...(description ? { description } : {}),
        occurredAt: at(Math.max(0, daysBack - k * Math.ceil(daysBack / (n + 1))), 9 + ((activityCount + k) % 8), (k * 15) % 60),
        target,
      });
    }
    activityCount += n;
  };
  for (const [i, deal] of deals.entries()) await log(deal.owner, { type: "deal", id: deal.id }, 2 + (i % 3), 50 - i * 2);
  for (const [i, contact] of contacts.entries()) if (i % 2 === 0) await log(contact.owner, { type: "contact", id: contact.id }, 1 + (i % 2), 40 - i);
  for (const [i, lead] of leads.entries()) if (lead.status !== "NEW" && lead.status !== "CONVERTED") await log(lead.owner, { type: "lead", id: lead.id }, 1 + (i % 2), 20 - i);
  for (const [i, company] of [...companies.values()].entries()) if (i % 3 === 0) await log(company.owner, { type: "company", id: company.id }, 1, 30 - i);
  console.log(`${activityCount} activities.`);

  // Tasks: some overdue, some today, most upcoming, a few already done.
  const openDeals = deals.filter((d) => d.stage.category === "OPEN");
  const taskPlans = [
    ["Send revised proposal", -2, "HIGH"],
    ["Confirm launch date", -1, "NORMAL"],
    ["Prepare contract", 0, "HIGH"],
    ["Book design workshop", 0, "NORMAL"],
    ["Follow up on quote", 1, "NORMAL"],
    ["Share wireframes", 2, "HIGH"],
    ["Check content is ready", 3, "LOW"],
    ["Review hosting options", 5, "LOW"],
    ["Plan kick-off agenda", 7, "NORMAL"],
    ["Quarterly check-in", 14, "LOW"],
  ];
  let taskCount = 0;
  for (const [i, deal] of openDeals.entries()) {
    const [title, days, priority] = taskPlans[i % taskPlans.length];
    const task = await owner.post(`${ws}/tasks`, {
      title,
      dueAt: dueIn(days, 9 + (i % 7)),
      priority,
      assigneeMembershipId: memberOf(deal.owner),
      target: { type: "deal", id: deal.id },
    });
    taskCount += 1;
    if (i % 5 === 4) await actor(deal.owner).post(`${ws}/tasks/${task.id}/complete`, { expectedVersion: task.version });
  }
  for (const [i, lead] of leads.filter((l) => l.status === "NEW" || l.status === "CONTACTED" || l.status === "QUALIFIED").entries()) {
    await owner.post(`${ws}/tasks`, {
      title: i % 2 === 0 ? "Call to qualify" : "Send introduction email",
      dueAt: dueIn(i - 1, 10 + i),
      priority: i % 3 === 0 ? "HIGH" : "NORMAL",
      assigneeMembershipId: memberOf(lead.owner),
      target: { type: "lead", id: lead.id },
    });
    taskCount += 1;
  }
  console.log(`${taskCount} tasks.`);
  await addLaterParts(owner, ws);

  console.log("");
  console.log(`Done. Sign in at ${ORIGIN} as ${OWNER.email} and open "${WORKSPACE}".`);
  if (invites) console.log(`Teammates sign in with the same password: ${TEAMMATES.map((m) => m.email).join(", ")}.`);
}

/** Adds what is missing. A plan without these parts answers 403 or 404: the demo then does without. */
async function addLaterParts(owner, ws) {
  const open = async (path) => {
    try {
      return await owner.get(path);
    } catch (error) {
      if (error instanceof ApiError && [403, 404].includes(error.status)) return null;
      throw error;
    }
  };
  // 45 days, the most that one request may ask for.
  const [from, to] = [-15, 29].map((days) => new Date(Date.now() + days * DAY).toISOString());
  const planned = await open(`${ws}/meetings?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
  const deals = (await owner.get(`${ws}/deals?limit=50`)).filter((d) => d.stage.category === "OPEN");
  if (planned === null) console.log("The plan has no calendar: no meetings.");
  else if (planned.length > 0 || deals.length === 0) console.log("Meetings are there already.");
  else {
    for (const [i, [title, days, hour, minutes, outcome]] of MEETINGS.entries()) {
      const start = new Date(Date.now() + days * DAY);
      start.setUTCHours(hour, 0, 0, 0);
      if (start.getUTCDay() === 6 || start.getUTCDay() === 0) start.setTime(start.getTime() + (start.getUTCDay() === 6 ? 2 : 1) * DAY);
      const deal = deals[i % deals.length];
      const meeting = await owner.post(`${ws}/meetings`, {
        title,
        startsAt: start.toISOString(),
        endsAt: new Date(start.getTime() + minutes * 60_000).toISOString(),
        timeZone: "Europe/London",
        location: i % 3 === 0 ? "Their office" : "Video call",
        target: { type: "deal", id: deal.id },
      });
      if (outcome && start.getTime() < Date.now()) await owner.post(`${ws}/meetings/${meeting.id}/outcome`, { expectedVersion: meeting.version, outcome });
    }
    console.log(`${MEETINGS.length} meetings.`);
  }

  const tickets = await open(`${ws}/tickets?status=ALL`);
  const contacts = await owner.get(`${ws}/contacts?limit=50`);
  if (tickets === null) console.log("The plan has no support: no tickets.");
  else if (tickets.length > 0 || contacts.length === 0) console.log("Tickets are there already.");
  else {
    const settings = await owner.get(`${ws}/support/settings`);
    if (settings.policy.version === 0 && settings.businessHours.version === 0) {
      await owner.put(`${ws}/support/settings/business-hours`, { expectedVersion: 0, days: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })), holidays: [] });
      await owner.put(`${ws}/support/settings/targets`, { expectedVersion: 0, targets: TARGETS.map(([priority, firstResponseMinutes, resolutionMinutes]) => ({ priority, firstResponseMinutes, resolutionMinutes })) });
    }
    for (const [i, [subject, priority, statuses]] of TICKETS.entries()) {
      const contact = contacts[(i * 3) % contacts.length];
      let ticket = await owner.post(`${ws}/tickets`, { subject, requesterContactId: contact.id, priority, ...(i === 3 || i === 5 ? {} : { assigneeMembershipId: contact.ownerMembershipId }) });
      for (const status of statuses) ticket = await owner.patch(`${ws}/tickets/${ticket.id}`, { expectedVersion: ticket.version, status });
    }
    console.log(`${TICKETS.length} tickets.`);
  }

  const segments = await open(`${ws}/segments`);
  if (segments === null) console.log("The plan has no marketing: no segments.");
  else if (segments.length > 0) console.log("Segments are there already.");
  else {
    for (const [name, entity, op, conditions] of SEGMENTS) {
      await owner.post(`${ws}/segments`, { name, entity, filter: { op, children: conditions.map(([field, operator, value]) => ({ field, operator, value })) } });
    }
    console.log(`${SEGMENTS.length} segments.`);
  }

  let answers = 0;
  for (const [lastName, channel, statuses] of CONSENTS) {
    const contact = contacts.find((c) => c.lastName === lastName);
    const consent = contact && (await open(`${ws}/contacts/${contact.id}/consent`));
    if (!consent || consent.channels.find((c) => c.channel === channel).version > 0) continue;
    for (const [expectedVersion, status] of statuses.entries()) await owner.patch(`${ws}/contacts/${contact.id}/consent`, { changes: [{ channel, status, expectedVersion }] });
    answers += 1;
  }
  console.log(answers > 0 ? `${answers} consents.` : "Consents are there already.");
}

/** The invitation link's secret, read from the email the mail catcher received. */
async function invitationToken(email) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const search = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}&limit=1`).then((r) => r.json());
    const id = search.messages?.[0]?.ID;
    if (id) {
      const message = await fetch(`${MAILPIT}/api/v1/message/${id}`).then((r) => r.json());
      const token = `${message.Text ?? ""} ${message.HTML ?? ""}`.match(/[?&#/](?:token=)?([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/)?.[1];
      if (token) return token;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`No invitation email for ${email} arrived within a minute. Is the worker running?`);
}

main().catch((error) => {
  console.error(error instanceof ApiError || error instanceof Error ? error.message : error);
  console.error("The demo workspace may be partly loaded. To start over on a demo-only stack: docker compose down --volumes, then up and run the demo again.");
  process.exitCode = 1;
});
