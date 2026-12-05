/** Positions and routes a simplified DFG with ELK. */
import ELK from "elkjs/lib/elk.bundled.js";
import type { ElkNode } from "elkjs/lib/elk-api";
import {
  END_ID,
  START_ID,
  type Direction,
  type Measure,
  type Point,
  type Rect
} from "$lib/dfg/types";
import { edgeId, unionCount } from "$lib/dfg/utils/fold";
import type { Size } from "$lib/dfg/utils/labels";
import type { Simplified } from "$lib/dfg/utils/simplify";

export const NODE_WIDTH = 180;
export const NODE_HEIGHT = 96;
export const TERMINAL_SIZE = 36;

/** `labels` holds the centre of each edge label ELK placed, keyed by edge. */
export interface Placement {
  nodes: Map<number, Point>;
  routes: Map<string, Point[]>;
  labels: Map<string, Point>;
}

const elk = new ELK();
const cache = new Map<string, Placement>();

const CACHE_LIMIT = 12;

const LOOP_REACH = 36;

export const edgeKey = edgeId;

export const isTerminal = (id: number) => id === START_ID || id === END_ID;

export function nodeSize(id: number): { width: number; height: number } {
  return isTerminal(id)
    ? { width: TERMINAL_SIZE, height: TERMINAL_SIZE }
    : { width: NODE_WIDTH, height: NODE_HEIGHT };
}

/** A handle-to-handle route for the rare edge ELK declines to section. */
export function straightRoute(
  source: Rect | null,
  target: Rect | null,
  direction: Direction
): Point[] {
  if (!source || !target) return [];
  if (direction === "LR") {
    return [
      { x: source.x + source.width, y: source.y + source.height / 2 },
      { x: target.x, y: target.y + target.height / 2 }
    ];
  }
  return [
    { x: source.x + source.width / 2, y: source.y + source.height },
    { x: target.x + target.width / 2, y: target.y }
  ];
}

/** Cache key for layout topology, direction, edge priority and label boxes. */
export function topologyKey(
  graph: Simplified,
  direction: Direction,
  measure: Measure,
  labels: Map<string, Size>
): string {
  return JSON.stringify([
    direction,
    graph.nodes.map((node) => node.id),
    graph.edges.map((edge) => {
      const size = labels.get(edgeKey(edge.source, edge.target));
      return [
        edge.source,
        edge.target,
        unionCount(edge.counts, measure),
        size ? [size.width, size.height] : null
      ];
    })
  ]);
}

/**
 * Routes a self-loop beside its activity node, as the start point followed by
 * one cubic: the shape every other route already has.
 */
function selfLoop(corner: Point, id: number, direction: Direction): Point[] {
  const { width, height } = nodeSize(id);
  const reach = LOOP_REACH;
  if (direction === "LR") {
    const startX = corner.x + width * 0.3;
    const endX = corner.x + width * 0.7;
    const y = corner.y + height;
    return [
      { x: startX, y },
      { x: startX - 4, y: y + reach },
      { x: endX + 4, y: y + reach },
      { x: endX, y }
    ];
  }
  const x = corner.x + width;
  const startY = corner.y + height * 0.3;
  const endY = corner.y + height * 0.7;
  return [
    { x, y: startY },
    { x: x + reach, y: startY - 4 },
    { x: x + reach, y: endY + 4 },
    { x, y: endY }
  ];
}

/**
 * Where a self-loop's label sits: just past the far side of the loop, which
 * ELK never sees and so reserves no room for.
 */
function selfLoopLabel(corner: Point, id: number, direction: Direction, size: Size): Point {
  const { width, height } = nodeSize(id);
  // A cubic with both controls at LOOP_REACH peaks at three quarters of it.
  const reach = LOOP_REACH * 0.75 + 4;
  if (direction === "LR") {
    return { x: corner.x + width / 2, y: corner.y + height + reach + size.height / 2 };
  }
  return { x: corner.x + width + reach + size.width / 2, y: corner.y + height / 2 };
}

/**
 * Ranks the nodes so the busiest flow runs forward, by Eades, Lin and Smyth's
 * greedy heuristic weighted by each edge's count: sinks go last, sources
 * first, and otherwise the node the nodes already placed first send the most
 * to is placed next, ties going to the one whose outgoing weight most exceeds
 * its incoming weight. An activity every case returns to still follows Start.
 * An edge from a later node to an earlier one is a back edge.
 */
export function forwardOrder(graph: Simplified, measure: Measure): Map<number, number> {
  const out = new Map<number, Map<number, number>>();
  const into = new Map<number, Map<number, number>>();
  for (const node of graph.nodes) {
    out.set(node.id, new Map());
    into.set(node.id, new Map());
  }
  for (const edge of graph.edges) {
    if (edge.source === edge.target) continue;
    const weight = unionCount(edge.counts, measure);
    out.get(edge.source)?.set(edge.target, weight);
    into.get(edge.target)?.set(edge.source, weight);
  }
  const sum = (edges: Map<number, number>) => {
    let total = 0;
    for (const weight of edges.values()) total += weight;
    return total;
  };
  const remove = (id: number) => {
    for (const target of out.get(id)!.keys()) into.get(target)!.delete(id);
    for (const source of into.get(id)!.keys()) out.get(source)!.delete(id);
    out.delete(id);
    into.delete(id);
  };

  /** What the nodes already placed first send to each node not yet placed. */
  const reached = new Map<number, number>();
  const head: number[] = [];
  const tail: number[] = [];
  while (out.size > 0) {
    const ids = [...out.keys()].sort((a, b) => a - b);
    const sink = ids.find((id) => out.get(id)!.size === 0);
    if (sink !== undefined) {
      tail.unshift(sink);
      remove(sink);
      continue;
    }
    const lead = (id: number) => sum(out.get(id)!) - sum(into.get(id)!);
    const fed = (id: number) => reached.get(id) ?? 0;
    const ahead = (id: number, best: number) =>
      fed(id) > fed(best) || (fed(id) === fed(best) && lead(id) > lead(best));
    const next =
      ids.find((id) => into.get(id)!.size === 0) ??
      ids.reduce((best, id) => (ahead(id, best) ? id : best));
    for (const [target, weight] of out.get(next)!) {
      reached.set(target, fed(target) + weight);
    }
    head.push(next);
    remove(next);
  }
  return new Map([...head, ...tail].map((id, rank) => [id, rank]));
}

function elkGraph(
  graph: Simplified,
  direction: Direction,
  measure: Measure,
  labels: Map<string, Size>
): ElkNode {
  const routed = graph.edges.filter((edge) => edge.source !== edge.target);
  const rank = forwardOrder(graph, measure);
  const backward = (edge: { source: number; target: number }) =>
    rank.get(edge.source)! > rank.get(edge.target)!;
  return {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": direction === "TB" ? "DOWN" : "RIGHT",
      "elk.edgeRouting": "SPLINES",
      "elk.layered.spacing.nodeNodeBetweenLayers": "80",
      "elk.spacing.nodeNode": "90",
      "elk.spacing.edgeNode": "20",
      "elk.spacing.edgeEdge": "12",
      "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
      "elk.layered.considerModelOrder.strategy": "NONE",
      "elk.layered.cycleBreaking.strategy": "GREEDY",
      "elk.edgeLabels.placement": "CENTER",
      "elk.spacing.edgeLabel": "4"
    },
    children: graph.nodes.map((node) => ({
      id: String(node.id),
      ...nodeSize(node.id),
      // Start and End each hold a layer of their own. A plain `FIRST` shares
      // the first layer with every activity simplification left without an
      // incoming edge, drawing them level with Start.
      layoutOptions: isTerminal(node.id)
        ? {
            "elk.layered.layering.layerConstraint":
              node.id === START_ID ? "FIRST_SEPARATE" : "LAST_SEPARATE"
          }
        : ({} as Record<string, string>)
    })),
    edges: routed.map((edge) => {
      const id = edgeKey(edge.source, edge.target);
      const size = labels.get(id);
      // A back edge reaches ELK reversed, so the graph it lays out is acyclic
      // and its layers follow `forwardOrder`; `placementFromElk` turns the
      // route back around.
      const [from, to] = backward(edge) ? [edge.target, edge.source] : [edge.source, edge.target];
      const weight = String(Math.round(unionCount(edge.counts, measure)));
      return {
        id,
        sources: [String(from)],
        targets: [String(to)],
        // ELK leaves a label with no text unplaced at the origin; the text
        // itself is never read, only the box.
        labels: size ? [{ id: `${id}:label`, text: "wait", ...size }] : [],
        layoutOptions: { "elk.priority": weight, "elk.layered.priority.straightness": weight }
      };
    })
  };
}

function placementFromElk(
  graph: Simplified,
  laid: ElkNode,
  direction: Direction,
  sizes: Map<string, Size>
): Placement {
  const nodes = new Map(
    (laid.children ?? []).map((child) => [Number(child.id), { x: child.x ?? 0, y: child.y ?? 0 }])
  );
  const routes = new Map(
    (laid.edges ?? []).flatMap((edge) => {
      const section = edge.sections?.[0];
      if (!section) return [];
      const points = [section.startPoint, ...(section.bendPoints ?? []), section.endPoint];
      const reversed = !edge.id.startsWith(`${edge.sources[0]}->`);
      return [[edge.id, reversed ? points.reverse() : points] as [string, Point[]]];
    })
  );
  const labels = new Map(
    (laid.edges ?? []).flatMap((edge) => {
      const label = edge.labels?.[0];
      if (!label) return [];
      const centre = {
        x: (label.x ?? 0) + (label.width ?? 0) / 2,
        y: (label.y ?? 0) + (label.height ?? 0) / 2
      };
      return [[edge.id, centre] as [string, Point]];
    })
  );
  for (const edge of graph.edges) {
    if (edge.source !== edge.target) continue;
    const corner = nodes.get(edge.source);
    if (!corner) continue;
    const key = edgeKey(edge.source, edge.target);
    routes.set(key, selfLoop(corner, edge.source, direction));
    const size = sizes.get(key);
    if (size) labels.set(key, selfLoopLabel(corner, edge.source, direction, size));
  }
  return { nodes, routes, labels };
}

export async function layout(
  graph: Simplified,
  direction: Direction,
  measure: Measure,
  labels: Map<string, Size>
): Promise<Placement> {
  const key = topologyKey(graph, direction, measure, labels);
  const hit = cache.get(key);
  if (hit) return hit;

  const placement = placementFromElk(
    graph,
    await elk.layout(elkGraph(graph, direction, measure, labels)),
    direction,
    labels
  );
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  cache.set(key, placement);
  return placement;
}
