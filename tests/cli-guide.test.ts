// `flow-review guide`, and `show --source`, which it sends agents to.
import { CLI, Repo, run, temp } from './testenv'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { assert, test } from 'orca/testing'
import { launcherPath, writeLauncher } from '../frontends/orca/src/launcher'
import { cli, reviewOf, save, show } from './testreview'

test('the guide names the command by the launcher, else by its own path, and holds the format', () => {
  const store = temp()
  let done = cli(store, ['guide'])
  assert.equal(done.code, 0, done.err)
  assert.ok(done.out.includes(`\`${CLI} save <file>\``))
  assert.ok(done.out.includes('"requirements"'))
  assert.ok(!/\{(cmd|format)\}/.test(done.out))
  writeLauncher(store, CLI, false)
  done = run(launcherPath(store), ['guide'], { env: { FLOW_REVIEW_HOME: '' } })
  assert.ok(done.out.includes(`\`${launcherPath(store)} save <file>\``), done.err)
})

test('the guide shortens the home folder, and quotes a path the shell would split', () => {
  const home = temp()
  const store = join(home, 'my store')
  mkdirSync(dirname(launcherPath(store)), { recursive: true })
  writeFileSync(launcherPath(store), '')
  const done = run(CLI, ['guide'], { env: { HOME: home, FLOW_REVIEW_HOME: store } })
  assert.ok(done.out.includes("`~/'my store/bin/flow-review' save <file>`"), done.err)
})

const NAMED = {
  orca: ['archive', 'changes', 'feedback', 'list', 'refresh', 'reply', 'restore', 'save', 'show'],
  html: [
    'archive',
    'changes',
    'export',
    'feedback',
    'list',
    'paste',
    'refresh',
    'reply',
    'restore',
    'save',
    'show',
  ],
}
for (const [frontend, commands] of Object.entries(NAMED))
  test(`every command and option the guide for ${frontend} names exists`, () => {
    const { out } = cli(temp(), ['guide', '--for', frontend])
    const named = [...out.matchAll(/`[^`\n]*\/flow-review ([a-z]+)([^`]*)`/g)]
    assert.deepEqual([...new Set(named.map((m) => m[1]))].sort(), commands)
    for (const [, command, rest] of named) {
      const help = cli(temp(), [command, '-h'])
      assert.equal(help.code, 0, command)
      for (const option of rest.match(/--[a-z]+/g) ?? [])
        assert.ok(help.out.includes(option), `${command} ${option}`)
    }
  })

test('the guide is for Orca unless the page is asked for, and each names its own frontend only', () => {
  const store = temp()
  const plain = cli(store, ['guide']).out
  assert.equal(plain, cli(store, ['guide', '--for', 'orca']).out)
  assert.ok(!/HTML|flow-review-state| (export|paste) </.test(plain))
  const html = cli(store, ['guide', '--for', 'html']).out
  assert.ok(!/sidebar|Orca's Flow Review/i.test(html))
  assert.ok(html.includes('flow-review-state'))
  assert.ok(!/\{[a-z]+\}/.test(html))
  assert.equal(cli(store, ['guide', '--for', 'other']).code, 2)
})

test('the guide for the page names the command by its own path, whatever launcher there is', () => {
  const store = temp()
  writeLauncher(store, CLI, false)
  const { out } = cli(store, ['guide', '--for', 'html'])
  assert.ok(out.includes(`\`${CLI} save <file>\``))
  assert.ok(!out.includes(launcherPath(store)))
})

test('show --source answers what save takes, and saving it changes nothing', () => {
  const store = temp()
  const repo = new Repo()
  repo.write('a.txt', '1\n').commit()
  repo.write('a.txt', '2\n')
  const review = reviewOf([{ file: 'a.txt', lines: [1, 1] }], {
    summary: 'One line.',
    overview: { source: 'none' },
    tests: [{ id: 't', title: 'Test', flow: 'f' }],
  })
  const id = save(store, repo.dir, review)
  const source = cli(store, ['show', id, '--source'])
  assert.equal(source.code, 0, source.err)
  const { updated: was, ...before } = show(store, id)
  save(store, repo.dir, JSON.parse(source.out), '--update', id)
  const { updated, ...after } = show(store, id)
  assert.ok(updated >= was)
  assert.deepEqual(after, before)
  assert.equal(cli(store, ['show', id, '--source', '--json']).code, 2)
})
