# Time metrics match Disco and pm4py: a case spans first start to last completion, and the DFG shows every occurrence

**Status:** Accepted. Changes what the DFG's numeric figures describe from [ADR 0024](0024-the-dfg-tests-per-case.md); its tests stay per case.

Checked against Disco and pm4py on a course log with start and complete timestamps and rework loops, ProDiff disagreed on two figures.

**A case's duration ran from its first completion.** Every view measured a case as its latest completion minus its earliest completion, which drops the first activity's own duration: on that log the mean case read 1d 13h against 1d 17h. The definition was written when the app read one timestamp, where both agree, and was copied into the overview, the Statistics view, the Duration filter, its histogram, the daily case load and the `duration()` formula. A case now spans its earliest start to its latest completion, the completion standing in for an event with no start. It lives once in `time` (`case_duration_expr`, `case_bounds_exprs`, and `case_duration` for row-wise code), and every view calls it. A log with one timestamp gives the same figures as before.

**The DFG averaged each case first.** Activity Duration, Waiting Time and every numeric attribute at an activity or edge were reduced to one mean per case before their figures were drawn, so a case running Rectificar three times weighed as one. Disco and pm4py average every occurrence, and a reader checking ProDiff against either saw a different number whenever a case looped. A place now carries both: every occurrence, which its mean, median, box and outliers describe, and one mean per case, which its Mann-Whitney test compares. ADR 0024's reason for testing per case, two events of one case not being independent, is unchanged; it never required the figures to be per case.

A test's verdict and its figures can now rest on different samples. A Group whose few looping cases run long can show a higher mean without the test finding a difference, which is the honest reading: the gap comes from those cases, not from the Group.

**Event order is unchanged.** Each case's events still run by completion, then start, then the order of the file. Ordering by start first was considered; pm4py orders by its one timestamp, usually the completion, and the course log orders the same either way.
