"""The diffs the store keeps, as `core.placing` looks in them."""

import json

from core import placing

from . import storage


class Stored(placing.Diff):
    """A diff of a review in the store. Its rows are read when they are asked for."""

    def __init__(self, review_id, diff_id, files):
        self.review_id = review_id
        self.id = diff_id
        super().__init__({f["path"]: f for f in files})
        self.read = {}

    def rows(self, path):
        if path not in self.read:
            name = self.files[path]["rows"]
            self.read[path] = self.stored(name) if name else []
        return self.read[path]

    def stored(self, name):
        text = storage.read_rows(self.review_id, self.id, name)
        if text is None:
            # An update or a refresh removed the diff meanwhile.
            raise placing.Again
        return json.loads(text)

    def unchanged(self, path):
        return None

    def whole(self):
        """The files that have rows, or are binary, each with its rows: the store is not asked again."""
        read = {path: {**f, "rows": self.rows(path)} for path, f in self.files.items()}
        return {path: f for path, f in read.items() if f["rows"] or f["binary"]}


def open_stored(review_id, diff_id):
    """The review's diff of that id, or None when it has none."""
    known = isinstance(diff_id, str) and storage.DIFF_ID.fullmatch(diff_id)
    files = storage.read_files(review_id, diff_id) if known else None
    return None if files is None else Stored(review_id, diff_id, files)


def opener(review_id):
    """What answers a diff of the review by its id, or None."""
    return lambda diff_id: open_stored(review_id, diff_id)
