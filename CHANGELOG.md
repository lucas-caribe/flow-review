# Changelog

## [0.2.2](https://github.com/lucas-caribe/flow-review/compare/v0.2.1...v0.2.2) (2026-12-25)


### Bug Fixes

* Show the plugin's icon on its page in Orca ([#36](https://github.com/lucas-caribe/flow-review/issues/36)) ([5f9e9b7](https://github.com/lucas-caribe/flow-review/commit/5f9e9b74b60dc24a01748fabbcb6c5733e882452))

## [0.2.1](https://github.com/lucas-caribe/flow-review/compare/v0.2.0...v0.2.1) (2026-12-25)


### Bug Fixes

* Make the plugin smaller to download ([#34](https://github.com/lucas-caribe/flow-review/issues/34)) ([edb72d5](https://github.com/lucas-caribe/flow-review/commit/edb72d5f6c3862d0c7a27488de9f54b707086049))

## [0.2.0](https://github.com/lucas-caribe/flow-review/compare/v0.1.0...v0.2.0) (2026-12-25)


### Features

* Finish a review, so it stops following the code ([#19](https://github.com/lucas-caribe/flow-review/issues/19)) ([a091fdd](https://github.com/lucas-caribe/flow-review/commit/a091fddcc59624a3cd745744ea058f9b41e7e89c))
* Name what is reviewed first in the New review dialog ([#21](https://github.com/lucas-caribe/flow-review/issues/21)) ([625c5d6](https://github.com/lucas-caribe/flow-review/commit/625c5d690351443a6a2ee46876e0f3eb7c8516de))
* Tell the parts of the pages apart, with colored tags ([#22](https://github.com/lucas-caribe/flow-review/issues/22)) ([0586bb7](https://github.com/lucas-caribe/flow-review/commit/0586bb7e344ee95922dc4cc93d1364ba1d903dd1))


### Bug Fixes

* Line up icons and the text beside them ([#23](https://github.com/lucas-caribe/flow-review/issues/23)) ([d7dc86c](https://github.com/lucas-caribe/flow-review/commit/d7dc86c7ec10e4c1f33d31b57d8cd42761bc2da2))
* Raise the contrast of the Send to box on hover ([#32](https://github.com/lucas-caribe/flow-review/issues/32)) ([739d327](https://github.com/lucas-caribe/flow-review/commit/739d327653e92757c3adf50f8a0b1fdfba1433b6))
* Run the flow-review command on Windows ([#31](https://github.com/lucas-caribe/flow-review/issues/31)) ([51127ac](https://github.com/lucas-caribe/flow-review/commit/51127ac1e21def96bf89d3257608204dc89265f3))
* Start no file monitor or hook of a repository when reading its changes ([#24](https://github.com/lucas-caribe/flow-review/issues/24)) ([d448e0c](https://github.com/lucas-caribe/flow-review/commit/d448e0ccdb0c7438f460326c055119a6ec2c5a5a))
* Start on Windows and give agents a command that runs there ([#33](https://github.com/lucas-caribe/flow-review/issues/33)) ([fe880cf](https://github.com/lucas-caribe/flow-review/commit/fe880cf2cc3e9bc056595e36d8d3787c3649664b))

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
