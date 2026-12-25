// A workspace that holds several repositories: the worker and a new review's dialog over the stand-in Orca.
import { CLI, mountWorker, Repo, temp, test, WINDOWS } from '../../../../tests/testenv'
import { join } from 'node:path'
import { assert } from 'orca/testing'
import {
  canRequest,
  countText,
  createRequester,
  requestParts,
  TYPING,
  wrongEnd,
} from '../../ui/newreview'
import { readDocument } from '../../ui/session'
import type { DraftResult, Listing, OpenFileResult, SendDocument } from '../protocol'
import { chatOf, standInHost, standInOrca } from '../../../../tests/testorca'
import { cli, reviewOf, save, show } from '../../../../tests/testreview'
import { toChat } from '../../../../tests/testsend'
import activate from '../worker'
import { COOLDOWN } from '../deliver'

COOLDOWN.ms = 0
TYPING.ms = 0

const EPIC = 'origin/epic/mapping-v2'
const small = reviewOf([{ file: 'a.py', lines: [2, 2] }])

/** Makes `dir` a repository with one commit of a.py. */
function repoAt(dir: string): Repo {
  const repo = new Repo(dir).write('a.py', 'one\ntwo\nthree\n')
  repo.commit()
  return repo
}

/** An outer repository that ignores the two it holds and links to a third one outside it, whose epic
 * branch is only on its remote. */
function workspace(store: string) {
  const outer = new Repo()
  const { dir } = outer
  outer.write('.gitignore', 'red-backend/\nred-frontend/\nredstone\n').commit()
  repoAt(join(dir, 'red-backend'))
  repoAt(join(dir, 'red-frontend'))
  const linked = repoAt(join(temp(), 'redstone')).remote(EPIC)
  linked.write('a.py', 'one\nTWO\nthree\n').commit()
  linked.write('a.py', 'one\nTWO\nTHREE\n')
  outer.link(linked.dir, 'redstone')
  process.env.FLOW_REVIEW_HOME = store
  return { dir, linked }
}

async function mount(dir: string) {
  const orca = standInOrca()
  orca.change({ chats: [chatOf('c1')] })
  const { host } = standInHost(dir)
  const worker = await mountWorker(
    { default: (api) => activate(api, CLI, () => orca.bin) },
    { host },
  )
  const ask = (name: string, input: unknown): Promise<any> =>
    worker.request(name as never, input as never)
  const list = async (root: string) =>
    (await readDocument(ask, 'review.list', { root })).value as Listing
  return { orca, worker, ask, list }
}

test('a review of a linked repository, asked for from the workspace and followed there', async () => {
  const store = temp()
  const { dir, linked } = workspace(store)
  const t = await mount(dir)

  const requester = createRequester(
    t.ask,
    () => dir,
    () => {},
  )
  await requester.open()
  requester.pick('chat:c1')
  assert.equal(requester.state!.draft!.repos.length, 4)
  assert.equal(requester.state!.repo, dir)
  await requester.repository(linked.dir)
  await requester.against('branch')
  assert.ok(requester.state!.branches!.branches.includes(EPIC))
  await requester.branch(EPIC)
  assert.equal(requester.state!.files, 1)
  assert.equal(await requester.send(), true, requester.state!.error)
  const id = requester.state!.draft!.request
  assert.equal((await t.list(dir)).requests[0].repo, 'redstone')

  // The agent works in the workspace's folder.
  const args = ['save', '-', '--repo', linked.dir, '--request', id]
  const done = cli(store, args, small, dir)
  assert.equal(done.code, 0, done.err)
  const review = /^saved review (\S+):/.exec(done.out)![1]
  assert.equal(show(store, review).root, linked.dir)

  // It is in the list of the workspace, named, and in that of its own repository, unnamed.
  const here = await t.list(dir)
  assert.deepEqual(
    here.reviews.map((r) => [r.id, r.root, r.repo]),
    [[review, linked.dir, 'redstone']],
  )
  assert.deepEqual(here.requests, [])
  const there = await t.list(linked.dir)
  assert.deepEqual(
    there.reviews.map((r) => [r.id, r.repo]),
    [[review, undefined]],
  )

  // Open a file: through the link, from the workspace.
  t.orca.clear()
  const at = { root: dir, id: review }
  const opened = (await t.ask('review.openFile', {
    ...at,
    path: 'a.py',
    line: 2,
  })) as OpenFileResult
  assert.deepEqual(opened, { opened: true })
  assert.deepEqual(t.orca.calls()[0].a.slice(0, 3), ['file', 'open', join(dir, 'redstone', 'a.py')])

  // A comment, then a send to an agent of this workspace.
  const { diff } = show(store, review)
  await t.ask('review.answer', {
    ...at,
    change: { do: 'comment-add', id: 'c1', diff, file: 'a.py', rows: [1, 2], text: 'Why?' },
  })
  const seen = (await readDocument(t.ask, 'review.sendPreview', at)).value as SendDocument
  t.orca.clear()
  await t.ask('review.send', {
    ...at,
    send: seen.send,
    scope: 'new',
    key: seen.new.key,
    target: toChat('c1'),
  })
  assert.equal(t.orca.prompts().length, 1)
  const [sent] = show(store, review).feedback.sends
  const text = cli(store, ['feedback', review, '--send', sent.id], undefined, dir).out
  // A command names a folder with forward slashes on Windows.
  const named = WINDOWS ? linked.dir.replaceAll('\\', '/') : linked.dir
  assert.ok(text.includes(`The repository of this review is ${named},`), text)
  assert.match(text, /guide --update`/)

  // The code changes: the review is told, refreshed, and a place of the earlier diff is found.
  linked.write('a.py', 'zero\none\nTWO\nTHREE\n')
  assert.deepEqual(await t.ask('review.changed', { id: review }), { changed: true })
  await t.ask('review.refresh', at)
  assert.notEqual(show(store, review).diff, diff)
  const { place } = await t.ask('review.place', { id: review, diff, file: 'a.py', rows: [1, 2] })
  assert.ok(place)
  await t.worker.deactivate()
})

/** A repository with a commit on `feature`, which is checked out, and an edit of another file. */
function ranged() {
  const store = temp()
  process.env.FLOW_REVIEW_HOME = store
  const repo = repoAt(temp()).branch('feature')
  const end = repo.write('a.py', 'one\nTWO\nthree\n').commit()
  repo.write('b.py', 'not committed\n')
  return { store, repo, end }
}

test('a review of a range of commits, whose ends are typed or picked', async () => {
  const { store, repo, end } = ranged()
  const t = await mount(repo.dir)
  const requester = createRequester(
    t.ask,
    () => repo.dir,
    () => {},
  )
  await requester.open()
  requester.pick('chat:c1')
  await requester.against('commits')
  const s = requester.state!
  const what = (state: typeof s) => requestParts(state).find((p) => p.key === 'what')!.html
  assert.match(what(s), />Review<\/label>[^]*>Against<\/label>/)
  assert.match(what({ ...s, compare: 'branch' }), />Compare the current branch with</)
  // The branch checked out against the default one, without the file that is not committed.
  assert.deepEqual([s.from, s.to, s.files], ['main', 'feature', 1])
  await requester.end('to', '')
  assert.match(countText(s), /Name the branch or commit to review/)
  assert.equal(canRequest(s), false)

  // Only the last of what was typed is counted.
  const typed = ['f', 'fea', ` ${end} `].map((name) => requester.end('to', name, true))
  assert.equal(s.files, null)
  await Promise.all(typed)
  assert.deepEqual([s.files, s.wrong], [1, ''])
  assert.equal(countText(s), `1 file changed in ${end} since it left main`)

  await requester.end('from', 'feature')
  await requester.end('to', 'main')
  assert.equal(s.files, 0)
  assert.match(countText(s), /^Nothing to review: .* since it left feature$/)
  for (const [at, name, said] of [
    ['to', 'gone', /^Review "gone": no such branch, tag or commit in /],
    ['to', '--all', /^Review "--all": .* does not start with a dash$/],
    ['from', 'HEAD', /^Against cannot be HEAD: /],
  ] as const) {
    await requester.end('from', 'main')
    await requester.end('to', 'feature')
    assert.ok(canRequest(s))
    await requester.end(at, name)
    assert.match(countText(s), said)
    assert.deepEqual([wrongEnd(s), canRequest(s), s.error], [at, false, ''])
  }

  await requester.end('from', 'main')
  await requester.end('to', 'feature')
  assert.equal(await requester.send(), true, s.error)
  const { request } = s.draft!
  const [asked] = (await t.list(repo.dir)).requests
  assert.deepEqual([asked.base, asked.head], ['main', 'feature'])
  const guide = cli(store, ['guide', '--request', request]).out
  const both = guide.split('\n').filter((l) => / (changes|save review\.json) --repo /.test(l))
  assert.equal(both.length, 2)
  assert.ok(both.every((l) => l.includes(' --base main --head feature')))

  const range = ['--base', 'main', '--head', 'feature', '--request', request]
  const id = save(store, repo.dir, small, ...range)
  assert.equal(show(store, id).headRef, 'feature')
  await t.worker.deactivate()
})

test('a range the worker is asked for with an end that is no ref is refused, and nothing is sent', async () => {
  const { repo } = ranged()
  const t = await mount(repo.dir)
  const { request } = (await t.ask('review.draft', { root: repo.dir })) as DraftResult
  const at = { root: repo.dir, repo: repo.dir, request, target: toChat('c1') }
  for (const [base, head, said] of [
    ['main', '-x', /Review "-x": /],
    ['main', '', /Review is empty/],
    ['main', 'a\nb', /Review is no name/],
    ['main', 7, /Review is empty/],
    ['HEAD', 'feature', /Against cannot be HEAD/],
    ['gone', 'feature', /Against "gone": no such/],
    ['feature', 'feature', /nothing to review/],
  ] as const)
    await assert.rejects(t.ask('review.request', { ...at, base, head }), said)
  assert.deepEqual(t.orca.prompts(), [])
  assert.deepEqual((await t.list(repo.dir)).requests, [])
  await t.worker.deactivate()
})

test('a page that names a repository or a review outside the workspace is refused', async () => {
  const store = temp()
  const { dir } = workspace(store)
  const outside = repoAt(join(temp(), 'other'))
  outside.write('a.py', 'one\nTWO\nthree\n')
  const review = save(store, outside.dir, small)
  const t = await mount(dir)
  const { request } = (await t.ask('review.draft', { root: dir })) as DraftResult
  const bad = { root: dir, repo: outside.dir, base: 'HEAD' }
  const refused = /not in this workspace now/
  await assert.rejects(t.ask('review.branches', bad), refused)
  await assert.rejects(t.ask('review.compare', bad), refused)
  await assert.rejects(t.ask('review.request', { ...bad, request, target: toChat('c1') }), refused)
  const at = { root: dir, id: review }
  const notHere = /is not of the workspace/
  await assert.rejects(t.ask('review.openFile', { ...at, path: 'a.py', line: 1 }), notHere)
  await assert.rejects(readDocument(t.ask, 'review.sendPreview', at), notHere)
  assert.deepEqual((await t.list(dir)).reviews, [])
  assert.deepEqual(t.orca.prompts(), [])

  // A repository that appears is found without a restart.
  repoAt(join(dir, 'late')).write('a.py', 'one\nTWO\nthree\n')
  save(store, join(dir, 'late'), small)
  assert.deepEqual(
    (await t.list(dir)).reviews.map((r) => r.repo),
    ['late'],
  )
  await t.worker.deactivate()
})

test('one repository: it is the only one, and rows do not name it', async () => {
  const store = temp()
  process.env.FLOW_REVIEW_HOME = store
  const dir = temp()
  const repo = repoAt(join(dir, 'solo'))
  repo.write('a.py', 'one\nTWO\nthree\n')
  save(store, repo.dir, small)
  const t = await mount(repo.dir)
  const draft = (await t.ask('review.draft', { root: repo.dir })) as DraftResult
  assert.equal(draft.repos.length, 1)
  assert.equal('repo' in (await t.list(repo.dir)).reviews[0], false)
  await t.worker.deactivate()
})
