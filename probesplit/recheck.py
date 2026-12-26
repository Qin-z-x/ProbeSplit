"""Next continuity measurement with at most one bad answer in the entire session."""

from __future__ import annotations

from collections import Counter
from functools import lru_cache

EXACT_RECHECK = 7
Pair = tuple[str, str]


def advance(clean: int, spent: int, matches: int) -> tuple[int, int]:
    """A matching answer preserves the budget. A second miss removes a hypothesis."""
    return clean & matches, (spent & matches) | (clean & ~matches)


def conflict_rows(
    universe: int, equations: list[tuple[int, int]], allow_one_error: bool
) -> list[int]:
    """An inclusion-minimal inconsistent subsequence, retaining original row numbers."""
    if not allow_one_error:
        # Show a single impossible answer, or a direct two-answer contradiction,
        # before returning a larger inconsistent subset.
        for i, allowed in equations:
            if not allowed:
                return [i]
        for k, (i, a) in enumerate(equations):
            for j, b in equations[k + 1 :]:
                if not (a & b):
                    return [i, j]
    core = equations.copy()
    for current in reversed(equations):
        clean, spent = universe, 0
        for item in core:
            if item == current:
                continue
            clean, spent = advance(clean, spent, item[1])
            if not clean and not spent:
                break
        if not clean and not (allow_one_error and spent):
            core.remove(current)
    return [i for i, _ in core]


@lru_cache(maxsize=32768)
def _depth(clean: int, spent: int, masks: tuple[int, ...]) -> int:
    """Minimize worst remaining probes. At most 3**7 compact states per set of cuts."""
    alive = clean | spent
    if alive.bit_count() < 2:
        return 0
    seen = set()
    best = None
    for mask in masks:
        cut = min(alive & mask, alive & ~mask)
        if cut == 0 or cut in seen:
            continue
        seen.add(cut)
        depth = _cost(clean, spent, cut, masks)
        if best is None or depth < best:
            best = depth
    if best is None:
        raise AssertionError("Distinct reachable classes must have an informative probe")
    return best


def _cost(clean, spent, mask, masks):
    # With a non-constant cut, 2*|clean|+|spent| strictly decreases on either answer.
    return 1 + max(
        _depth(*advance(clean, spent, mask), masks), _depth(*advance(clean, spent, ~mask), masks)
    )


def choose(
    groups: list[int], clean: int, columns: dict[Pair, int], uses: Counter[Pair]
) -> tuple[Pair, int | None] | None:
    """Plan to distinguish all classes reachable with the current probe restrictions.

    If clean and spent hypotheses share a future signature, the clean one already
    allows all responses possible under the spent one. This compression is only for
    planning. The result panel keeps every surviving individual hypothesis.
    """
    size = len(groups)
    if size <= 1:
        return None
    full = (1 << size) - 1
    fresh = sum(1 << i for i, g in enumerate(groups) if g & clean)
    exact = size <= EXACT_RECHECK
    choices = {}
    for pair, col in columns.items():
        bits = sum(1 << i for i, g in enumerate(groups) if g & col)
        key = min(bits, full ^ bits)
        if key and (key not in choices or uses[pair] < uses[choices[key]]):
            choices[key] = pair
    if not choices:
        raise AssertionError("Missing probe for reachable classes")
    masks = tuple(sorted(choices)) if exact else ()

    def score(key):
        depth = _cost(fresh, full ^ fresh, key, masks) if exact else 0
        return depth, abs(size - 2 * key.bit_count()), uses[choices[key]]

    key = min(choices, key=score)
    return choices[key], score(key)[0] if exact else None
