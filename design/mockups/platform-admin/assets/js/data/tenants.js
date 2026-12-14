/**
 * Businesses, their workspaces, the global user directory and memberships.
 * A business is the platform's customer and owns one or more workspaces. A workspace is the CRM
 * tenant. A user exists once and holds one membership (with one CRM role) per workspace.
 */
import { addDays, DEMO_NOW, daysBetween } from "../utils/format.js";
import { createRandom } from "./random.js";

/* name, industry, city, country, timezone, plan, plan version, interval, subscription status,
   business status, registered, workspaces, members, extras */
const SPECS = [
  ["Northwind Studio", "Design agency", "Austin", "United States", "America/Chicago", "growth", 3, "monthly", "active", "active", "2025-03-12", ["Northwind Studio", "Northwind Events"], 14],
  ["Harbor & Vale Realty", "Real estate", "Portland", "United States", "America/Los_Angeles", "scale", 2, "annual", "active", "active", "2025-02-04", ["Residential", "Commercial", "Property Management"], 38],
  ["Brightlane Marketing", "Marketing agency", "London", "United Kingdom", "Europe/London", "scale", 2, "monthly", "active", "active", "2025-05-19", ["Agency", "Orchard account", "Meridian account"], 27, { addons: ["addon_email"], coupon: "AGENCY50" }],
  ["Copperfield Supply Co.", "Wholesale", "Chicago", "United States", "America/Chicago", "growth", 2, "monthly", "past_due", "active", "2025-04-02", ["Copperfield"], 12],
  ["Lumen Dental Group", "Healthcare", "Toronto", "Canada", "America/Toronto", "growth", 3, "annual", "active", "active", "2025-09-08", ["Lumen Dental"], 9],
  ["Atlas Freight Partners", "Logistics", "Rotterdam", "Netherlands", "Europe/Amsterdam", "enterprise", 1, "annual", "active", "active", "2025-01-21", ["Benelux", "DACH", "Nordics", "United Kingdom"], 64, { bank: true }],
  ["Juniper Home Goods", "Retail", "Melbourne", "Australia", "Australia/Melbourne", "starter", 2, "monthly", "active", "active", "2026-02-11", ["Juniper"], 4, { coupon: "WELCOME20" }],
  ["Kestrel Security Systems", "Security services", "Manchester", "United Kingdom", "Europe/London", "growth", 3, "monthly", "active", "active", "2026-01-15", ["Kestrel"], 16, { coupon: "LAUNCH25" }],
  ["Moss & Timber Interiors", "Interior design", "Copenhagen", "Denmark", "Europe/Copenhagen", "starter", 1, "annual", "active", "active", "2025-06-30", ["Studio"], 3],
  ["Blue Ridge Outfitters", "Retail", "Asheville", "United States", "America/New_York", "growth", 2, "monthly", "active", "active", "2025-07-17", ["Retail", "Wholesale"], 13],
  ["Solstice Learning", "Education", "Bengaluru", "India", "Asia/Kolkata", "scale", 1, "annual", "active", "active", "2025-03-28", ["Solstice Schools", "Solstice Pro"], 31],
  ["Ironclad Builders", "Construction", "Phoenix", "United States", "America/Phoenix", "growth", 3, "monthly", "past_due", "suspended", "2025-08-05", ["Ironclad"], 11],
  ["Pinecrest Veterinary", "Healthcare", "Denver", "United States", "America/Denver", "starter", 2, "monthly", "active", "active", "2026-04-03", ["Pinecrest"], 5],
  ["Vantage Talent Partners", "Recruiting", "Dublin", "Ireland", "Europe/Dublin", "growth", 3, "monthly", "trialing", "active", "2026-12-03", ["Vantage"], 6],
  ["Oakmont Financial Advisory", "Financial services", "Boston", "United States", "America/New_York", "scale", 2, "annual", "active", "active", "2025-10-14", ["Advisory", "Wealth"], 22, { coupon: "ANNUAL10" }],
  ["Tidewater Charters", "Travel", "Charleston", "United States", "America/New_York", "starter", 2, "monthly", "canceled", "active", "2026-01-12", ["Tidewater"], 3, { endedAt: "2026-10-26" }],
  ["Meridian Auto Group", "Automotive", "Dallas", "United States", "America/Chicago", "enterprise", 1, "monthly", "active", "active", "2026-03-09", ["North", "South", "Service"], 47],
  ["Quill & Press Publishing", "Publishing", "Edinburgh", "United Kingdom", "Europe/London", "growth", 2, "annual", "active", "active", "2025-05-06", ["Quill & Press"], 10, { coupon: "ANNUAL10" }],
  ["Saffron Table Catering", "Food service", "Nairobi", "Kenya", "Africa/Nairobi", "starter", 2, "monthly", "trialing", "active", "2026-12-08", ["Saffron Table"], 4],
  ["Redwood Analytics", "Software", "San Francisco", "United States", "America/Los_Angeles", "growth", 3, "monthly", "active", "suspended", "2026-05-22", ["Redwood"], 8],
  ["Alpine Trek Co.", "Outdoor recreation", "Innsbruck", "Austria", "Europe/Vienna", "starter", 2, "annual", "active", "active", "2026-06-18", ["Alpine Trek"], 4],
  ["Cobalt Creative", "Marketing agency", "Berlin", "Germany", "Europe/Berlin", "growth", 3, "monthly", "paused", "active", "2025-12-01", ["Cobalt"], 7, { endedAt: "2026-11-01" }],
  ["Fernhill Nurseries", "Agriculture", "Christchurch", "New Zealand", "Pacific/Auckland", "starter", 2, "monthly", "expired", "active", "2026-10-01", ["Fernhill"], 2],
  ["Keystone Legal Partners", "Legal services", "Philadelphia", "United States", "America/New_York", "scale", 2, "monthly", "active", "active", "2026-01-27", ["Litigation", "Corporate"], 24],
  ["Sunbird Solar", "Energy", "Cape Town", "South Africa", "Africa/Johannesburg", "growth", 3, "monthly", "trialing", "active", "2026-12-10", ["Sunbird"], 5],
  ["Maple Street Bakery", "Food service", "Montreal", "Canada", "America/Toronto", "early", 1, "monthly", "active", "active", "2025-01-09", ["Bakery"], 3],
  ["Nimbus IT Services", "IT services", "Austin", "United States", "America/Chicago", "growth", 3, "monthly", "past_due", "active", "2026-07-07", ["Nimbus"], 15],
  ["Hollow Oak Furniture", "Manufacturing", "Porto", "Portugal", "Europe/Lisbon", "starter", 2, "monthly", "active", "active", "2026-08-21", ["Hollow Oak"], 5, { coupon: "WELCOME20" }],
  ["Vertex Events", "Events", "Singapore", "Singapore", "Asia/Singapore", "growth", 3, "annual", "active", "active", "2026-09-12", ["Vertex", "Vertex Asia"], 18],
  ["Larkspur Wellness", "Wellness", "Sydney", "Australia", "Australia/Sydney", "starter", 2, "monthly", "trialing", "active", "2026-12-01", ["Larkspur"], 3],
  ["Granite Peak Consulting", "Consulting", "Calgary", "Canada", "America/Edmonton", "growth", 3, "monthly", "active", "active", "2026-10-05", ["Granite Peak"], 9, { coupon: "LAUNCH25" }],
  ["Coral Bay Resorts", "Hospitality", "Honolulu", "United States", "Pacific/Honolulu", "scale", 2, "monthly", "active", "active", "2026-11-04", ["Resorts", "Group Sales"], 19],
  ["Willow & Co. Accounting", "Accounting", "Leeds", "United Kingdom", "Europe/London", "starter", 2, "monthly", "trialing", "active", "2026-12-12", ["Willow"], 2],
  ["Summit Print Works", "Printing", "Ottawa", "Canada", "America/Toronto", "growth", 2, "monthly", "active", "active", "2025-04-18", ["Summit"], 6, { cancelAtPeriodEnd: true }],
  ["Paperkite Toys", "Retail", "Amsterdam", "Netherlands", "Europe/Amsterdam", "growth", 3, "monthly", "active", "active", "2026-11-19", ["Paperkite"], 7, { coupon: "LAUNCH25" }],
  ["Lakeshore Physio", "Healthcare", "Toronto", "Canada", "America/Toronto", "starter", 2, "monthly", "active", "active", "2026-11-22", ["Lakeshore"], 4, { coupon: "WELCOME20" }],
];

const FIRST = ["Aisha", "Ben", "Carlos", "Dana", "Elif", "Farid", "Grace", "Hana", "Ivan", "Jonas", "Kavya", "Liam", "Mei", "Nadia", "Omar", "Paula", "Quentin", "Rosa", "Sven", "Tariq", "Uma", "Viktor", "Wren", "Ximena", "Yusuf", "Zoe", "Anders", "Bianca", "Chidi", "Delphine", "Emeka", "Freya", "Gustavo", "Helen", "Ines", "Jasper", "Keiko", "Lars", "Marisol", "Niko", "Orla", "Pavel", "Rhea", "Santiago", "Thandi", "Ulla", "Vanessa", "Wei", "Yara", "Zainab"];
const LAST = ["Abara", "Bergstrom", "Castillo", "Dhillon", "Eriksen", "Fontaine", "Guerrero", "Haddad", "Ibarra", "Jensen", "Kowalski", "Lindqvist", "Marchetti", "Nakamura", "Oyelaran", "Petrov", "Quiroga", "Rahman", "Sorensen", "Takahashi", "Ueda", "Vasquez", "Whitfield", "Xu", "Yilmaz", "Zielinski", "Adeyemi", "Brandt", "Chaudhry", "Delacroix", "Ferreira", "Gallagher", "Hartley", "Iyer", "Kapoor", "Lockhart", "Moreau", "Novak", "Okonkwo", "Pereira", "Rossi", "Sato", "Thornton", "Vega", "Winslow"];

/* A few people who work across several businesses, which the directory must show once. */
const SHARED = [
  { name: "Priya Raman", email: "priya.raman@ramanadvisory.example", memberships: [["Northwind Studio", "Admin"], ["Brightlane Marketing", "Manager"], ["Cobalt Creative", "Admin"]] },
  { name: "Marcus Bell", email: "marcus.bell@bellbooks.example", memberships: [["Willow & Co. Accounting", "Admin"], ["Hollow Oak Furniture", "Manager"], ["Juniper Home Goods", "Manager"]] },
  { name: "Sofia Lindgren", email: "sofia@lindgren-consulting.example", memberships: [["Harbor & Vale Realty", "Manager"], ["Oakmont Financial Advisory", "Admin"]] },
];

export const slugify = (text) => text.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const pad = (n, width = 3) => String(n).padStart(width, "0");

export function seedTenants() {
  const rnd = createRandom(20261214);
  const businesses = [];
  const workspaces = [];
  const users = [];
  const memberships = [];
  const specs = [];
  const usedNames = new Set(SHARED.map((s) => s.name));
  const sharedIds = new Map();

  const uniqueName = () => {
    let name;
    do name = `${rnd.pick(FIRST)} ${rnd.pick(LAST)}`;
    while (usedNames.has(name));
    usedNames.add(name);
    return name;
  };

  const lastActive = (registeredAt, businessStatus) => {
    const age = Math.max(1, daysBetween(registeredAt, DEMO_NOW));
    const back = businessStatus === "suspended" ? rnd.int(18, 40) : rnd.chance(0.72) ? rnd.int(0, 6) : rnd.int(7, 75);
    return new Date(DEMO_NOW.getTime() - Math.min(back, age) * 86_400_000 - rnd.int(2, 700) * 60_000).toISOString();
  };

  const addUser = (name, email, registeredAt, businessStatus) => {
    const user = {
      id: `usr_${pad(users.length + 1, 4)}`, name, email, registeredAt,
      emailVerified: rnd.chance(0.95), mfaEnabled: rnd.chance(0.44), status: "active",
      lastActiveAt: lastActive(registeredAt, businessStatus), lockedReason: null,
    };
    users.push(user);
    return user;
  };

  SPECS.forEach(([name, industry, city, country, timezone, plan, planVersion, interval, subStatus, status, registered, spaces, memberCount, extras = {}], index) => {
    const id = `biz_${slugify(name).split("-")[0]}`;
    const registeredAt = `${registered}T${pad(rnd.int(8, 17), 2)}:${pad(rnd.int(0, 59), 2)}:00Z`;
    const domain = `${slugify(name).replace(/-(co|group|partners|company)$/, "").replace(/-/g, "")}.example`;
    const business = { id, name, industry, city, country, timezone, status, registeredAt, domain, ownerUserId: null, lastActivityAt: null, suspension: null, createdSeq: index };
    businesses.push(business);
    specs.push({ businessId: id, plan: `plan_${plan}`, planVersion, interval, status: subStatus, registeredAt, ...extras });

    const spaceRecords = spaces.map((spaceName, i) => {
      const workspace = {
        id: `ws_${id.slice(4)}_${i + 1}`, businessId: id, name: spaceName, timezone,
        currency: { "United Kingdom": "GBP", Netherlands: "EUR", Denmark: "DKK", Ireland: "EUR", Germany: "EUR", Austria: "EUR", Portugal: "EUR", Canada: "CAD", Australia: "AUD", "New Zealand": "NZD", India: "INR", Kenya: "KES", "South Africa": "ZAR", Singapore: "SGD" }[country] ?? "USD",
        createdAt: i === 0 ? registeredAt : addDays(registeredAt, rnd.int(3, Math.max(4, Math.min(120, daysBetween(registeredAt, DEMO_NOW))))),
        records: { contacts: 0, leads: 0, deals: 0 },
      };
      if (new Date(workspace.createdAt) > DEMO_NOW) workspace.createdAt = registeredAt;
      workspaces.push(workspace);
      return workspace;
    });

    const join = (user, workspace, role, joinedAt) => memberships.push({
      id: `mem_${pad(memberships.length + 1, 4)}`, userId: user.id, businessId: id, workspaceId: workspace.id, role, status: "active", joinedAt,
    });

    const sharedHere = SHARED.filter((s) => s.memberships.some(([b]) => b === name));
    const ownCount = memberCount - sharedHere.length;
    for (let i = 0; i < ownCount; i += 1) {
      const person = uniqueName();
      const email = `${person.toLowerCase().replace(/ /g, ".")}@${domain}`;
      const joinedAt = i === 0 ? registeredAt : addDays(registeredAt, rnd.int(0, Math.max(0, daysBetween(registeredAt, DEMO_NOW) - 1)));
      const user = addUser(person, email, joinedAt, status);
      if (i === 0) {
        business.ownerUserId = user.id;
        user.emailVerified = true;
        for (const space of spaceRecords) join(user, space, "Owner", space.createdAt);
        continue;
      }
      const role = i === 1 && memberCount > 3 ? "Admin" : i % 7 === 2 ? "Manager" : "Rep";
      const home = spaceRecords[i % spaceRecords.length];
      join(user, home, role, joinedAt);
      if (spaceRecords.length > 1 && (role === "Admin" || rnd.chance(0.12))) {
        join(user, spaceRecords[(i + 1) % spaceRecords.length], role, joinedAt);
      }
    }

    for (const shared of sharedHere) {
      let user = sharedIds.get(shared.name);
      if (!user) {
        user = addUser(shared.name, shared.email, registeredAt, status);
        user.emailVerified = true;
        user.mfaEnabled = true;
        sharedIds.set(shared.name, user);
      }
      const role = shared.memberships.find(([b]) => b === name)[1];
      join(user, spaceRecords[0], role, addDays(registeredAt, 2) > DEMO_NOW.toISOString() ? registeredAt : addDays(registeredAt, 2));
    }

    for (const space of spaceRecords) {
      const scale = memberCount / spaceRecords.length;
      space.records = { contacts: Math.round(scale * rnd.int(60, 190)), leads: Math.round(scale * rnd.int(12, 60)), deals: Math.round(scale * rnd.int(5, 28)) };
    }
  });

  /* Deliberate exceptions so every state has an example. */
  const set = (businessName, offset, changes) => {
    const business = businesses.find((b) => b.name === businessName);
    const member = memberships.filter((m) => m.businessId === business.id)[offset];
    Object.assign(users.find((u) => u.id === member.userId), changes);
  };
  set("Northwind Studio", 6, { status: "locked", lockedReason: "Too many failed sign-in attempts", mfaEnabled: false });
  set("Atlas Freight Partners", 12, { status: "locked", lockedReason: "Sign-in from an unusual location" });
  set("Harbor & Vale Realty", 9, { status: "disabled", lockedReason: "Disabled at the business owner’s request" });
  set("Copperfield Supply Co.", 4, { status: "disabled", lockedReason: "Compromised password reported" });
  set("Vantage Talent Partners", 3, { status: "pending", emailVerified: false, mfaEnabled: false, lastActiveAt: null });
  set("Sunbird Solar", 2, { status: "pending", emailVerified: false, mfaEnabled: false, lastActiveAt: null });

  for (const business of businesses) {
    const own = new Set(memberships.filter((m) => m.businessId === business.id).map((m) => m.userId));
    business.lastActivityAt = users.filter((u) => own.has(u.id) && u.lastActiveAt).map((u) => u.lastActiveAt).sort().at(-1) ?? business.registeredAt;
  }

  const suspend = (name, at, reason, note) => {
    const business = businesses.find((b) => b.name === name);
    business.suspension = { at, reason, note, by: "adm_devon" };
  };
  suspend("Ironclad Builders", "2026-11-18T14:05:00Z", "Payment abuse", "Three disputed charges in 60 days.");
  suspend("Redwood Analytics", "2026-11-26T09:42:00Z", "Terms of service violation", "Bulk unsolicited email sent from the workspace.");

  return { businesses, workspaces, users, memberships, ...seedUserActivity(users, rnd), subscriptionSpecs: specs };
}

const DEVICES = [["MacBook Pro", "Chrome 141"], ["Windows laptop", "Edge 141"], ["iPhone", "Safari 19"], ["Android phone", "Chrome 141"], ["Windows desktop", "Firefox 144"], ["iPad", "Safari 19"]];

function seedUserActivity(users, rnd) {
  const sessions = [];
  const securityEvents = [];
  const ip = () => `203.0.113.${rnd.int(2, 250)}`;
  const event = (user, at, type, detail, tone = "neutral") => securityEvents.push({ id: `sev_${pad(securityEvents.length + 1, 5)}`, userId: user.id, at, type, detail, ip: ip(), tone });

  for (const user of users) {
    if (user.status === "active" && user.lastActiveAt && daysBetween(user.lastActiveAt, DEMO_NOW) <= 14) {
      for (let i = 0, n = rnd.int(1, 3); i < n; i += 1) {
        const [device, browser] = rnd.pick(DEVICES);
        sessions.push({ id: `ses_${pad(sessions.length + 1, 5)}`, userId: user.id, device, browser, ip: ip(), createdAt: addDays(user.lastActiveAt, -rnd.int(0, 12)), lastSeenAt: i === 0 ? user.lastActiveAt : addDays(user.lastActiveAt, -rnd.int(1, 5)) });
      }
    }
    event(user, user.registeredAt, "Account created", "Signed up through an invitation or registration");
    if (user.emailVerified) event(user, user.registeredAt, "Email verified", user.email, "success");
    if (user.mfaEnabled) event(user, addDays(user.registeredAt, 1), "MFA enabled", "Authenticator app", "success");
    if (user.lastActiveAt) event(user, user.lastActiveAt, "Signed in", "Password sign-in");
    if (user.status === "locked") event(user, "2026-12-13T21:14:00Z", "Account locked", user.lockedReason, "danger");
    if (user.status === "disabled") event(user, "2026-12-02T11:30:00Z", "Account disabled", user.lockedReason, "danger");
  }
  return { sessions, securityEvents };
}
