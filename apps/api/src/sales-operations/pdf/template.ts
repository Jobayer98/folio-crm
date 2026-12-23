/**
 * The one template of quote PDFs, in Typst. It reads its values from `sys.inputs.q` as JSON and prints them as text, so
 * nothing a member typed is ever read as markup. It opens no files and no packages.
 */
export const template = String.raw`
#let q = json(bytes(sys.inputs.q))
#let muted = rgb("#5b6472")
#let rule = rgb("#d5dae1")
#let lines-of(value) = value.split("\n").map(part => text(part)).join(linebreak())
#set document(title: "Quote " + q.number, author: q.workspace)
#set text(
  font: ("IBM Plex Sans", "Noto Sans", "Noto Sans Arabic", "Noto Sans Hebrew", "Noto Sans Bengali", "Noto Sans Thai", "Noto Sans CJK SC"),
  size: 9.5pt,
  fill: rgb("#1b2430"),
)
#set par(leading: 0.55em)
#set page(
  paper: "a4",
  margin: (x: 2cm, top: 2cm, bottom: 2.2cm),
  footer: context text(8pt, fill: muted, grid(
    columns: (1fr, auto),
    [Quote #q.number, version #q.version],
    [Page #counter(page).display() of #counter(page).final().first()],
  )),
)

#grid(
  columns: (1fr, auto),
  column-gutter: 1cm,
  text(15pt, weight: 600, q.workspace),
  align(right)[
    #text(15pt, weight: 600)[Quote] \
    #text(fill: muted)[#q.number, version #q.version]
  ],
)
#v(0.7cm)
#let fact(label, value) = [#text(8pt, fill: muted, label) \ #value]
#let customer = (q.company, q.contact).filter(name => name != none)
#grid(
  columns: (1fr, auto, auto),
  column-gutter: 1cm,
  if customer.len() > 0 { fact("Prepared for", customer.map(name => text(name)).join(linebreak())) },
  fact("Date", text(q.sentOn)),
  fact("Valid until", text(q.validUntil)),
)
#v(0.7cm)
#set text(8.5pt) if q.wide
#table(
  columns: if q.wide { (3fr, 3fr, 4.2fr, auto, 4.2fr) } else { (1fr, auto, auto, auto, auto) },
  align: (left, right, right, right, right),
  stroke: none,
  inset: (x: 5pt, y: 6pt),
  table.header(..("Item", "Quantity", "Unit price", "Discount", "Total").map(label => text(8pt, fill: muted, label))),
  table.hline(stroke: 0.7pt + muted),
  ..q.lines.map(line => (
    // A line stays on one page, unless its description could fill one by itself.
    table.cell(breakable: line.description != none and line.description.len() > 1000, {
      text(weight: 600, line.name)
      if line.sku != none { linebreak(); text(8pt, fill: muted, line.sku) }
      if line.description != none { linebreak(); text(8.5pt, fill: muted, lines-of(line.description)) }
    }),
    text(line.quantity),
    text(line.unitPrice),
    text(line.discount),
    text(weight: 600, line.total),
    table.hline(stroke: 0.4pt + rule),
  )).flatten(),
)
#v(0.2cm)
#block(breakable: false, width: 100%, grid(
  columns: (1fr, auto),
  text(fill: muted)[Prices exclude tax.],
  text(12pt, weight: 600)[Total #h(0.6cm) #q.total],
))
#if q.note != none {
  v(0.7cm)
  fact("Note", lines-of(q.note))
}
`;
