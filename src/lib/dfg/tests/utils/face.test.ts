import { describe, expect, it } from "vitest";
import type { Summary } from "$lib/analysis/types";
import type { Test } from "$lib/analysis/types";
import {
  busiestPerCase,
  edgeBlocks,
  edgeStroke,
  edgeFrequency,
  edgeLines,
  edgeShare,
  edgeWait,
  faceCounts,
  groupSplit,
  perCase,
  pooledWait,
  waitDarkness
} from "$lib/dfg/utils/face";

describe("faceCounts", () => {
  it("keys displayed counts by Group id", () => {
    const counts = faceCounts(
      {
        original: { cases: 4, events: 7 },
        selected: { cases: 0, events: 2 }
      },
      [
        { id: "selected", name: "Selected", color: "group-a" },
        { id: "original", name: "Original", color: "group-original" }
      ],
      "cases"
    );

    expect(counts).toEqual({ selected: null, original: "4" });
  });
});

describe("groupSplit", () => {
  const groups = [
    { id: "a", name: "Large", color: "group-2" },
    { id: "b", name: "Small", color: "group-3" }
  ];
  const caseCounts = new Map([
    ["a", 1000],
    ["b", 100]
  ]);
  const counts = { a: { cases: 900, events: 1800 }, b: { cases: 100, events: 600 } };

  it("splits the count as counted", () => {
    expect(groupSplit(counts, groups, caseCounts, "cases", "counted")).toEqual({
      a: 0.9,
      b: 0.1
    });
    expect(groupSplit(counts, groups, caseCounts, "events", "counted")).toEqual({
      a: 0.75,
      b: 0.25
    });
  });

  it("divides by each Group's cases first when adjusted", () => {
    const split = groupSplit(counts, groups, caseCounts, "cases", "adjusted");
    expect(split.a).toBeCloseTo(0.9 / 1.9);
    expect(split.b).toBeCloseTo(1 / 1.9);
  });

  it("draws no bar when off or where one Group alone reaches it", () => {
    expect(groupSplit(counts, groups, caseCounts, "cases", "off")).toEqual({});
    const lone = { a: { cases: 3, events: 3 }, b: { cases: 0, events: 0 } };
    expect(groupSplit(lone, groups, caseCounts, "cases", "counted")).toEqual({});
  });
});

describe("edgeWait", () => {
  const groups = [
    { id: "a", name: "Day", color: "group-2" },
    { id: "b", name: "Night", color: "group-6" }
  ];
  const mean = (value: number): Summary => ({
    type: "numerical",
    n: 1,
    mean: value,
    std: 0,
    min: value,
    q1: value,
    median: value,
    q3: value,
    max: value,
    whiskerLow: value,
    whiskerHigh: value,
    outliersLow: 0,
    outliersHigh: 0
  });
  const wait = (summaries: Record<string, Summary>) => ({ summaries, test: null });

  it("prints one line per Group that crossed the edge", () => {
    expect(edgeWait(wait({ b: mean(90_000) }), groups, "mean")).toEqual([
      { id: "b", color: "group-6", value: "1m 30s" }
    ]);
  });

  it("labels any wait above zero, printing a sub-second one in ms", () => {
    expect(edgeWait(wait({ b: mean(200) }), groups, "mean")).toEqual([
      { id: "b", color: "group-6", value: "200ms" }
    ]);
    expect(edgeWait(wait({ b: mean(0.2) }), groups, "mean").map((line) => line.value)).toEqual([
      "1ms"
    ]);
  });

  it("leaves an edge unlabelled when no Group waited at all", () => {
    expect(edgeWait(wait({ a: mean(0), b: mean(0) }), groups, "mean")).toEqual([]);
  });

  it("keeps a Group that did not wait when another Group did", () => {
    expect(
      edgeWait(wait({ a: mean(0), b: mean(5_000) }), groups, "mean").map((line) => line.value)
    ).toEqual(["0s", "5s"]);
  });

  it("rounds ten or more of the largest unit to that unit alone", () => {
    const day = 86_400_000;
    const hour = 3_600_000;
    expect(
      edgeWait(
        wait({ a: mean(32 * day + 16 * hour), b: mean(day + 23 * hour) }),
        groups,
        "mean"
      ).map((line) => line.value)
    ).toEqual(["33d", "1d 23h"]);
    expect(
      edgeWait(
        wait({ a: mean(12 * hour + 40 * 60_000), b: mean(45 * 60_000 + 30_000) }),
        groups,
        "mean"
      ).map((line) => line.value)
    ).toEqual(["13h", "46m"]);
  });

  it("prints the statistic asked for", () => {
    const skewed: Summary = { ...mean(60_000), median: 2_000 };
    expect(edgeWait(wait({ b: skewed }), groups, "median").map((line) => line.value)).toEqual([
      "2s"
    ]);
  });
});

const numbers = (mean: number, median: number): Summary => ({
  type: "numerical",
  n: 3,
  mean,
  std: 0,
  min: 0,
  q1: 0,
  median,
  q3: 0,
  max: 0,
  whiskerLow: 0,
  whiskerHigh: 0,
  outliersLow: 0,
  outliersHigh: 0
});

describe("edgeShare", () => {
  const groups = [
    { id: "a", name: "Day", color: "group-2" },
    { id: "b", name: "Night", color: "group-6" }
  ];

  it("divides the cases following the edge by those reaching its source", () => {
    const counts = { a: { cases: 600, events: 700 }, b: { cases: 0, events: 0 } };
    const source = { a: { cases: 1000, events: 1200 }, b: { cases: 250, events: 250 } };
    expect(edgeShare(counts, source, groups)).toEqual([
      { id: "a", color: "group-2", value: "60.0%" }
    ]);
  });
});

describe("edgeFrequency", () => {
  it("prints the count of each Group that follows the edge", () => {
    const groups = [
      { id: "a", name: "Day", color: "group-2" },
      { id: "b", name: "Night", color: "group-6" }
    ];
    const counts = { a: { cases: 12, events: 15 }, b: { cases: 0, events: 0 } };
    expect(edgeFrequency(counts, groups)).toEqual([{ id: "a", color: "group-2", value: "12" }]);
  });
});

describe("edgeLines", () => {
  const groups = [{ id: "a", name: "Day", color: "group-2" }];
  const counts = { a: { cases: 4, events: 6 } };
  const source = { a: { cases: 8, events: 8 } };
  const wait = { summaries: { a: numbers(3_000, 1_000) }, test: null };

  it("prints nothing when labels are off", () => {
    expect(edgeLines("off", counts, source, wait, groups, "mean")).toEqual([]);
  });

  it("prints the count for Frequency and the wait for Waiting time", () => {
    expect(edgeLines("frequency", counts, source, wait, groups, "mean")[0].value).toBe("4");
    expect(edgeLines("share", counts, source, wait, groups, "mean")[0].value).toBe("50.0%");
    expect(edgeLines("waiting", counts, source, wait, groups, "median")[0].value).toBe("1s");
  });
});

describe("edgeStroke", () => {
  const groups = [
    { id: "a", name: "Day", color: "group-2" },
    { id: "b", name: "Night", color: "group-6" }
  ];
  const both = { a: { cases: 3, events: 3 }, b: { cases: 2, events: 2 } };
  const test = (effectSize: number, significant = true): Test => ({
    test: "mannwhitney",
    statistic: 0,
    pValue: significant ? 0.001 : 0.4,
    effectSize,
    effectSigned: effectSize,
    significant,
    higher: "a"
  });
  const wait = (t: Test | null) => ({ summaries: {}, test: t });

  it("takes the colour of the one Group that follows the edge", () => {
    expect(edgeStroke({ a: { cases: 0, events: 0 }, b: { cases: 2, events: 2 } }, [], groups)).toBe(
      "var(--group-6)"
    );
  });

  it("stays grey with one Group compared or no significant test", () => {
    expect(edgeStroke({ a: both.a }, [], groups.slice(0, 1))).toBeNull();
    expect(edgeStroke(both, [wait(test(0.6, false))], groups)).toBeNull();
    expect(edgeStroke(both, [], groups)).toBeNull();
  });

  it("takes the strongest significant test's step on the effect ramp", () => {
    expect(edgeStroke(both, [wait(test(0.05))], groups)).toBe("var(--effect-1)");
    expect(edgeStroke(both, [wait(test(0.6))], groups)).toBe("var(--effect-4)");
    expect(edgeStroke(both, [wait(test(0.35)), wait(test(0.2))], groups)).toBe("var(--effect-3)");
    expect(edgeStroke(both, [wait(test(0.6, false)), wait(test(0.05))], groups)).toBe(
      "var(--effect-1)"
    );
  });
});

describe("perCase", () => {
  const caseCounts = new Map([
    ["a", 1000],
    ["b", 100]
  ]);
  const edges = [
    { counts: { a: { cases: 900, events: 1800 }, b: { cases: 10, events: 10 } } },
    { counts: { a: { cases: 100, events: 100 }, b: { cases: 50, events: 75 } } }
  ];

  it("divides one Group's counts by the cases that Group holds", () => {
    expect(perCase(edges[0].counts, "a", caseCounts)).toEqual({ cases: 0.9, events: 1.8 });
    expect(perCase(edges[0].counts, "b", caseCounts)).toEqual({ cases: 0.1, events: 0.1 });
  });

  it("reads a Group that never got there as zero", () => {
    expect(perCase({}, "a", caseCounts)).toEqual({ cases: 0, events: 0 });
  });

  it("ranks against the busiest share of any Group, so both panels share one scale", () => {
    expect(busiestPerCase(edges, caseCounts, "cases")).toBe(0.9);
    expect(busiestPerCase(edges, caseCounts, "events")).toBe(1.8);
  });
});

describe("edgeBlocks", () => {
  const on = (attribute: string) => ({
    key: attribute,
    place: { kind: "edge" as const, source: 2, target: 3, label: "A → B" },
    attribute,
    value: null,
    block: { summaries: {}, test: null, method: null }
  });
  const findings = [on("Transition Time"), on("Edge Frequency")];

  it("keeps only the attribute asked for", () => {
    const blocks = edgeBlocks(findings, "Edge Frequency").get("2->3");
    expect(blocks).toHaveLength(1);
    expect(blocks?.[0]).toBe(findings[1].block);
  });

  it("keeps every test for null", () => {
    expect(edgeBlocks(findings, null).get("2->3")).toHaveLength(2);
  });
});

describe("pooledWait", () => {
  const numerical = (mean: number, n: number) =>
    ({ type: "numerical", n, mean, median: mean }) as unknown as Summary;
  const groups = [
    { id: "a", name: "A", color: "group-a" },
    { id: "b", name: "B", color: "group-b" }
  ];

  it("weights each Group's figure by the waits it measured", () => {
    const wait = { summaries: { a: numerical(100, 1), b: numerical(400, 3) } } as never;
    expect(pooledWait(wait, groups, "mean")).toBe(325);
  });

  it("is null where no Group measured a wait", () => {
    expect(pooledWait(undefined, groups, "mean")).toBeNull();
    expect(pooledWait({ summaries: {} } as never, groups, "mean")).toBeNull();
  });
});

describe("waitDarkness", () => {
  it("runs from 0 for no wait to 1 for the longest", () => {
    expect(waitDarkness(0, 1000)).toBe(0);
    expect(waitDarkness(1000, 1000)).toBe(1);
  });

  it("darkens in proportion to the wait", () => {
    expect(waitDarkness(250, 1000)).toBe(0.25);
    expect(waitDarkness(500, 1000)).toBe(0.5);
  });
});
