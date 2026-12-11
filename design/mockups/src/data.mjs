// Sample workspace for every Folio mockup. Values follow the schema's enums and the specifications' rules;
// the people, companies and amounts are invented and consistent across pages. "Today" is Thu 10 Dec 2026, EST.

export const workspace = {
  name: "Lantern Bay Supply", initials: "LB", currency: "USD", timezone: "America/New_York", tz: "EST",
  phoneRegion: "US", createdAt: "3 Mar 2026",
};
export const otherWorkspaces = [{ name: "Harbor Print Studio", initials: "HP", role: "Admin" }];

export const members = {
  AO: { name: "Amara Okafor", role: "Owner", email: "amara@lanternbay.co", status: "Active", teams: [] },
  DR: { name: "Daniel Reyes", role: "Admin", email: "daniel@lanternbay.co", status: "Active", teams: [] },
  PN: { name: "Priya Nair", role: "Manager", email: "priya@lanternbay.co", status: "Active", teams: ["Northeast"] },
  TL: { name: "Tomás Lindqvist", role: "Rep", email: "tomas@lanternbay.co", status: "Active", teams: ["Northeast"] },
  HK: { name: "Hana Kobayashi", role: "Rep", email: "hana@lanternbay.co", status: "Active", teams: ["Retail accounts"] },
  MB: { name: "Marcus Bell", role: "Rep", email: "marcus@lanternbay.co", status: "Deactivated", teams: [] },
};
export const me = "AO";

export const invitations = [
  { email: "jordan.ellis@lanternbay.co", role: "Rep", status: "Pending", sent: "8 Dec 2026", expires: "15 Dec 2026", by: "DR" },
  { email: "wei.zhang@lanternbay.co", role: "Manager", status: "Pending", sent: "9 Dec 2026", expires: "16 Dec 2026", by: "AO" },
  { email: "k.osei@lanternbay.co", role: "Rep", status: "Expired", sent: "20 Nov 2026", expires: "27 Nov 2026", by: "DR" },
];

export const teams = [
  { name: "Northeast", members: [["PN", true], ["TL", false]], created: "14 Mar 2026" },
  { name: "Retail accounts", members: [["HK", false]], created: "2 Apr 2026" },
];

export const sources = ["Website", "Referral", "Phone", "Email", "Walk-in", "Event", "Social media", "Advertising", "Partner", "Other"];

export const leads = [
  { id: "owen", first: "Owen", last: "Pritchard", company: "Summit Ridge Brewing", email: "owen@summitridgebrewing.com", phone: "+1 845 555 0163", source: "Event", status: "Qualified", owner: "TL", created: "1 Dec" },
  { first: "Ruth", last: "Abernathy", company: "Greenleaf Grocers", email: "ruth.abernathy@greenleafgrocers.com", phone: "", source: "Website", status: "New", owner: "HK", created: "9 Dec" },
  { first: "Nadia", last: "Haddad", company: "Pinecrest Florists", email: "", phone: "+1 914 555 0122", source: "Walk-in", status: "New", owner: "HK", created: "8 Dec" },
  { first: "Grace", last: "Whitfield", company: "Bellwether Dental Group", email: "", phone: "+1 201 555 0187", source: "Phone", status: "Contacted", owner: "PN", created: "2 Dec" },
  { first: "Samuel", last: "Adeyemi", company: "", email: "samuel.adeyemi@outlook.com", phone: "", source: "Social media", status: "New", owner: null, created: "30 Nov" },
  { first: "Sofia", last: "Marchetti", company: "Oro Bakery Co.", email: "sofia@orobakery.com", phone: "", source: "Email", status: "Converted", owner: "HK", created: "27 Nov" },
  { first: "Marcus", last: "Delgado", company: "", email: "", phone: "+1 732 555 0119", source: "Walk-in", status: "Contacted", owner: null, created: "24 Nov" },
  { first: "Liam", last: "O’Connell", company: "Fieldstone Builders", email: "liam@fieldstonebuilders.com", phone: "", source: "Event", status: "Disqualified", owner: "TL", created: "21 Nov" },
  { first: "Amelia", last: "Grant", company: "Coastline Veterinary Clinics", email: "a.grant@coastlinevet.com", phone: "+1 609 555 0144", source: "Partner", status: "Qualified", owner: "HK", created: "18 Nov" },
  { first: "Victor", last: "Lindgren", company: "Northgate Hardware", email: "victor@northgatehardware.com", phone: "", source: "Advertising", status: "Contacted", owner: "TL", created: "16 Nov" },
];
export const leadCounts = { All: 128, New: 31, Contacted: 42, Qualified: 19, Converted: 24, Disqualified: 12 };

export const companies = [
  { id: "atlas", name: "Atlas Freight Partners", domain: "atlasfreight.com", industry: "Logistics", phone: "+1 973 555 0100", owner: "TL", contacts: 3, openDeals: 2, updated: "8 Dec" },
  { name: "Bellwether Dental Group", domain: "bellwetherdentalgroup.com", industry: "Healthcare", phone: "+1 201 555 0180", owner: "PN", contacts: 2, openDeals: 1, updated: "7 Dec" },
  { name: "Coastline Veterinary Clinics", domain: "coastlinevet.com", industry: "Veterinary", phone: "", owner: "HK", contacts: 1, openDeals: 1, updated: "5 Dec" },
  { name: "Greenleaf Grocers", domain: "greenleafgrocers.com", industry: "Grocery retail", phone: "+1 908 555 0131", owner: "HK", contacts: 4, openDeals: 2, updated: "9 Dec" },
  { name: "Harborview Pharmacy", domain: "harborviewrx.com", industry: "Pharmacy", phone: "+1 718 555 0155", owner: "TL", contacts: 2, openDeals: 2, updated: "3 Dec" },
  { name: "Oro Bakery Co.", domain: "orobakery.com", industry: "Food production", phone: "+1 609 555 0172", owner: "HK", contacts: 2, openDeals: 3, updated: "6 Dec" },
  { name: "Redwood Outfitters", domain: "redwoodoutfitters.com", industry: "Outdoor retail", phone: "+1 845 555 0190", owner: "TL", contacts: 3, openDeals: 2, updated: "4 Dec" },
  { name: "Fieldstone Builders", domain: "fieldstonebuilders.com", industry: "Construction", phone: "", owner: "TL", contacts: 1, openDeals: 0, updated: "4 Dec" },
];

export const contacts = [
  { id: "kwame", first: "Kwame", last: "Mensah", title: "Head of Procurement", email: "kwame.mensah@atlasfreight.com", phone: "+1 973 555 0148", company: "Atlas Freight Partners", owner: "TL" },
  { first: "Ines", last: "Carvalho", title: "Operations Manager", email: "ines.carvalho@atlasfreight.com", phone: "+1 973 555 0152", company: "Atlas Freight Partners", owner: "TL" },
  { first: "Derek", last: "Fong", title: "Accounts Payable Lead", email: "ap@atlasfreight.com", phone: "", company: "Atlas Freight Partners", owner: "PN" },
  { first: "Sofia", last: "Marchetti", title: "Owner", email: "sofia@orobakery.com", phone: "+1 609 555 0172", company: "Oro Bakery Co.", owner: "HK" },
  { first: "Evangeline", last: "Kowalczyk-Ashworth", title: "Director of Clinical Operations and Facilities Procurement", email: "evangeline.kowalczyk-ashworth@bellwetherdentalgroup.com", phone: "", company: null, restricted: true, owner: "PN" },
  { first: "Paul", last: "Okonkwo", title: "Store Operations", email: "", phone: "+1 908 555 0139", company: "Greenleaf Grocers", owner: "HK" },
  { first: "Lena", last: "Brandt", title: "Buyer", email: "lena.brandt@redwoodoutfitters.com", phone: "+1 845 555 0194", company: "Redwood Outfitters", owner: "TL" },
  { first: "Marisol", last: "Vega", title: "", email: "marisol.vega@harborviewrx.com", phone: "", company: "Harborview Pharmacy", owner: "TL" },
];

export const pipelines = [
  { name: "New business", deals: 13 },
  { name: "Renewals", deals: 4 },
];
export const stages = [
  { name: "New", cat: "Open", p: 10 },
  { name: "Qualified", cat: "Open", p: 25 },
  { name: "Proposal", cat: "Open", p: 50 },
  { name: "Negotiation", cat: "Open", p: 75 },
  { name: "Won", cat: "Won", p: 100 },
  { name: "Lost", cat: "Lost", p: 0 },
];

// Open deals: 13, $369,750; weighted $192,345. Won and lost show the last 30 days on the board.
export const deals = [
  { t: "Annual corrugated supply", c: "Greenleaf Grocers", a: 18400, o: "HK", d: "15 Jan", s: "New" },
  { t: "Warehouse label refresh", c: "Harborview Pharmacy", a: 6800, o: "TL", d: "28 Jan", s: "New" },
  { t: "Branded tissue paper", c: "Oro Bakery Co.", a: 4250, o: "HK", d: "20 Jan", s: "New" },
  { t: "Insulated mailers, 3 sites", c: "Coastline Veterinary Clinics", a: 22600, o: "HK", d: "6 Feb", s: "Qualified" },
  { t: "Pallet wrap contract", c: "Atlas Freight Partners", a: 15900, o: "TL", d: "12 Jan", s: "Qualified" },
  { id: "coldchain", t: "Cold-chain packaging pilot", c: "Atlas Freight Partners", a: 42750, o: "TL", d: "5 Dec", late: true, s: "Proposal" },
  { t: "Seasonal shipper cartons", c: "Redwood Outfitters", a: 38200, o: "TL", d: "22 Jan", s: "Proposal" },
  { t: "Medical courier boxes", c: "Harborview Pharmacy", a: 36150, o: "TL", d: "9 Jan", s: "Proposal" },
  { t: "Retail display refresh, 14 stores", c: "Greenleaf Grocers", a: 31200, o: "HK", d: "30 Jan", s: "Proposal" },
  { t: "Gift box line, spring", c: "Oro Bakery Co.", a: 28400, o: "HK", d: "14 Feb", s: "Proposal" },
  { t: "Branded mailer program", c: "Bellwether Dental Group", a: 9600, o: "PN", d: "18 Dec", s: "Proposal" },
  { t: "Return-ready e-commerce boxes", c: "Redwood Outfitters", a: 61500, o: "TL", d: "23 Dec", s: "Negotiation" },
  { t: "Wholesale bread boxes, 2027", c: "Oro Bakery Co.", a: 54000, o: "HK", d: "19 Dec", s: "Negotiation" },
  { t: "Holiday gift boxes", c: "Oro Bakery Co.", a: 19600, o: "HK", d: "Won 6 Dec", s: "Won" },
  { t: "Dental kit packaging", c: "Bellwether Dental Group", a: 12800, o: "PN", d: "Won 2 Dec", s: "Won" },
  { t: "Freezer liner restock", c: "Atlas Freight Partners", a: 7350, o: "TL", d: "Won 28 Nov", s: "Won" },
  { t: "Archive storage boxes", c: "Harborview Pharmacy", a: 3900, o: "TL", d: "Lost 8 Dec", s: "Lost", reason: "Project cancelled by the client" },
  { t: "Fleet tote bags", c: "Fieldstone Builders", a: 5400, o: "TL", d: "Lost 4 Dec", s: "Lost", reason: "Chose a cheaper local supplier" },
];

export const usd = (n) => "$" + n.toLocaleString("en-US");
