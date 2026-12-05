<script lang="ts">
  import {
    SvelteFlow,
    Background,
    Controls,
    type Edge,
    type FitViewOptions,
    type Node,
    type Viewport
  } from "@xyflow/svelte";
  import "@xyflow/svelte/dist/style.css";
  import ExportImage from "$lib/components/flow-export/export-image.svelte";
  import { Skeleton } from "$lib/components/ui/skeleton/index.js";
  import ActivityNode from "$lib/dfg/components/node.svelte";
  import RoutedEdge from "$lib/dfg/components/edge.svelte";
  import Frame from "$lib/dfg/components/frame.svelte";
  import Refit from "$lib/dfg/components/refit.svelte";
  import type { Counts, ResponseDfg } from "$lib/dfg/invokers/types";
  import { inspect, selected, view } from "$lib/dfg/state/view.svelte";
  import { flash, shownVariant } from "$lib/dfg/state/variants.svelte";
  import {
    busiest,
    busiestPerCase,
    EDGE_WIDTH_MAX,
    EDGE_WIDTH_MIN,
    EDGE_WIDTH_UNIFORM,
    edgeBlocks,
    edgeLines,
    edgeStroke,
    edgeWidth,
    faceCounts,
    membership,
    perCase,
    pooledWait,
    groupSplit,
    transitionsById,
    waitDarkness,
    waitStroke
  } from "$lib/dfg/utils/face";
  import { builtAttributes, paintedAttribute, shownEdgeLabel } from "$lib/dfg/utils/display";
  import { faded } from "$lib/dfg/utils/emphasis";
  import { figureAttributes, nodeFigure, nodeFigures } from "$lib/dfg/utils/figure";
  import { END_ID, START_ID, type DfgEdgeData, type FaceGroup } from "$lib/dfg/types";
  import { along, arrow, nearest, prepareRoute } from "$lib/dfg/utils/arrow";
  import {
    edgePlace,
    nodeDifferences,
    placeKey,
    testedPlaces,
    type Finding
  } from "$lib/dfg/utils/findings";
  import { litPath, type LitPath } from "$lib/dfg/utils/fold";
  import { light } from "$lib/dfg/utils/light";
  import { LABEL_STOPS, labelSize, settleLabels, type Size } from "$lib/dfg/utils/labels";
  import { edgeKey, layout, nodeSize, straightRoute, type Placement } from "$lib/dfg/utils/layout";
  import { addedSince, type Simplified } from "$lib/dfg/utils/simplify";
  import { onDestroy, untrack } from "svelte";

  let {
    graph,
    simplified,
    findings,
    groups,
    stale,
    focus = null,
    layoutFrom = null,
    fits = true,
    exportName = "directly-follows-graph",
    refitAt = 0,
    frameOn = null,
    spotlight = null,
    viewport = $bindable<Viewport>({ x: 0, y: 0, zoom: 1 })
  }: {
    graph: ResponseDfg;
    simplified: Simplified;
    findings: Finding[];
    groups: FaceGroup[];
    stale: boolean;
    focus?: string | null;
    layoutFrom?: Simplified | null;
    fits?: boolean;
    exportName?: string;
    refitAt?: number;
    frameOn?: { ids: number[]; at: number } | null;
    spotlight?: LitPath | null;
    viewport?: Viewport;
  } = $props();

  /** The cut with only what this panel's Group reaches, which is what it lays
      out on when it lays out alone. */
  const ownGraph = $derived.by((): Simplified => {
    if (focus === null) return simplified;
    const nodes = simplified.nodes.filter((node) => (node.counts[focus]?.cases ?? 0) > 0);
    const ids = new Set(nodes.map((node) => node.id));
    const edges = simplified.edges.filter(
      (edge) => ids.has(edge.source) && ids.has(edge.target) && (edge.counts[focus]?.cases ?? 0) > 0
    );
    return { ...simplified, nodes, edges };
  });

  /** What the boxes are placed from. A split panel is handed the whole cut, so
      both panels share one set of coordinates and an activity sits in the same
      place on either side. */
  const placedGraph = $derived(layoutFrom ?? ownGraph);

  const caseCounts = $derived(new Map(graph.groups.map((group) => [group.id, group.caseCount])));

  /**
   * The counts a panel thickens edges by. A split panel narrows them to
   * its one Group, per case of that Group, and ranks them against every
   * Group's, so both panels draw on one scale.
   */
  const facing = (counts: Record<string, Counts>): Record<string, Counts> =>
    focus === null ? counts : { [focus]: perCase(counts, focus, caseCounts) };

  const shown = $derived(focus === null ? groups : groups.filter((group) => group.id === focus));

  const nodeTypes = { activity: ActivityNode };
  const edgeTypes = { routed: RoutedEdge };

  const waits = $derived(transitionsById(graph));
  const differences = $derived(nodeDifferences(findings));
  const labels = $derived(new Map(graph.nodes.map((node) => [node.id, node.label])));
  const measuredNodes = $derived(new Map(graph.nodes.map((node) => [node.id, node])));
  const figure = $derived(nodeFigure(view, figureAttributes(graph)));
  const built = $derived(builtAttributes(graph));
  const edgeLabel = $derived(shownEdgeLabel(view.edgeLabel, built));
  /** The tests an edge is coloured by: those of the figure it prints. */
  const measured = $derived(edgeBlocks(findings, paintedAttribute(edgeLabel)));

  /** What Focus fades. A split panel already draws one Group, so only findings fade there. */
  const fading = $derived({
    emphasis: focus === null ? view.emphasis : "all",
    findingsOnly: view.findingsOnly
  });
  const groupIds = $derived(groups.map((group) => group.id));
  const drawnLabels = $derived(new Map(simplified.nodes.map((node) => [node.id, node.label])));
  const tested = $derived(testedPlaces(findings));

  /** Whether a click on an edge opens the tests panel: some test was run on it. */
  const edgeInspectable = (source: number, target: number) =>
    tested.has(placeKey({ kind: "edge", source, target, label: "" }));

  /** A click on an activity some test was run on opens the tests panel on it; any other node only selects. */
  function clickNode(id: number) {
    const label = drawnLabels.get(id);
    if (label === undefined || !tested.has(placeKey({ kind: "node", id, label }))) {
      selected.id = id;
      return;
    }
    inspect({ kind: "node", id, label });
  }

  /** A click on an inspectable edge opens the tests panel on it. */
  function clickEdge(edge: Edge) {
    if (!(edge.data as DfgEdgeData).clickable) return;
    inspect(edgePlace(Number(edge.source), Number(edge.target), drawnLabels));
  }

  /** What reaches each node drawn or placed, for the share of it an edge carries. */
  const reaching = $derived(
    new Map([...placedGraph.nodes, ...simplified.nodes].map((node) => [node.id, node.counts]))
  );

  /** The lines an edge prints beside it, for the Groups given. */
  const linesOf = (
    edge: { source: number; target: number; counts: Record<string, Counts> },
    of: FaceGroup[]
  ) =>
    edgeLines(
      edgeLabel,
      edge.counts,
      reaching.get(edge.source) ?? {},
      waits.get(edgeKey(edge.source, edge.target)),
      of,
      view.statistic
    );

  /** Every edge label's box, sized for every compared Group, so both split
      panels reserve the same room and place it in the same spot. Empty when
      edges print no label, so no room is kept for one. */
  const labelSizes = $derived(
    new Map(
      placedGraph.edges.flatMap((edge) => {
        const key = edgeKey(edge.source, edge.target);
        const size = labelSize(linesOf(edge, groups), groups.length > 1);
        return size ? [[key, size] as [string, Size]] : [];
      })
    )
  );

  /** The Variant a row's eye lit, if it is still on the graph, over the place
      `spotlight` names. */
  const highlight = $derived(
    light({
      variant: litPath(graph.variants, shownVariant.key, simplified.variants.keys, labels, focus),
      finding: spotlight
    })
  );

  /** How long what a slider adds glows before it has faded out, in milliseconds. Matches `dfg-added` in `app.css`. */
  const FLASH_MS = 3000;

  // What a slider adds glows once the placement drawing it lands, against the
  // graph placed before it; a placement for the same graph lights nothing. `at`
  // restarts the fade on a place that is added again.
  let added = $state.raw<(LitPath & { at: number }) | null>(null);
  let laidFor: Simplified | null = null;
  let flashSeen = untrack(() => flash.at);
  let flashTimer: ReturnType<typeof setTimeout> | undefined;
  onDestroy(() => clearTimeout(flashTimer));

  function lightAdded(before: Simplified | null, after: Simplified) {
    if (before === null || before === after || flash.at === flashSeen) return;
    flashSeen = flash.at;
    const fresh = addedSince(before, after);
    if (fresh.nodes.size === 0 && fresh.edges.size === 0) return;
    clearTimeout(flashTimer);
    added = { ...fresh, at: flash.at };
    flashTimer = setTimeout(() => (added = null), FLASH_MS);
  }

  // ELK is asynchronous, so the placement lands a tick after the topology
  // changes. The token drops a result whose request has already been superseded.
  let placement = $state.raw<Placement | null>(null);
  let placedAt = $state(0);
  let pending = 0;
  $effect(() => {
    const request = ++pending;
    const wanted = {
      graph: placedGraph,
      direction: view.direction,
      measure: view.measure,
      labels: labelSizes
    };
    layout(wanted.graph, wanted.direction, wanted.measure, wanted.labels).then((laid) => {
      if (request !== pending) return;
      const before = laidFor;
      laidFor = wanted.graph;
      lightAdded(before, wanted.graph);
      placement = laid;
      placedAt += 1;
    });
  });

  // A refit asked for while a cut is changing has to wait for the placement it
  // is meant to frame, which lands a tick after the topology does.
  let asked: number | null = null;
  let waiting = false;
  let fitAt = $state(0);
  $effect(() => {
    const wanted = refitAt;
    const placed = placedAt;
    if (asked === null) {
      asked = wanted;
      return;
    }
    if (wanted !== asked) {
      asked = wanted;
      waiting = true;
      return;
    }
    if (waiting && placed > 0) {
      waiting = false;
      fitAt += 1;
    }
  });

  const flow = $derived.by((): { nodes: Node[]; edges: Edge[] } => {
    const placed = placement;
    if (!placed) return { nodes: [], edges: [] };

    const boxes = new Map(
      placedGraph.nodes.flatMap((node) => {
        const position = placed.nodes.get(node.id);
        return position ? [[node.id, { ...position, ...nodeSize(node.id) }]] : [];
      })
    );

    // A split panel draws only what its own Group reaches. The box stays in the
    // placement either way, so dropping it here never moves the rest.
    const unreachedNode = (counts: Record<string, Counts>) =>
      focus !== null && (counts[focus]?.cases ?? 0) === 0;

    const nodes: Node[] = simplified.nodes.flatMap((node) => {
      const box = boxes.get(node.id);
      if (!box) return [];
      if (unreachedNode(node.counts)) return [];
      // On a split panel only an activity this Group alone reaches carries its
      // accent; everything both reach is the Original's grey on both sides.
      const owner = membership(node.counts, groups);
      return [
        {
          id: String(node.id),
          type: "activity",
          position: { x: box.x, y: box.y },
          width: box.width,
          height: box.height,
          draggable: false,
          data: {
            label: node.label,
            kind: node.kind,
            groups: shown,
            counts:
              node.kind === "activity"
                ? nodeFigures(
                    node.counts,
                    measuredNodes.get(node.id),
                    figure,
                    view.statistic,
                    caseCounts,
                    shown
                  )
                : faceCounts(node.counts, shown, view.measure),
            split:
              node.kind === "activity"
                ? groupSplit(node.counts, shown, caseCounts, view.measure, view.nodeBar)
                : {},
            differences: differences.get(node.id) ?? null,
            membership: focus === null ? owner : owner === focus ? focus : null,
            selected: selected.id === node.id,
            direction: view.direction,
            highlighted: false,
            dimmed:
              node.kind === "activity" &&
              faded({ counts: node.counts, finding: differences.has(node.id) }, fading, groupIds),
            added: 0,
            focus
          }
        }
      ];
    });

    // Under Waiting time an edge is shaded and thickened by its wait, against
    // the longest of every edge across every Group, so both split panels share
    // one scale. `null` where no wait was measured.
    const waitOf = (edge: { source: number; target: number }, of: FaceGroup[]) =>
      pooledWait(waits.get(edgeKey(edge.source, edge.target)), of, view.statistic);
    const longestWait =
      edgeLabel === "waiting"
        ? simplified.edges.reduce((top, edge) => Math.max(top, waitOf(edge, groups) ?? 0), 0)
        : 0;
    const darknessOf = (edge: { source: number; target: number }) => {
      if (edgeLabel !== "waiting") return null;
      const wait = waitOf(edge, shown);
      return wait === null ? null : waitDarkness(wait, longestWait);
    };

    const visible = new Set(nodes.map((node) => Number(node.id)));
    const drawn = simplified.edges
      .filter((edge) => visible.has(edge.source) && visible.has(edge.target))
      .filter((edge) => focus === null || (edge.counts[focus]?.cases ?? 0) > 0)
      .map((edge) => {
        const key = edgeKey(edge.source, edge.target);
        const points =
          placed.routes.get(key) ??
          straightRoute(
            boxes.get(edge.source) ?? null,
            boxes.get(edge.target) ?? null,
            view.direction
          );
        return {
          edge,
          key,
          lines: linesOf(edge, shown),
          stroke: edgeStroke(edge.counts, measured.get(key) ?? [], groups),
          darkness: darknessOf(edge),
          route: prepareRoute(points)
        };
      });

    // ELK reserves each label's room beside its edge; a label is drawn on the
    // edge's own line, at the first spot along it that covers nothing else.
    const settled = settleLabels(
      drawn.flatMap(({ edge, key, lines, route }) => {
        const reserved = placed.labels.get(key);
        const size = labelSizes.get(key);
        if (lines.length === 0 || !reserved || !size) return [];
        const onLine =
          edge.source === edge.target
            ? [reserved]
            : [nearest(route, reserved), ...LABEL_STOPS.map((stop) => along(route, stop))];
        return [{ key, size, onLine, reserved }];
      }),
      [...boxes.values()]
    );

    const busiestEdge =
      focus === null
        ? busiest(simplified.edges, view.measure)
        : busiestPerCase(simplified.edges, caseCounts, view.measure);
    const edges: Edge[] = drawn.map(({ edge, key, lines, stroke: tested, darkness, route }) => {
      const stroke = tested ?? (darkness === null ? null : waitStroke(darkness));
      const width =
        view.edgeWidth === "uniform"
          ? EDGE_WIDTH_UNIFORM
          : edgeLabel === "waiting"
            ? EDGE_WIDTH_MIN + (darkness ?? 0) * (EDGE_WIDTH_MAX - EDGE_WIDTH_MIN)
            : edgeWidth(facing(edge.counts), busiestEdge, view.measure);
      const shape = arrow(route, boxes.get(edge.target) ?? null, width);
      const clickable = edgeInspectable(edge.source, edge.target);
      return {
        id: key,
        class: clickable ? "cursor-pointer" : undefined,
        source: String(edge.source),
        target: String(edge.target),
        type: "routed",
        data: {
          shaft: shape.shaft,
          head: shape.head,
          width,
          stroke,
          label: lines,
          dotted: shown.length > 1,
          labelAt: settled.get(key) ?? along(route, 0.5),
          boundary: edge.source === START_ID || edge.target === END_ID,
          clickable,
          highlighted: false,
          dimmed: faded(
            {
              counts: edge.counts,
              finding: (measured.get(key) ?? []).some((block) => block.test?.significant)
            },
            fading,
            groupIds
          ),
          added: 0
        }
      };
    });

    return { nodes, edges };
  });

  // Svelte Flow owns these arrays while the user pans, so they are local state
  // re-seeded from the layout and the lit Variant. The highlight is applied over
  // the finished layout, so lighting a Variant never re-runs the layout. What a
  // slider added glows over any highlight, without dimming the rest.
  let nodes = $state.raw<Node[]>([]);
  let edges = $state.raw<Edge[]>([]);
  $effect(() => {
    const lit = highlight;
    const fresh = added;
    if (lit === null && fresh === null) {
      nodes = flow.nodes;
      edges = flow.edges;
      return;
    }
    nodes = flow.nodes.map((node) => {
      const on = lit === null || lit.nodes.has(node.id);
      const glow = fresh?.nodes.has(node.id) ? fresh.at : 0;
      return {
        ...node,
        data: {
          ...node.data,
          highlighted: lit !== null && on,
          dimmed: !on || Boolean(node.data.dimmed),
          added: glow
        }
      };
    });
    edges = flow.edges.map((edge) => {
      const on = lit === null || lit.edges.has(edge.id);
      const glow = fresh?.edges.has(edge.id) ? fresh.at : 0;
      return {
        ...edge,
        data: {
          ...edge.data,
          highlighted: lit !== null && on,
          dimmed: !on || Boolean(edge.data?.dimmed),
          added: glow
        }
      };
    });
  });

  let exporting = $state(false);

  // Svelte Flow's own Controls are drawn inside the flow's box on the left, and
  // the Behaviour and Paths sliders on the right, so a fit that only knows the
  // box centres the graph underneath them. Insetting both sides by what covers
  // them leaves the graph in the part the user can actually see.
  // Padding is in the CSS pixels Svelte Flow expects.
  const FIT_MARGIN = 24;
  const FLOW_CONTROLS_WIDTH = 52;
  const CUTS_WIDTH = 64;
  const fitViewOptions: FitViewOptions = {
    padding: {
      top: `${FIT_MARGIN}px`,
      right: `${CUTS_WIDTH + FIT_MARGIN}px`,
      bottom: `${FIT_MARGIN}px`,
      left: `${FLOW_CONTROLS_WIDTH + FIT_MARGIN}px`
    }
  };
</script>

<div class="relative min-h-0 flex-1 {stale ? 'opacity-60' : ''}">
  {#if placement === null}
    <div class="absolute inset-0 flex items-center justify-center p-8">
      <Skeleton class="h-full w-full" />
    </div>
  {/if}
  <SvelteFlow
    bind:nodes
    bind:edges
    bind:viewport
    {nodeTypes}
    {edgeTypes}
    fitView={fits}
    {fitViewOptions}
    minZoom={0.05}
    nodesDraggable={false}
    elementsSelectable={false}
    onlyRenderVisibleElements={!exporting}
    onnodeclick={({ node }) => clickNode(Number(node.id))}
    onedgeclick={({ edge }) => clickEdge(edge)}
    onpaneclick={() => (selected.id = null)}
  >
    <Background />
    {#if fits}
      <Refit at={fitAt} options={fitViewOptions} />
    {/if}
    {#if frameOn}
      <Frame ids={frameOn.ids} at={frameOn.at} options={fitViewOptions} />
    {/if}
    <Controls showLock={false} {fitViewOptions}>
      <ExportImage name={exportName} bind:exporting />
    </Controls>
  </SvelteFlow>
</div>
