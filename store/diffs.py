"""The diffs the store keeps, as `core.placing` looks in them."""

import os

from core import placing

from . import storage


class Stored(placing.Diff):
    """A diff of the store. Its rows are read when they are asked for."""

    def __init__(self, folder, diff_id):
        self.id = diff_id
        self.folder = storage.diff_folder(folder, diff_id)
        index = storage.read_json(os.path.join(self.folder, "index.json"))
        super().__init__({f["path"]: f for f in index["files"]})
        self.read = {}

    def rows(self, path):
        if path not in self.read:
            name = self.files[path]["rows"]
            self.read[path] = storage.read_list(os.path.join(self.folder, name)) if name else []
        return self.read[path]

    def unchanged(self, path):
        return None


def opener(folder):
    """What answers a diff of the review in `folder` by its id, or None when the store has none."""

    def open_diff(diff_id):
        known = isinstance(diff_id, str) and storage.DIFF_ID.fullmatch(diff_id)
        there = known and os.path.isdir(storage.diff_folder(folder, diff_id))
        return Stored(folder, diff_id) if there else None

    return open_diff
