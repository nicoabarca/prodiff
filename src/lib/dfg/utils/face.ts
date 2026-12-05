/**
 * What a node or an edge prints on its face, and how thick an edge is drawn.
 * Everything here reads figures already in hand, so changing a measure never
 * touches the backend and never moves a box.
 */
import { formatDuration, formatNumber } from "$lib/format";
import { TRANSITION_TIME } from "$lib/analysis/attributes";
import type { AttributeBlock } from "$lib/analysis/types";
import type { Counts, ResponseDfg } from "$lib/dfg/invokers/types";
import type { EdgeLabel, FaceGroup, Measure, NodeBar } from "$lib/dfg/types";
import type { Finding } from "$lib/dfg/utils/findings";
import { edgeId, unionCount } from "$lib/dfg/utils/fold";
import type { Statistic } from "$lib/tree/types";
import { effectColor, effectStep } from "$lib/tree/utils/effect";
import type { EdgeWait } from "$lib/tree/utils/flow";

/** The thinnest and thickest an edge is ever drawn, in SVG user units. */
export const EDGE_WIDTH_MIN = 1.5;
export const EDGE_WIDTH_MAX = 8;

/** How thick every edge is drawn under a uniform width, in SVG user units. */
export const EDGE_WIDTH_UNIFORM = 2;

/** How thick every edge is drawn under Waiting time, wide enough for its shade to read, in SVG user units. */
export const EDGE_WIDTH_WAIT = 3;

/**
 * One entry per Group, in the order they are compared, so each can be printed
 * in its own colour. `null` where that Group never reached here.
 */
export function faceCounts(
  counts: Record<string, Counts>,
  groups: FaceGroup[],
  measure: Measure
): Record<string, string | null> {
  return Object.fromEntries(
    groups.map((group) => {
      const value = counts[group.id]?.[measure] ?? 0;
      return [group.id, value === 0 ? null : formatNumber(value)];
    })
  );
}

/**
 * How an activity's count in `measure` splits between the Groups, from 0 to 1
 * and summing to 1, keyed by Group id. `adjusted` divides each Group's count by
 * the cases that Group holds first, so a larger Group does not fill more of the
 * bar for its size alone. Empty with the bar off, or where fewer than two
 * Groups reach the activity.
 */
export function groupSplit(
  counts: Record<string, Counts>,
  groups: FaceGroup[],
  caseCounts: Map<string, number>,
  measure: Measure,
  bar: NodeBar
): Record<string, number> {
  if (bar === "off") return {};
  const weights = groups.map((group): [string, number] => [
    group.id,
    bar === "adjusted"
      ? perCase(counts, group.id, caseCounts)[measure]
      : (counts[group.id]?.[measure] ?? 0)
  ]);
  const total = weights.reduce((sum, [, weight]) => sum + weight, 0);
  if (weights.filter(([, weight]) => weight > 0).length < 2) return {};
  return Object.fromEntries(weights.map(([id, weight]) => [id, weight / total]));
}

/** Edge thickness, between 1.5 and 8, scaled against the busiest edge drawn. */
export function edgeWidth(
  counts: Record<string, Counts>,
  busiest: number,
  measure: Measure
): number {
  if (busiest <= 0) return EDGE_WIDTH_MIN;
  return (
    EDGE_WIDTH_MIN + (unionCount(counts, measure) / busiest) * (EDGE_WIDTH_MAX - EDGE_WIDTH_MIN)
  );
}

/**
 * The Group a node belongs to, which is the one that colours it: the single
 * Group whose cases reach it, or `null` where more than one does and the node
 * is shared.
 */
export function membership(counts: Record<string, Counts>, groups: FaceGroup[]): string | null {
  const reached = groups.filter((group) => (counts[group.id]?.cases ?? 0) > 0);
  return reached.length === 1 ? reached[0].id : null;
}

/**
 * The colour an edge is stroked in, as a CSS colour. An edge one compared
 * Group alone follows takes that Group's colour. An edge where any test differs
 * significantly takes the strongest such test's step on the `--effect-*` ramp,
 * whichever Group is higher. `null` for the default grey.
 */
export function edgeStroke(
  counts: Record<string, Counts>,
  blocks: AttributeBlock[],
  groups: FaceGroup[]
): string | null {
  if (groups.length > 1) {
    const owner = groups.find((group) => group.id === membership(counts, groups));
    if (owner) return `var(--${owner.color})`;
  }
  const effects = blocks.flatMap((block) =>
    block.test?.significant ? [block.test.effectSize] : []
  );
  return effects.length > 0 ? effectColor(effectStep(Math.max(...effects))).fill : null;
}

/**
 * The tested blocks of the edges drawn, by `source->target`, as `graphFindings`
 * corrected them: those of `attribute` only, or every one for `null`.
 */
export function edgeBlocks(
  findings: Finding[],
  attribute: string | null
): Map<string, AttributeBlock[]> {
  const out = new Map<string, AttributeBlock[]>();
  for (const { place, block, attribute: tested } of findings) {
    if (place.kind !== "edge" || (attribute !== null && tested !== attribute)) continue;
    const id = edgeId(place.source, place.target);
    out.set(id, [...(out.get(id) ?? []), block]);
  }
  return out;
}

/**
 * The waits Rust measured, by `source->target`. Only pairs the log holds have
 * one, and only when Transition Time was among the attributes asked for, so a
 * pair that only exists because an activity is hidden is absent by design.
 */
export function transitionsById(graph: ResponseDfg): Map<string, AttributeBlock> {
  return new Map(
    graph.transitions.flatMap((transition) => {
      const wait = transition.attributes[TRANSITION_TIME];
      return wait ? [[edgeId(transition.source, transition.target), wait] as const] : [];
    })
  );
}

/** Under this many milliseconds `formatDuration` rounds a wait to 0s. */
const SUB_SECOND_MS = 500;

/** The units a face rounds a long duration to, largest first, in milliseconds. */
const FACE_UNITS = [
  ["d", 86_400_000],
  ["h", 3_600_000],
  ["m", 60_000]
] as const;

/**
 * A duration as a face prints it. Ten or more of its largest unit print as
 * that unit alone, rounded ("33d", "12h"); less prints two units ("1d 23h").
 * One too short to round to a second prints in ms.
 */
export function durationLabel(ms: number): string {
  if (ms > 0 && ms < SUB_SECOND_MS) return `${Math.max(1, Math.round(ms))}ms`;
  for (const [unit, size] of FACE_UNITS) {
    const value = Math.abs(ms) / size;
    if (value >= 10) return `${ms < 0 ? "-" : ""}${Math.round(value)}${unit}`;
    if (value >= 1) break;
  }
  return formatDuration(ms);
}

/**
 * The wait on an edge in `statistic`, one line per Group, in the order
 * compared. Empty when no Group waited at all: the canvas leaves that edge
 * unlabelled.
 */
export function edgeWait(
  wait: AttributeBlock | undefined,
  groups: FaceGroup[],
  statistic: Statistic
): EdgeWait[] {
  if (!wait) return [];
  const values = groups.flatMap((group) => {
    const summary = wait.summaries[group.id];
    return summary?.type === "numerical" ? [{ group, value: summary[statistic] }] : [];
  });
  if (values.every(({ value }) => value <= 0)) return [];
  return values.map(({ group, value }) => ({
    id: group.id,
    color: group.color,
    value: durationLabel(value)
  }));
}

/**
 * How many cases follow an edge, one line per Group that does, in the order
 * compared. Cases, as Edge Frequency is tested in.
 */
export function edgeFrequency(counts: Record<string, Counts>, groups: FaceGroup[]): EdgeWait[] {
  return groups.flatMap((group) => {
    const value = counts[group.id]?.cases ?? 0;
    return value === 0 ? [] : [{ id: group.id, color: group.color, value: formatNumber(value) }];
  });
}

/**
 * The share of the cases reaching an edge's source that follow it, one line
 * per Group that does, in the order compared. The share Edge Frequency tests.
 */
export function edgeShare(
  counts: Record<string, Counts>,
  source: Record<string, Counts>,
  groups: FaceGroup[]
): EdgeWait[] {
  return groups.flatMap((group) => {
    const followed = counts[group.id]?.cases ?? 0;
    const reached = source[group.id]?.cases ?? 0;
    if (followed === 0 || reached === 0) return [];
    return [
      { id: group.id, color: group.color, value: `${((followed / reached) * 100).toFixed(1)}%` }
    ];
  });
}

/**
 * An edge's wait in `statistic` across `groups`, each Group's figure weighted
 * by how many waits it measured, in milliseconds. `null` where no Group
 * measured one.
 */
export function pooledWait(
  wait: AttributeBlock | undefined,
  groups: FaceGroup[],
  statistic: Statistic
): number | null {
  if (!wait) return null;
  let total = 0;
  let n = 0;
  for (const group of groups) {
    const summary = wait.summaries[group.id];
    if (summary?.type !== "numerical" || summary.n === 0) continue;
    total += summary[statistic] * summary.n;
    n += summary.n;
  }
  return n === 0 ? null : total / n;
}

/**
 * How dark an edge is drawn under Waiting time, from 0 for no wait to 1 for
 * `longest`, in proportion to its wait: one twice as long is twice as dark.
 */
export function waitDarkness(value: number, longest: number): number {
  if (longest <= 0 || value <= 0) return 0;
  return Math.min(1, value / longest);
}

/**
 * The grey an edge is stroked in under Waiting time, from a light grey at 0 to
 * the foreground at 1, as a CSS colour. Reads in either theme.
 */
export function waitStroke(darkness: number): string {
  const percent = Math.round(darkness * 100);
  return `color-mix(in oklab, var(--foreground) ${percent}%, color-mix(in oklab, var(--muted-foreground) 45%, var(--background)))`;
}

/** The lines an edge prints beside it under `label`. Empty draws no label. */
export function edgeLines(
  label: EdgeLabel,
  counts: Record<string, Counts>,
  source: Record<string, Counts>,
  wait: AttributeBlock | undefined,
  groups: FaceGroup[],
  statistic: Statistic
): EdgeWait[] {
  if (label === "frequency") return edgeFrequency(counts, groups);
  if (label === "share") return edgeShare(counts, source, groups);
  if (label === "waiting") return edgeWait(wait, groups, statistic);
  return [];
}

/** The busiest of a set, for scaling every other one against. */
export function busiest(of: { counts: Record<string, Counts> }[], measure: Measure): number {
  return of.reduce((top, one) => Math.max(top, unionCount(one.counts, measure)), 0);
}

/**
 * One Group's counts divided by how many cases that Group holds: the share of
 * its cases for `cases`, events per case for `events`. What a split panel
 * thickens by, so a Group ten times larger does not draw ten times thicker.
 */
export function perCase(
  counts: Record<string, Counts>,
  id: string,
  caseCounts: Map<string, number>
): Counts {
  const n = Math.max(caseCounts.get(id) ?? 0, 1);
  const own = counts[id];
  return own ? { cases: own.cases / n, events: own.events / n } : { cases: 0, events: 0 };
}

/** The busiest of a set per case of each Group, across every Group, so all split panels share it. */
export function busiestPerCase(
  of: { counts: Record<string, Counts> }[],
  caseCounts: Map<string, number>,
  measure: Measure
): number {
  return of.reduce(
    (top, one) =>
      Math.max(
        top,
        ...[...caseCounts.keys()].map((id) => perCase(one.counts, id, caseCounts)[measure])
      ),
    0
  );
}
