import { expect, test } from "vitest";
import {
  formatCompact,
  formatDuration,
  formatDurationFine,
  formatDurationParts,
  tickLabel
} from "$lib/format";

test("a compact count rounds to one decimal of its largest unit", () => {
  expect(formatCompact(999)).toBe("999");
  expect(formatCompact(10_000)).toBe("10K");
  expect(formatCompact(10_500)).toBe("10.5K");
  expect(formatCompact(10_550)).toBe("10.6K");
  expect(formatCompact(66_656)).toBe("66.7K");
  expect(formatCompact(1_250_000)).toBe("1.3M");
});

test("a duration reads as its two largest units", () => {
  expect(formatDuration(null)).toBe("—");
  expect(formatDuration(0)).toBe("0s");
  expect(formatDuration(48 * 60_000 + 48_000)).toBe("48m 48s");
  expect(formatDuration(2 * 86_400_000 + 3 * 3_600_000 + 4 * 60_000)).toBe("2d 3h");
});

test("a long duration reads in months and years", () => {
  const day = 86_400_000;
  expect(formatDuration(30 * day)).toBe("1mth 0d");
  expect(formatDuration(45 * day)).toBe("1mth 15d");
  expect(formatDuration(90 * day)).toBe("3mths 0d");
  expect(formatDuration(365 * day)).toBe("1yr 0mths");
  expect(formatDuration(364 * day)).toBe("12mths 4d");
  expect(formatDuration((2 * 365 + 60) * day)).toBe("2yrs 2mths");
  expect(formatDurationParts(400 * day + 3_600_000)).toBe("1yr 1mth 5d 1h 0m 0s");
});

test("a fine duration keeps tenths of a second under a minute", () => {
  expect(formatDurationFine(0)).toBe("0s");
  expect(formatDurationFine(340)).toBe("0.3s");
  expect(formatDurationFine(-20)).toBe("0s");
  expect(formatDurationFine(12_450)).toBe("12.5s");
  expect(formatDurationFine(65_300)).toBe("1m 5s");
});

test("a negative duration keeps its sign and its magnitude", () => {
  expect(formatDuration(-2_156_100)).toBe("-35m 56s");
  expect(formatDuration(-59_900)).toBe("-1m 0s");
  expect(formatDuration(-400)).toBe("0s");
  expect(formatDurationParts(-3_661_000)).toBe("-1h 1m 1s");
});

test("a tick label is cut to its limit and keeps a short one whole", () => {
  expect(tickLabel("Send Fine", 20)).toBe("Send Fine");
  expect(tickLabel("Insert Date Appeal to Prefecture", 20)).toBe("Insert Date Appeal…");
  expect(tickLabel("Insert Date Appeal to Prefecture", 20).length).toBeLessThanOrEqual(20);
});
