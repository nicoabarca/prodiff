<script lang="ts">
  /**
   * One activity's or edge's Significance Test on one attribute, collapsed to
   * the place, its verdict and its magnitude, and opening on both Groups'
   * figures. Clicking anywhere on the card but its chevron frames and lights
   * the place on the canvas; a click that ends a text selection does not.
   * Each time `reveal` moves on past 0 the card opens and scrolls into view;
   * each time `collapse` moves on after the card mounts, it closes.
   */
  import * as Collapsible from "$lib/components/ui/collapsible/index.js";
  import EffectChip from "$lib/tree/components/effect-chip.svelte";
  import SummaryCompare from "$lib/tree/components/summary-compare.svelte";
  import { effectBand } from "$lib/tree/utils/effect";
  import { formatPValue, higherGroup, untestable, verdict } from "$lib/tree/utils/verdict";
  import AttributeName from "$lib/custom-attributes/components/attribute-name.svelte";
  import { isDurationAttribute } from "$lib/analysis/attributes";
  import { EDGE_FREQUENCY, REPETITIONS } from "$lib/dfg/types";
  import { isPointed, point } from "$lib/dfg/state/view.svelte";
  import { placeOutliers } from "$lib/dfg/state/dfg.svelte";
  import { attributeLabel } from "$lib/custom-attributes/state/custom-attributes.svelte";
  import GroupShares from "$lib/dfg/components/group-shares.svelte";
  import {
    builtInVerdict,
    hitCategory,
    hitShares,
    medianIncrease,
    placeTestLine,
    unanimous,
    type Finding
  } from "$lib/dfg/utils/findings";
  import { colorVar } from "$lib/format";
  import { comparedGroups } from "$lib/groups/state/comparison.svelte";
  import { cn } from "$lib/utils";
  import ArrowRight from "@lucide/svelte/icons/arrow-right";
  import ChevronRight from "@lucide/svelte/icons/chevron-right";
  import Square from "@lucide/svelte/icons/square";
  import { tick, untrack } from "svelte";

  let {
    finding,
    named = "place",
    reveal = 0,
    collapse = 0
  }: {
    finding: Finding;
    named?: "place" | "attribute";
    reveal?: number;
    collapse?: number;
  } = $props();

  let open = $state(false);
  let card = $state<HTMLElement | null>(null);

  $effect(() => {
    if (reveal === 0) return;
    open = true;
    void tick().then(() =>
      requestAnimationFrame(() => card?.scrollIntoView({ block: "nearest", behavior: "smooth" }))
    );
  });

  // A card mounted after the last Collapse all keeps what `reveal` opened.
  let collapsedAt = untrack(() => collapse);
  $effect(() => {
    if (collapse === collapsedAt) return;
    collapsedAt = collapse;
    open = false;
  });

  const groups = $derived(comparedGroups());
  const block = $derived(finding.block);
  const duration = $derived(isDurationAttribute(finding.attribute));
  const higher = $derived(higherGroup(block.test, groups));
  const differs = $derived(block.test?.significant ?? false);
  /** The category a two-by-two compares the share of, drawn as one bar per Group. */
  const hit = $derived(hitCategory(finding));

  /**
   * What the attribute measures at this place, for the ones whose name does
   * not say. Listed under its attribute, the panel says it once above them.
   */
  const caption = $derived.by(() => {
    if (named === "place") return null;
    const label = finding.place.label;
    if (finding.value !== null) {
      return `Share of each group's cases at ${label} that ever had ${finding.value} there. A case with several values counts under each.`;
    }
    switch (finding.attribute) {
      case EDGE_FREQUENCY: {
        if (finding.place.kind !== "edge") return null;
        const [source, target] = label.split(" → ");
        return `Of each group's cases that reach ${source}, the share that go straight on to ${target}. A case that passes ${source} several times can take several ways out, so the ways out can add up to more than 100%.`;
      }
      case REPETITIONS:
        return `Share of the cases that reach ${label} and run it more than once.`;
      default:
        return null;
    }
  });

  /** A number's verdict, with how much larger the larger median is when it differs. */
  function numericVerdict(): string {
    const said = verdict(block, groups, duration);
    const increase = differs ? medianIncrease(block, groups) : null;
    return increase ? `${said} (${increase})` : said;
  }

  const selecting = () => (window.getSelection()?.toString() ?? "") !== "";
</script>

<Collapsible.Root
  bind:open
  bind:ref={card}
  class={cn(
    "border-border border-t",
    open && "bg-sidebar",
    isPointed(finding.place) && "shadow-[inset_0.1875rem_0_0_var(--primary)]"
  )}
>
  <div
    role="button"
    tabindex="0"
    aria-label="Show {finding.place.label} on the graph"
    class="hover:bg-muted focus-visible:ring-ring cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset"
    onclick={() => {
      if (!selecting()) point(finding.place);
    }}
    onkeydown={(event) => {
      if (event.target !== event.currentTarget) return;
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      point(finding.place);
    }}
  >
    <div
      class="grid w-full grid-cols-[0.875rem_minmax(0,1fr)_auto] items-center gap-2 py-2 pr-4 pl-6 text-left"
    >
      <Collapsible.Trigger
        class="text-muted-foreground hover:text-foreground -m-1 flex cursor-pointer p-1"
        aria-label={open ? "Hide the figures" : "Show the figures"}
        onclick={(event) => event.stopPropagation()}
        onkeydown={(event) => event.stopPropagation()}
      >
        <ChevronRight
          class={cn("size-3.5 transition-transform", open && "rotate-90")}
          aria-hidden="true"
        />
      </Collapsible.Trigger>
      <span class="flex min-w-0 flex-col gap-0.5">
        <span
          class={cn(
            "flex min-w-0 items-center gap-1.25 text-xs font-semibold",
            !differs && "text-muted-foreground"
          )}
        >
          {#if named === "attribute"}
            <span class="min-w-0 [overflow-wrap:break-word]"
              ><AttributeName name={finding.attribute} /></span
            >
            {#if finding.value !== null}
              <span class="min-w-0 font-normal [overflow-wrap:break-word]">· {finding.value}</span>
            {/if}
          {:else}
            {#if finding.place.kind === "edge"}
              <ArrowRight class="size-3 shrink-0" aria-hidden="true" />
            {:else}
              <Square class="size-2.5 shrink-0" aria-hidden="true" />
            {/if}
            <span class="min-w-0 [overflow-wrap:break-word]">{finding.place.label}</span>
            {#if finding.value !== null}
              <span class="min-w-0 font-normal [overflow-wrap:break-word]">· {finding.value}</span>
            {/if}
          {/if}
        </span>
        <span class="text-muted-foreground flex min-w-0 items-center gap-1.25 text-[0.625rem]">
          {#if higher}
            <span
              class="size-1.5 shrink-0 rounded-full"
              style="background:{colorVar(higher.color)}"
              aria-hidden="true"
            ></span>
          {/if}
          <span class="min-w-0 [overflow-wrap:break-word]"
            >{block.test && !block.test.significant
              ? `p = ${formatPValue(block.test.pValue)}`
              : (builtInVerdict(finding, groups) ??
                unanimous(block, groups) ??
                numericVerdict())}</span
          >
        </span>
      </span>
      {#if block.test}
        <EffectChip test={block.test} tooltip={false} />
      {:else}
        <span></span>
      {/if}
    </div>
    <Collapsible.Content class="flex flex-col gap-2 pr-4 pb-3.5 pl-11.5">
      {#if caption}
        <p class="text-muted-foreground text-[0.625rem]">{caption}</p>
      {/if}
      {#if hit !== null}
        <GroupShares shares={hitShares(block, hit, groups)} {groups} />
      {:else}
        <SummaryCompare
          summaries={block.summaries}
          {duration}
          load={placeOutliers(finding.place, finding.attribute)}
          title={attributeLabel(finding.attribute)}
          headline={false}
        />
      {/if}
      {#if !block.test}
        <p class="text-muted-foreground text-[0.625rem]">
          {unanimous(block, groups) ?? untestable(block, groups)}
        </p>
      {:else}
        {#if block.test.significant && effectBand(block.test.effectSize) === "negligible"}
          <p class="text-muted-foreground text-[0.625rem]">
            The test is confident this gap is real, but it is too small to act on.
          </p>
        {/if}
        <p class="text-muted-foreground font-mono text-[0.625rem] text-pretty">
          {placeTestLine(block)}
        </p>
      {/if}
    </Collapsible.Content>
  </div>
</Collapsible.Root>
