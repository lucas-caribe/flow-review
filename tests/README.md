# The tests

`npm run test` runs both suites, Python (`test:command`) and TypeScript (`test:plugin`), and starts no program. `npm run test:git` runs the tests over git itself.

| Path | Holds |
|---|---|
| `tests/command/` | The tests of the command and the store, in Python (`unittest`). They call `cli.main.main` in their own process, on a temporary store, over a stand-in for git. |
| `tests/git/` | What depends on git itself: the changes git tells in odd ways, some tests of `tests/command/` run again over git, the stand-in compared with git on repositories made by chance, and the command run as a process of its own (`test_entry.py`) |
| `tests/support/` | What those two share: `case.py` runs the command and looks into a store, `reviewed.py` has a review and what is asked of it, `standin.py` the stand-in for git, at `run_git` of `core/gitdiff.py`, `realgit.py` the same `Repo` over git, `oddcases.py` the odd changes, `player.py` the saved steps of the TypeScript tests |
| `tests/fixtures/` | Written by `npm run fixtures`, never by hand: `git/` has what git answers in the odd changes, `command/` what the command answers in the TypeScript tests |
| `frontends/orca/**/tests/*.test.ts` | The plugin's tests, in a `tests/` folder inside the folder of the code they test: the worker and the pages, over the command's saved answers and a stand-in for Orca |
| `tests/page-*.test.ts` | The HTML page: its script, run in Node (`tests/testpage.ts`) on the data the command writes. What the page hands back goes to the command as a part of the saved steps. |
| `tests/layers.test.ts`, `tests/guard.test.ts` | Who imports whom, and that no test starts a program |

The helpers of the TypeScript tests:

| File in `tests/` | Holds |
|---|---|
| `testenv.ts` | Temporary folders, fixed times and ids, the stand-in for programs, `test` and `Repo` |
| `testcommand.ts` | The saved answers |
| `testreview.ts` | The command and a small review |
| `testorca.ts` | Orca's tool and host |
| `testsend.ts` | A review with feedback, and the worker over that Orca |

## Temporary files

The Python tests make their files in one folder, `flow-review-tests-*` in the system's temporary folder, and remove it when they end. `KEEP_TEST_TMP=1 npm run test:command` keeps the folder and prints where it is. Orca does the same for the TypeScript tests, in a folder of its own that it removes after the run.

## Writing a test

- No test of `npm run test` starts a program: `tests/command/__init__.py` and `tests/testenv.ts` make that an error. The worker starts programs through `PROGRAMS` in `frontends/orca/src/run.ts` only, and the command starts git through `run_git` in `core/gitdiff.py` only, where the tests put their stand-ins.
- What the stand-in for git does not know fails the test. A test that needs git itself goes in `tests/git/`.
- A test that looks into the database, or breaks it, does so through `contents`, `rewrite` and `inside` in `tests/support/case.py`, or `contents`, `rewrite` and `inStore` in `tests/testreview.ts`.
- A TypeScript test that reaches the worker imports `test`, and what else it needs, from `tests/testenv.ts` before anything else.

## On Windows

The Python tests run on Windows too, with `python -m unittest discover -s tests/command -t .` and the same for `tests/git`. A test is skipped there only when Windows cannot do what it looks at, and its reason says what that is: `no_modes` in `tests/support/case.py`, and `NOT_ON_WINDOWS` in `tests/git/test_diff.py`. A path in what the command prints has `\` there, so a test escapes it in a pattern (`re.escape`). A path in a command an agent types has `/`: `typed` in `tests/support/case.py` writes such a command.

`tests/git/test_shells.py` runs only there. It types the commands the guide prints into Windows PowerShell, PowerShell 7, CMD and Git Bash, with a repository in a folder with spaces, and checks the exit codes and the words that arrive.

`orca plugin test .` runs the TypeScript tests on Windows, over the same saved answers: `testenv.ts` puts a stand-in for Python on the PATH. A test that mounts the worker takes `mountWorker` from there, which waits until the worker has found it. `NO_MODES` is the reason of a test that looks at POSIX modes.

`tests/windows/` holds what is the same in both languages, and is tested on every system: `words.json`, each value as a word of a command or the refusal, and `launcher.txt`, the launcher as the plugin writes it.

## Saved answers

The repositories of a TypeScript test and its runs of the command are steps, saved in `tests/fixtures/command/` with the command's answers. `tests/command/test_recorded.py` takes the same steps with the command itself and compares the answers.

A file has a line for each text, step and answer. A text that is JSON is kept as its value, and a step holds only the answers that differ from the step before, so a change shows as the few lines it touches. `tests/testcommand.ts` writes the files, and `test_recorded.py` reads them too: a change of their format goes in both.

A change of such a test, or of what the command answers, needs `npm run fixtures`, which runs git and the command. Read the diff of the fixtures as a part of the change.

## Some of the tests alone

```sh
python3 -m unittest tests.command.test_save   # one file of the command's
python3 -m unittest tests.git.test_diff       # one over git
```
