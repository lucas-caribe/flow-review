"""The one error a command ends with when it refuses: its message goes to stderr, exit 1."""


class Refused(Exception):
    pass
