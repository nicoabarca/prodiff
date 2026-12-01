<script lang="ts">
  /**
   * Every Significance Test on the drawn graph, attribute by attribute: how
   * widely each one differs, and under it every activity or edge that measured
   * it, strongest first. Opened on an activity from the canvas, it lists only
   * that activity's differences until its chip is cleared; opened on an edge,
   * it opens and scrolls to the test the edge is coloured by.
   */
  import Fit from "$lib/components/fit/fit.svelte";
  import AttributeName from "$lib/custom-attributes/components/attribute-name.svelte";
  import { Button } from "$lib/components/ui/button/index.js";
  import { Checkbox } from "$lib/components/ui/checkbox/index.js";
  import * as Collapsible from "$lib/components/ui/collapsible/index.js";
  import { Label } from "$lib/components/ui/label/index.js";
  import * as ScrollArea from "$lib/components/ui/scroll-area/index.js";
  import PlaceTest from "$lib/dfg/components/place-test.svelte";
  import { TRANSITION_TIME } from "$lib/analysis/attributes";
  import { EDGE_FREQUENCY } from "$lib/dfg/types";
  import { clearInspected, inspected, view } from "$lib/dfg/state/view.svelte";
  import { paintedAttribute, shownEdgeLabel, type Built } from "$lib/dfg/utils/display";
  import {
    activityDifferences,
    attributeCaption,
    byAttribute,
    placeKey,
    rank,
    type AttributeTests,
    type Finding
  } from "$lib/dfg/utils/findings";
  import EffectChip from "$lib/tree/components/effect-chip.svelte";
  import { formatNumber } from "$lib/format";
  import { cn } from "$lib/utils";
  import { untrack } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import ChevronRight from "@lucide/svelte/icons/chevron-right";
  import ChevronsDownUp from "@lucide/svelte/icons/chevrons-down-up";
  import ChevronsUpDown from "@lucide/svelte/icons/chevrons-up-down";
  import LoaderCircle from "@lucide/svelte/icons/loader-circle";
  import X from "@lucide/svelte/icons/x";

  let {
    findings,
    built,
    calculating = false,
    groupCount,
    onClose,
    onCompare,
    onChooseAttributes
  }: {
    findings: Finding[];
    built: Built;
    calculating?: boolean;
    groupCount: number;
    onClose: () => void;
    onCompare: () => void;
    onChooseAttributes: () => void;
  } = $props();

  let onlyDifferences = $state(true);

  /** The attributes whose places without a difference are shown under Only differences. */
  const revealed = new SvelteSet<string>();

  const tested = $derived(findings.filter((finding) => finding.block.test).length);
  const significant = $derived(
    findings.filter((finding) => finding.block.test?.significant).length
  );
  const attributes = $derived(byAttribute(findings));

  /** The attributes open. Every one starts closed. */
  const opened = new SvelteSet<string>();
  const isOpen = (attribute: string) => opened.has(attribute);

  /** The activity the panel is narrowed to, from a click on the canvas. */
  const activity = $derived(inspected.place?.kind === "node" ? inspected.place : null);
  const differences = $derived(activity ? activityDifferences(findings, activity.id) : []);

  const painted = $derived(paintedAttribute(shownEdgeLabel(view.edgeLabel, built)));

  /**
   * The finding of the edge clicked on the canvas: the test it is coloured by
   * when it prints a figure, else its strongest difference, else its Waiting
   * Time, else how often it is followed.
   */
  const edgeFinding = $derived.by(() => {
    const place = inspected.place;
    if (place?.kind !== "edge") return null;
    const on = findings.filter((finding) => placeKey(finding.place) === placeKey(place));
    return (
      on.find((finding) => painted !== null && finding.attribute === painted) ??
      rank(on).find((finding) => finding.block.test?.significant) ??
      on.find((finding) => finding.attribute === TRANSITION_TIME) ??
      on.find((finding) => finding.attribute === EDGE_FREQUENCY) ??
      null
    );
  });

  // Each click on an edge opens its attribute and shows it even if it does not differ.
  $effect(() => {
    void inspected.at;
    const finding = edgeFinding;
    if (!finding) return;
    untrack(() => {
      const attribute = finding.attribute;
      opened.add(attribute);
      if (!finding.block.test?.significant) revealed.add(attribute);
    });
  });

  /**
   * The last Collapse all or Expand all, `open` saying which. Either one
   * closes every card: `at` moves on each time.
   */
  let fold = $state({ at: 0, open: false });
  const expanding = $derived(!fold.open);

  function toggleAll() {
    const open = expanding;
    opened.clear();
    if (open) for (const row of attributes) opened.add(row.attribute);
    fold = { at: fold.at + 1, open };
  }

  // A panel opened later starts on every test again.
  $effect(() => () => clearInspected());

  /** What an attribute's tests are counted in: values for a categorical attribute, else its places. */
  const where = (row: AttributeTests) => {
    const count = row.tested;
    if (row.places.some((finding) => finding.value !== null)) {
      return `${count} value${count === 1 ? "" : "s"} across the activities`;
    }
    return row.attribute === TRANSITION_TIME || row.attribute === EDGE_FREQUENCY
      ? `${count} edge${count === 1 ? "" : "s"}`
      : `${count} activit${count === 1 ? "y" : "ies"}`;
  };
</script>

{#snippet collapseButton()}
  <Button variant="outline" size="xs" class="ml-auto shrink-0 text-[0.6875rem]" onclick={toggleAll}>
    {#if expanding}
      <ChevronsUpDown data-icon="inline-start" />
      Expand all
    {:else}
      <ChevronsDownUp data-icon="inline-start" />
      Collapse all
    {/if}
  </Button>
{/snippet}

<aside
  class="border-border bg-sidebar flex w-[26rem] shrink-0 flex-col border-l"
  data-tour="dfg-tests-panel"
>
  <div class="border-border flex shrink-0 flex-col gap-2.5 border-b px-4 pt-3.5 pb-3">
    <div class="flex items-start justify-between gap-2">
      <div class="flex min-w-0 flex-col gap-1">
        <h2 class="text-[0.9375rem] leading-tight font-semibold">Where the groups differ</h2>
        {#if groupCount > 1 && findings.length > 0}
          <p class="text-muted-foreground text-[0.6875rem]">
            {formatNumber(significant)} significant of {formatNumber(tested)} tests on what the graph
            shows
          </p>
        {/if}
      </div>
      <Button
        variant="ghost"
        size="icon-sm"
        class="-mt-1 -mr-2"
        aria-label="Hide tests"
        onclick={onClose}
      >
        <X />
      </Button>
    </div>
    {#if activity && groupCount > 1}
      <div class="flex items-center gap-2">
        <span class="text-muted-foreground text-[0.625rem]">Showing</span>
        <button
          type="button"
          class="border-border hover:bg-muted flex h-6 max-w-full min-w-0 cursor-pointer items-center gap-1 border pr-1 pl-2 text-[0.6875rem] font-medium"
          aria-label="Show every test again"
          title="Show every test again"
          onclick={clearInspected}
        >
          <Fit text="Activity {activity.label}" focusable={false} />
          <X class="size-3 shrink-0" aria-hidden="true" />
        </button>
        {@render collapseButton()}
      </div>
    {:else if groupCount > 1 && findings.length > 0}
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Label class="text-muted-foreground flex items-center gap-1.5 text-[0.625rem]">
          <Checkbox bind:checked={onlyDifferences} />
          Only differences
        </Label>
        {@render collapseButton()}
      </div>
    {/if}
  </div>

  {#if groupCount < 2}
    <div class="flex flex-col items-start gap-2.5 p-4">
      <p class="text-muted-foreground text-xs">
        One-group mode: there is nothing to test against. Compare two groups to see where they
        differ.
      </p>
      <Button size="sm" onclick={onCompare}>Choose a second group</Button>
    </div>
  {:else if calculating}
    <p class="text-muted-foreground flex items-center gap-2 p-4 text-xs">
      <LoaderCircle class="size-3.5 animate-spin" />
      Calculating tests for the variants on screen…
    </p>
  {:else if activity}
    <ScrollArea.Root class="min-h-0 flex-1">
      {#each differences as finding (finding.key)}
        <PlaceTest {finding} named="attribute" collapse={fold.at} />
      {:else}
        <p class="text-muted-foreground px-4 py-3 text-xs">
          No attribute differs significantly at {activity.label}.
        </p>
      {/each}
    </ScrollArea.Root>
  {:else if findings.length === 0}
    <div class="flex flex-col items-start gap-2.5 p-4">
      <p class="text-muted-foreground text-xs">
        No attributes are tested. Choose some to see where the groups differ.
      </p>
      <Button variant="outline" size="sm" onclick={onChooseAttributes}>Choose attributes</Button>
    </div>
  {:else}
    <!-- `min-h-0` is load-bearing: a flex item's automatic minimum size is its
         content, so without it the scroll root grows past the panel. -->
    <ScrollArea.Root class="min-h-0 flex-1">
      {#each attributes as row (row.attribute)}
        {@const open = isOpen(row.attribute)}
        {@const share = row.tested > 0 ? (row.significant / row.tested) * 100 : 0}
        {@const hiding = onlyDifferences && !revealed.has(row.attribute)}
        {@const places = hiding
          ? row.places.filter((finding) => finding.block.test?.significant)
          : row.places}
        {@const hidden = row.places.length - places.length}
        <Collapsible.Root
          {open}
          onOpenChange={() =>
            opened.has(row.attribute) ? opened.delete(row.attribute) : opened.add(row.attribute)}
          class={cn("border-border border-b", open && "bg-background")}
        >
          <Collapsible.Trigger
            class="hover:bg-muted grid w-full cursor-pointer grid-cols-[0.875rem_minmax(0,1fr)_auto] items-center gap-2 py-2.5 pr-4 pl-3 text-left"
          >
            <ChevronRight
              class={cn("text-muted-foreground size-3.5 transition-transform", open && "rotate-90")}
              aria-hidden="true"
            />
            <span class="flex min-w-0 flex-col gap-1">
              <span class="min-w-0 text-[0.8125rem] font-semibold [overflow-wrap:break-word]">
                <AttributeName name={row.attribute} />
              </span>
              <span class="bg-muted relative h-1.5">
                <span class="bg-primary absolute inset-y-0 left-0" style="width:{share}%"></span>
              </span>
              <span
                class="text-muted-foreground min-w-0 text-[0.625rem] [overflow-wrap:break-word]"
              >
                differs at {row.significant} of {where(row)}
              </span>
            </span>
            {#if row.peak}
              <EffectChip test={row.peak.block.test} tooltip={false} />
            {:else}
              <span></span>
            {/if}
          </Collapsible.Trigger>
          <Collapsible.Content>
            {@const caption = attributeCaption(
              row.attribute,
              row.places.some((finding) => finding.value !== null)
            )}
            {#if caption}
              <p class="text-muted-foreground border-border border-t px-6 py-2 text-[0.625rem]">
                {caption}
              </p>
            {/if}
            {#each places as finding (finding.key)}
              <PlaceTest
                {finding}
                reveal={finding.key === edgeFinding?.key ? inspected.at : 0}
                collapse={fold.at}
              />
            {:else}
              <p class="text-muted-foreground border-border border-t px-6 py-2.5 text-[0.6875rem]">
                No place on the graph differs on this attribute.
              </p>
            {/each}
            {#if hidden > 0}
              <button
                type="button"
                class="text-muted-foreground hover:text-foreground border-border w-full cursor-pointer border-t px-6 py-2 text-left text-[0.6875rem] underline"
                onclick={() => revealed.add(row.attribute)}
              >
                Show {hidden}
                {hidden === 1 ? "place" : "places"} without a difference
              </button>
            {:else if hiding === false && onlyDifferences && row.places.some((finding) => !finding.block.test?.significant)}
              <button
                type="button"
                class="text-muted-foreground hover:text-foreground border-border w-full cursor-pointer border-t px-6 py-2 text-left text-[0.6875rem] underline"
                onclick={() => revealed.delete(row.attribute)}
              >
                Hide the places without a difference
              </button>
            {/if}
          </Collapsible.Content>
        </Collapsible.Root>
      {/each}
    </ScrollArea.Root>
  {/if}
</aside>
