# Changelog

## [0.1.0](https://github.com/lucas-caribe/flow-review/releases/tag/v0.1.0) (2026-12-24)

First release. Review code by the flows it changes, not file by file.

* **Flows:** an agent maps your diff to flow charts, and each step opens the code behind it. A flow also shows as a diagram of its classes and files.
* **Overview and tests:** what was built, which requirements are met, and what to try by hand.
* **Comments:** send them to an agent and read its answers under each one. Comments and marks follow the code when it changes.
* **Any change:** uncommitted work, a branch or a range of commits, in any repository of the workspace.
* **Without Orca:** the same reviews as a standalone HTML page.

### Install

In a terminal inside Orca 1.4.291 or later:

```sh
orca plugin install lucas-caribe/flow-review
```

The [README](https://github.com/lucas-caribe/flow-review#install) has what it needs, how to approve its access, and how to update and remove it.
