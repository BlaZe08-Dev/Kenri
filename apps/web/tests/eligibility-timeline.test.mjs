import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { eligibilityTimeline, timelineEnd } from "../src/lib/eligibility-timeline.ts";
import { createTranslator } from "../src/lib/i18n.ts";
import { buildChangeReminderIcs } from "../src/lib/program-exports.ts";

const output = new URL("../out/", import.meta.url);
const source = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
const previousWindow = globalThis.window;

before(async () => {
  createRequire(import.meta.url)(fileURLToPath(new URL("kenri-wasm-runtime.js", output)));
  const go = new globalThis.Go();
  const { instance } = await WebAssembly.instantiate(readFileSync(new URL("kenri.wasm", output)), go.importObject);
  void go.run(instance);
  globalThis.window = { kenriSimulate: globalThis.kenriSimulate };
});
after(() => { globalThis.window = previousWindow; });

const rulepack = {
  schema_version: 1, id: "test.timeline", version: "1.0.0", status: "draft", jurisdiction: "us", authority: "Test Authority",
  effective: { from: "2025-01-01", to: "2027-06-30" },
  inputs: [{ id: "dob", type: "date" }],
  criteria: [{ id: "age", kind: "require", source: "s1", clause: "c1", when: "years_between(dob, as_of) >= 66" }],
};
const asOf = "2026-12-27";
const farReview = "2099-12-31";
const gain = { date: "2027-03-10", from: "ineligible", to: "eligible", cliff: { timing: "upcoming", kind: "gain" }, afterReview: false };
const loss = { date: "2027-07-01", from: "eligible", to: "not_in_force", cliff: { timing: "upcoming", kind: "loss" }, afterReview: false };

test("the timeline ends on the same day next year", () => {
  assert.equal(timelineEnd("2026-12-27"), "2027-12-27");
  assert.equal(timelineEnd("2026-12-31"), "2027-12-31");
  assert.equal(timelineEnd("2027-02-28"), "2028-02-28");
  assert.equal(timelineEnd("2028-02-29"), "2029-02-28");
});

test("the real engine reports upcoming gains and losses", () => {
  assert.deepEqual(eligibilityTimeline(rulepack, { dob: "1961-03-10" }, asOf, farReview), [gain, loss]);
});

test("the range starts at asOf and covers exactly 12 months", () => {
  const calls = [];
  const engine = globalThis.window.kenriSimulate;
  globalThis.window.kenriSimulate = (...args) => { calls.push(args.slice(2)); return engine(...args); };
  try {
    eligibilityTimeline(rulepack, {}, "2026-05-04", farReview);
  } finally {
    globalThis.window.kenriSimulate = engine;
  }
  assert.deepEqual(calls, [["2026-05-04", "2027-05-04", "1d"]]);
});

test("a change on the first day is retroactive", () => {
  const starting = { ...rulepack, effective: { from: asOf, to: null } };
  assert.deepEqual(eligibilityTimeline(starting, { dob: "1950-03-10" }, asOf, farReview), [
    { date: asOf, from: "not_in_force", to: "eligible", cliff: { timing: "retroactive", kind: "gain" }, afterReview: false },
  ]);
});

test("a change that does not touch eligibility has no cliff", () => {
  assert.deepEqual(eligibilityTimeline(rulepack, {}, asOf, farReview), [
    { date: "2027-07-01", from: "needs_info", to: "not_in_force", afterReview: false },
  ]);
});

test("no changes and an engine failure are different results", () => {
  const open = { ...rulepack, effective: { from: "2025-01-01", to: null } };
  assert.deepEqual(eligibilityTimeline(open, { dob: "1950-03-10" }, asOf, farReview), []);
  assert.equal(eligibilityTimeline(rulepack, { dob: 5 }, asOf, farReview), null);
});

test("only changes dated after review_due are marked", () => {
  const marks = (reviewDue) => eligibilityTimeline(rulepack, { dob: "1961-03-10" }, asOf, reviewDue).map((c) => c.afterReview);
  assert.deepEqual(marks("2027-03-09"), [true, true]);
  assert.deepEqual(marks("2027-03-10"), [false, true]); // still valid on the review day itself
  assert.deepEqual(marks("2027-07-01"), [false, false]);
  const panel = source("app/programs/detail/eligibility-timeline.tsx");
  assert.match(panel, /change\.afterReview && <span className="tag">\{t\("timeline\.after_review"\)\}/);
  assert.match(panel, /t\("timeline\.after_review_note"\)/);
});

test("a change reminder has the date and alarms but not what changes", () => {
  const program = { id: "0b7e", title: "Example pension", source: "https://example.gov/pension", outcome: "ineligible", answers: { dob: "1961-03-10" } };
  const options = { t: createTranslator("en"), reminderDaysBefore: [7, 1], now: new Date("2026-12-27T10:20:30Z") };
  const ics = buildChangeReminderIcs(program, "2027-03-10", options);
  assert.match(ics, /DTSTART;VALUE=DATE:20270310/);
  assert.deepEqual(ics.match(/TRIGGER:\S+/g), ["TRIGGER:-P7D", "TRIGGER:-P1D"]);
  assert.match(ics, /SUMMARY:Check your eligibility again: Example pension/);
  assert.match(ics, /URL:https:\/\/example\.gov\/pension/);
  assert.doesNotMatch(ics, /1961|\b(?:eligible|ineligible|gain|loss)\b|conditions/i);
  const uid = (text) => /UID:.*/.exec(text)[0];
  assert.notEqual(uid(ics), uid(buildChangeReminderIcs(program, "2027-07-01", options)));
});

test("new answers, reset and What-If values all clear the timeline", () => {
  const checker = source("app/programs/detail/eligibility-check.tsx");
  const body = (name) => {
    const start = checker.indexOf(`  function ${name}(`);
    assert.notEqual(start, -1, name);
    return checker.slice(start, checker.indexOf("\n  }\n", start));
  };
  for (const name of ["clearResult", "applyHypotheticalValue", "resetToOriginalAnswers"]) {
    assert.match(body(name), /setTimelineOpen\(false\)/, name);
  }
  for (const name of ["updateAnswers", "submit"]) assert.match(body(name), /clearResult\(\)/, name);
  assert.match(checker, /onReset=\{\(\) => \{ clearResult\(\);/);
  assert.match(checker, /asOf=\{activeAsOf\}/);
  assert.match(checker, /answers=\{activeAnswers\}/);
});

test("the panel is accessible, local-only and outside the result live region", () => {
  const checker = source("app/programs/detail/eligibility-check.tsx");
  const live = checker.indexOf('<section aria-live="polite" aria-atomic="true">');
  assert.notEqual(live, -1);
  assert.ok(checker.indexOf("<EligibilityTimeline") > checker.indexOf("</section>", live));

  const panel = source("app/programs/detail/eligibility-timeline.tsx");
  assert.match(panel, /aria-expanded=\{open\}/);
  assert.match(panel, /aria-controls="timeline-body"/);
  assert.match(panel, /className="sr-only"/);
  assert.match(panel, /!hypothetical && upcomingReminderDays/);
  for (const src of [panel, source("lib/eligibility-timeline.ts")]) {
    assert.doesNotMatch(src, /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\s*\(|localStorage|sessionStorage|indexedDB/);
  }
});
