import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";

// Small decisions of the web app. These files import nothing, so they run here without a browser or a build.
const load = async (path) => {
  const source = await readFile(new URL(`../../web/${path}`, import.meta.url), "utf8");
  return import(`data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(source)).toString("base64")}`);
};
const { scrollToShow } = await load("lib/scroll-to-show.ts");
const { unlistedMember, unlistedTeam } = await load("features/tickets/place-words.ts");

test("a sideways scrolling row moves only when the item is not wholly in sight", () => {
  const row = { scrolled: 100, width: 300 };
  // In sight is from 100 to 400; its very edges count.
  for (const item of [{ start: 100, width: 80 }, { start: 320, width: 80 }, { start: 200, width: 50 }]) assert.equal(scrollToShow(row, item), 100);
  for (const item of [{ start: 99, width: 80 }, { start: 321, width: 80 }]) {
    const scrolled = scrollToShow(row, item);
    assert.notEqual(scrolled, 100);
    assert.ok(scrolled < item.start && scrolled + row.width > item.start + item.width, "wholly in sight, with a part of its neighbours");
  }
});

test("a sideways scrolling row never goes before its start, and shows a too wide item from its beginning", () => {
  assert.equal(scrollToShow({ scrolled: 50, width: 300 }, { start: 0, width: 80 }), 0);
  const wide = scrollToShow({ scrolled: 0, width: 300 }, { start: 400, width: 500 });
  assert.ok(wide <= 400 && wide + 300 > 400);
});

test("AC-SUP-009 a ticket filter names whom a link chose before and after the lists are there", () => {
  assert.equal(unlistedMember("", "me", true), undefined);
  for (const loading of [true, false]) assert.equal(unlistedMember("me", "me", loading), "Me");
  assert.equal(unlistedMember("a", "me", true), "Loading…");
  assert.equal(unlistedMember("a", "me", false), "Another member");
  assert.equal(unlistedMember("a", undefined, true), "Loading…");
  assert.deepEqual([unlistedTeam(true), unlistedTeam(false)], ["Loading…", "Another team"]);
});
