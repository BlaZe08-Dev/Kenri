import { simulateWithWasm, type WasmDecision, type WasmSimulation } from "./wasm-engine.ts";

type Outcome = WasmDecision["outcome"];

export interface TimelineChange {
  date: string;
  from: Outcome;
  to: Outcome;
  /** Set only when the change gains or loses eligibility. */
  cliff?: Pick<WasmSimulation["cliffs"][number], "timing" | "kind">;
  /** The rules are due for review before this date, so they may differ by then. */
  afterReview: boolean;
}

/** The same calendar day one year later. 29 February becomes 28 February. */
export function timelineEnd(from: string): string {
  const year = String(Number(from.slice(0, 4)) + 1).padStart(4, "0");
  const monthDay = from.slice(5);
  return `${year}-${monthDay === "02-29" ? "02-28" : monthDay}`;
}

/** Outcome changes in the 12 months from asOf, or null when the local engine cannot simulate them. */
export function eligibilityTimeline(
  rulepack: unknown,
  answers: Record<string, unknown>,
  asOf: string,
  reviewDue: string,
): TimelineChange[] | null {
  const simulation = simulateWithWasm(rulepack, answers, asOf, timelineEnd(asOf));
  if (!simulation) return null;
  return simulation.transitions.map(({ date, from_outcome, to_outcome }) => {
    const cliff = simulation.cliffs.find((item) => item.date === date);
    return {
      date,
      from: from_outcome,
      to: to_outcome,
      ...(cliff && { cliff: { timing: cliff.timing, kind: cliff.kind } }),
      afterReview: date > reviewDue,
    };
  });
}
