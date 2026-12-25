// No test starts a program: what tests/testenv.ts stops, and that every test which reaches the code that starts
// them runs under it.
import { ROOT, start, test } from './testenv'
import * as childProcess from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { assert } from 'orca/testing'
import { PROGRAMS } from '../frontends/orca/src/run'
import { record } from './testcommand'
import { runOrca } from '../frontends/orca/src/orca'

test('every way to start a program is refused in a test', async () => {
  const { exec, execFile, execFileSync, execSync, fork, spawn, spawnSync } = childProcess
  const ways = [
    () => exec('true'),
    () => execFile('true'),
    () => execFileSync('true'),
    () => execSync('true'),
    () => fork('true'),
    () => spawn('true'),
    () => spawnSync('true'),
    () => PROGRAMS.run('true', []),
  ]
  if (!record) for (const way of ways) assert.throws(way, /a test starts a program/)
  await assert.rejects(runOrca('/usr/bin/true', [], 1000), /a test starts a program/)
})

test('the worker starts a program with no console window', async () => {
  const { ChildProcess } = childProcess
  const { spawn } = ChildProcess.prototype as unknown as { spawn: unknown }
  let given: { file?: string; windowsHide?: boolean } = {}
  const note = (options: typeof given) => {
    given = options
    throw new Error('noted')
  }
  Object.assign(ChildProcess.prototype, { spawn: note })
  try {
    await (async () => start('a program', [], { timeout: 1 }))().catch(() => {})
  } finally {
    Object.assign(ChildProcess.prototype, { spawn })
  }
  assert.deepEqual([given.file, given.windowsHide], ['a program', true])
})

const sources = (folder: string): string[] =>
  readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.(ts|mjs)$/.test(f))
    .map((f) => join(folder, f).replaceAll('\\', '/'))
const all = [...sources('frontends'), ...sources('tests')]
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8')

test('only the modules that are there for it can start a program', () => {
  const having = all.filter((f) =>
    /^import (?!type).*['"](node:)?child_process['"]|require\(.*child_process/m.test(read(f)),
  )
  assert.deepEqual(having.sort(), [
    'frontends/orca/src/run.ts',
    'tests/guard.test.ts',
    'tests/testcommand.ts',
    'tests/testenv.ts',
  ])
})

test('a test that reaches the worker runs with the stand-ins', () => {
  /** The files a module loads, itself included. */
  function loaded(file: string, seen = new Set<string>()): Set<string> {
    if (seen.has(file)) return seen
    seen.add(file)
    for (const [, path] of read(file).matchAll(
      /^(?:import(?! type)|export)[^'"]*['"](\.[^'"]+)/gm,
    )) {
      const next = posix.join(posix.dirname(file), `${path}.ts`)
      if (existsSync(join(ROOT, next))) loaded(next, seen)
    }
    return seen
  }
  const tests = all.filter((f) => f.endsWith('.test.ts')).map((f) => [f, loaded(f)] as const)
  const reaching = tests.filter(([, files]) => files.has('frontends/orca/src/run.ts'))
  assert.ok(reaching.length > 10)
  const without = reaching.filter(([, files]) => !files.has('tests/testenv.ts'))
  assert.deepEqual(
    without.map(([file]) => file),
    [],
  )
})
