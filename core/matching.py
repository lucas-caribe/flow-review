"""Finds lines of one text in a later version of it, by the lines themselves and the ones around them.
A place is answered only when the text proves it: docs/store.md, "Finding the code again"."""

import re
from bisect import bisect_left
from collections import Counter

WORD = re.compile(r"\w+")
# Words that say nothing about which code a line is.
COMMON = frozenset(
    "and as async await begin break case catch class const continue def default defer del do done"
    " elif else elsif end endif esac except export extends false fi final finally fn for foreach"
    " from func function go goto if implements import in is let loop match new nil none not null"
    " or pass private protected public raise rescue return select self static struct super switch"
    " then this throw throws true try type undefined unless until use var void when where while"
    " with yield".split()
)
# A line that is once in each version and has this many words is known by itself.
DISTINCT = 3
# The most lines compared one by one to look for a block, before the search that is linear at worst.
SHORT_SEARCH = 200_000


def words(line):
    """The words of a line that can tell it from others."""
    return {w for w in WORD.findall(line) if w.lower() not in COMMON}


def chain(here, there, pairs, telling):
    """For each line of `here`, where the run of equal lines that leads down to it puts it in
    `there`: (place, known) lists. A run starts at a line that is once in each text (`pairs`), or at
    the start of both. `known` tells whether it holds such a line; a run that does not is weaker, and
    is left out (None) while it has met no line with a word in it."""
    places, known = [None] * len(here), [False] * len(here)
    at, sure, worded = -1, False, False
    for i, line in enumerate(here):
        pair = pairs.get(line)
        if pair is not None:
            at, sure, worded = pair, True, True
        elif at is not None and at + 1 < len(there) and there[at + 1] == line:
            at += 1
            worded = worded or line in telling
        else:
            at, sure, worded = None, False, False
        if worded:
            places[i], known[i] = at, sure
    return places, known


def runs(here, there, pairs, telling):
    """`chain` from the start down and, mirrored, from the end up."""
    down = chain(here, there, pairs, telling)
    last = len(there) - 1
    back = {line: last - at for line, at in pairs.items()}
    places, known = chain(here[::-1], there[::-1], back, telling)
    return down, ([None if p is None else last - p for p in reversed(places)], known[::-1])


def claims(run, first, last, there, total):
    """Where the lines above `first` and below `last` put `first`: [(place, known)]. `there` is the
    length of the text the places are in, `total` that of the text `first` and `last` are in."""
    (down, down_known), (up, up_known) = run
    size = last - first + 1
    out = []
    if first and down[first - 1] is not None:
        out.append((down[first - 1] + 1, down_known[first - 1]))
    if last + 1 < total and up[last + 1] is not None:
        out.append((up[last + 1] - size, up_known[last + 1]))
    return [(p, known) for p, known in out if 0 <= p <= there - size]


def agreed(found):
    """The one place the claims name, or None. Known ones outrank the others."""
    strong = {p for p, known in found if known}
    places = strong or {p for p, _ in found}
    return places.pop() if len(places) == 1 else None


class Match:
    """Two versions of a text, as lists of lines."""

    def __init__(self, before, after):
        numbers = {}
        self.before = [numbers.setdefault(line, len(numbers)) for line in before]
        self.after = [numbers.setdefault(line, len(numbers)) for line in after]
        self.same = self.before == self.after
        self.words = [words(line) for line in numbers]
        self.found = {}
        if self.same:
            return
        self.counts = Counter(self.before), Counter(self.after)
        self.at = {}, {}
        for text, at in zip((self.before, self.after), self.at):
            for i, line in enumerate(text):
                at.setdefault(line, []).append(i)
        telling = {n for n, w in enumerate(self.words) if w}
        once = [n for n in telling if self.counts[0].get(n) == 1 and self.counts[1].get(n) == 1]
        pairs = {n: self.at[1][n][0] for n in once}
        self.anchors = self.nearest(pairs)
        self.forth = runs(self.before, self.after, pairs, telling)
        back = {n: self.at[0][n][0] for n in once}
        self.back = runs(self.after, self.before, back, telling)

    def nearest(self, pairs):
        """The closest line that is once in each text above each line, and below it, as its places in
        both; past the ends of the texts when there is none."""
        above, below = [], []
        edge = -1, -1
        for i, line in enumerate(self.before):
            above.append(edge)
            if line in pairs:
                edge = i, pairs[line]
        edge = len(self.before), len(self.after)
        for i in range(len(self.before) - 1, -1, -1):
            below.append(edge)
            if self.before[i] in pairs:
                edge = i, pairs[self.before[i]]
        return above, below[::-1]

    def places(self, block, side):
        """Up to two places of `block` in the text `side` (0 before, 1 after)."""
        text, at = (self.before, self.after)[side], self.at[side]
        counts = self.counts[side]
        rare = min(range(len(block)), key=lambda i: counts.get(block[i], 0))
        starts = at.get(block[rare], [])
        if len(starts) * len(block) > SHORT_SEARCH:
            return search(block, text)
        out = []
        for i in starts:
            start = i - rare
            if start >= 0 and text[start : start + len(block)] == block:
                out.append(start)
                if len(out) == 2:
                    break
        return out

    def find(self, first, last):
        """Where the lines `first` to `last` (from 0) are in the later text: the place of the first,
        or None when they are gone or the text does not prove which ones they are."""
        if self.same:
            return first
        key = first, last
        if key not in self.found:
            self.found[key] = self.look(first, last)
        return self.found[key]

    def look(self, first, last):
        block = self.before[first : last + 1]
        now = self.places(block, 1)
        if not now:
            return None
        once = len(now) == 1 and len(self.places(block, 0)) == 1
        said = set().union(*(self.words[n] for n in block))
        if once and len(said) >= DISTINCT:
            return now[0]
        size = len(block)
        fits = [
            (p, known)
            for p, known in claims(self.forth, first, last, len(self.after), len(self.before))
            if self.after[p : p + size] == block
        ]
        if not fits:
            # Lines were changed right above and right below. The closest ones that did not change
            # still tell: with as many lines between them as before, the block is as far from both.
            (above, above_now), (below, below_now) = self.anchors[0][first], self.anchors[1][last]
            place = above_now + first - above
            anchored = above >= 0 or below < len(self.before)
            if (
                anchored
                and below_now - above_now == below - above
                and self.after[place : place + size] == block
            ):
                return place
            # Else only a line that is nowhere else, still between them, is known.
            between = above_now < now[0] and now[0] + size - 1 < below_now
            known = once and said and between and not self.replaced(first, last, now[0])
            return now[0] if known else None
        place = agreed(fits)
        if place is None:
            return None
        # The same lines can be the ones of another place of the earlier text.
        rivals = [
            (p, known)
            for p, known in claims(
                self.back, place, place + size - 1, len(self.before), len(self.after)
            )
            if self.before[p : p + size] == block
        ]
        if agreed(rivals) != first and not self.outranked(fits, rivals, first):
            return None
        if len(fits) == 1 and self.replaced(first, last, place):
            return None
        return place

    def outranked(self, fits, rivals, first):
        """Whether only weaker claims put another block at this place."""
        others = [known for p, known in rivals if p != first]
        return any(known for _, known in fits) and not any(others)

    def replaced(self, first, last, place):
        """Whether the block looks taken out and `place` looks like other code with the same text: the
        line that came right after the block is now further up, with other lines between, or the one
        right before it is further down."""
        size = last - first + 1
        (above, above_now), (below, below_now) = (a[i] for a, i in zip(self.anchors, (first, last)))
        if last + 1 < len(self.before) and above_now < place:
            line = self.before[last + 1]
            # A line put right above the block says nothing.
            if self.held(1, line, above_now + 1, place - 1) > self.held(0, line, above + 1, first):
                return True
        if first and below_now >= place + size:
            line = self.before[first - 1]
            now = self.held(1, line, place + size + 1, below_now)
            return now > self.held(0, line, last + 1, below)
        return False

    def held(self, side, line, start, end):
        """How often `line` is among the lines `start` to `end` (not included) of a text."""
        at = self.at[side].get(line, ())
        return max(0, bisect_left(at, end) - bisect_left(at, start))


def search(block, text):
    """Up to two places of `block` in `text`, by Knuth, Morris and Pratt: linear in both."""
    back, k = [0] * len(block), 0
    for i in range(1, len(block)):
        while k and block[i] != block[k]:
            k = back[k - 1]
        k += block[i] == block[k]
        back[i] = k
    out, k = [], 0
    for i, line in enumerate(text):
        while k and (k == len(block) or line != block[k]):
            k = back[k - 1]
        k += line == block[k]
        if k == len(block):
            out.append(i - k + 1)
            if len(out) == 2:
                break
    return out


def likeness(before, after):
    """How much of two texts is the same, 0 to 1: the lines with text they share, over those of the
    longer one. `before` and `after` are what `tally` answers."""
    longer = max(sum(before.values()), sum(after.values()))
    return sum((before & after).values()) / longer if longer else 0.0


def tally(lines):
    return Counter(line for line in lines if line.strip())
