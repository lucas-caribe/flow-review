// What the tests of sending share (frontends/orca/src/tests/send.test.ts, frontends/orca/ui/tests/send.test.ts): a stored review with feedback,
// and the real worker over the stand-in Orca of tests/testorca.ts.
import { CLI, Repo, temp } from './testenv'
import { assert, mountWorker } from 'orca/testing'
import type {
  SendDocument,
  SendInput,
  SendResult,
  TargetsResult,
} from '../frontends/orca/src/protocol'
import { standInHost, standInOrca } from './testorca'
import { cli, reviewOf, show } from './testreview'
import activate from '../frontends/orca/src/worker'
import { readDocument } from '../frontends/orca/ui/session'

export const WROTE = 'writer-1'

/** A review of a changed file, written by the chat `writer-1`, with one comment and a failed test. */
export async function setup(options: { session?: boolean; noTool?: boolean } = {}) {
  const store = temp()
  process.env.FLOW_REVIEW_HOME = store
  const repo = new Repo()
  repo.write('a.py', 'alpha one\nbeta two\ngamma three\ndelta four\n').commit()
  repo.write('a.py', 'alpha one\nBETA TWO two\ngamma three\nDELTA FOUR four\n')
  if (options.session !== false) process.env.ORCA_AGENT_SESSION_ID = WROTE
  const done = cli(
    store,
    ['save', '-', '--repo', repo.dir],
    reviewOf([{ file: 'a.py', lines: [2, 2] }], { tests: [{ id: 't1', title: 'It works' }] }),
  )
  delete process.env.ORCA_AGENT_SESSION_ID
  assert.equal(done.code, 0, done.err)
  const id = /^saved review (\S+):/.exec(done.out)![1]
  const { diff } = show(store, id)
  const answer = (change: object) => {
    const ran = cli(store, ['answer', id], change)
    assert.equal(ran.code, 0, ran.err)
  }
  const comment = (name: string, rows: [number, number], text: string) =>
    answer({ do: 'comment-add', id: name, diff, file: 'a.py', rows, text })
  comment('c1', [1, 2], 'Why $(touch /tmp/x) upper case?')
  answer({ do: 'test', test: 't1', diff, result: 'fail', note: 'Nothing happened' })

  const orca = standInOrca()
  const { host, world } = standInHost(repo.dir)
  const mount = () =>
    mountWorker(
      { default: (api) => activate(api, CLI, () => (options.noTool ? null : orca.bin)) },
      { host },
    )
  let worker = await mount()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each test knows the answer it asks for
  const ask = (name: string, input: unknown): Promise<any> =>
    worker.request(name as never, input as never)
  const at = { root: repo.dir, id }
  const preview = async () =>
    (await readDocument(ask, 'review.sendPreview', at)).value as SendDocument
  return {
    store,
    repo,
    id,
    at,
    orca,
    host,
    world,
    answer,
    comment,
    ask,
    preview,
    targets: (): Promise<TargetsResult> => ask('review.targets', at),
    /** Sends what `seen` shows. */
    send: (
      seen: SendDocument,
      target: SendInput['target'],
      more: Partial<SendInput> = {},
    ): Promise<SendResult> => {
      const scope = more.scope ?? 'new'
      const { key } = seen[scope]
      return ask('review.send', { ...at, send: seen.send, scope, key, target, ...more })
    },
    sends: () => show(store, id).feedback.sends,
    reads: (send: string) => cli(store, ['feedback', id, '--send', send]).out,
    posts: (name: string) => worker.posts.filter((p) => p.event === name).map((p) => p.payload),
    emit: (payload: object) =>
      worker.emit('agent.status.changed', { receivedAt: 1, ...payload } as never),
    stop: () => worker.deactivate(),
    restart: async () => {
      await worker.deactivate()
      worker = await mount()
    },
  }
}
export const toChat = (sessionId: string) => ({ kind: 'chat', sessionId }) as const
export const NEW = { kind: 'new', agent: 'claude' } as const
