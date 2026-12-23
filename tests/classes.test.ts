// The class graph of a change (core/classes.py), over a small PHP, Python and TypeScript change.
import { CLI, Repo, run } from './testenv'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'

const SCRIPT = `
import json, sys
sys.path.insert(0, ${JSON.stringify(join(CLI, '../..'))})
sys.dont_write_bytecode = True
from core import classes, gitdiff
root, base, *end = sys.argv[1:]
end = end[0] if end else None
_, head, commit = gitdiff.resolve(root, base, end)
files, _ = gitdiff.collect(root, commit, head if end else None)
graph, rows, extra = classes.build(root, files, head if end else None)
print(json.dumps([graph, sorted(extra), sorted(files)]))
`
type Node = { name: string; kind: string; change: string; ctx: boolean; members: unknown[][] }

function graph(r: Repo, ...range: string[]) {
  const done = run('python3', ['-I', '-c', SCRIPT, r.dir, ...range])
  assert.equal(done.code, 0, done.err)
  const [{ nodes, edges }, extra, files] = JSON.parse(done.out)
  const name = (i: number) => nodes[i].name
  return {
    nodes: Object.fromEntries(nodes.map((n: Node) => [n.name, n])) as Record<string, Node>,
    edges: edges.map(([a, b, kind]: [number, number, string]) => `${name(a)} ${kind} ${name(b)}`),
    extra,
    files,
  }
}

const card = (body: string) =>
  `<?php\nnamespace App\\Pay;\n\nuse App\\Base\\Gateway;\n\nclass Card extends Gateway implements Refunds\n{\n${body}}\n`
const pay = '    public function pay(): void\n    {\n        $this->go();\n    }\n'
const refund = '    private function refund(): void\n    {\n    }\n'

function php(): Repo {
  const r = new Repo()
    .write('composer.json', '{"autoload": {"psr-4": {"App\\\\": "src/"}}}')
    .write('src/Base/Gateway.php', '<?php\nnamespace App\\Base;\n\nabstract class Gateway\n{\n}\n')
    .write('src/Pay/Refunds.php', '<?php\nnamespace App\\Pay;\n\ninterface Refunds\n{\n}\n')
    .write('src/Pay/Card.php', card(pay))
  r.commit()
  return r
}

test('PHP: a changed class, its new member, and the untouched ones it extends and implements', () => {
  const got = graph(php().write('src/Pay/Card.php', card(pay + refund)), 'HEAD')
  assert.deepEqual(got.edges.sort(), ['Card ext Gateway', 'Card impl Refunds'])
  assert.deepEqual(
    ['Card', 'Gateway', 'Refunds'].map((n) => [
      got.nodes[n].kind,
      got.nodes[n].change,
      got.nodes[n].ctx,
    ]),
    [
      ['class', 'changed', false],
      ['abstract', 'same', true],
      ['interface', 'same', true],
    ],
  )
  assert.deepEqual(
    got.nodes.Card.members.map((m) => [m[0], m[2], m[5]]),
    [
      ['pay', '+', 'same'],
      ['refund', '-', 'new'],
    ],
  )
  // The files pulled in are answered beside the change, which stays as it was.
  assert.deepEqual(got.extra, ['src/Base/Gateway.php', 'src/Pay/Refunds.php'])
  assert.deepEqual(got.files, ['src/Pay/Card.php'])
})

test('a range reads the untouched classes from its end, not from the working tree', () => {
  const r = php()
  r.git('switch', '-q', '-c', 'feature')
  r.write('src/Pay/Card.php', card(pay + refund)).commit()
  r.git('switch', '-q', 'main')
  r.git('rm', '-q', '-r', 'src')
  const got = graph(r, 'main', 'feature')
  assert.deepEqual(got.edges.sort(), ['Card ext Gateway', 'Card impl Refunds'])
})

test('Python and TypeScript: classes, modules of functions, and what tests them', () => {
  const r = new Repo().write('readme.txt', 'x\n')
  r.commit()
  r.write('app/base.py', 'class Base:\n    def run(self):\n        pass\n')
    .write(
      'app/job.py',
      'from app.base import Base\n\nclass Job(Base):\n    def _go(self):\n        pass\n',
    )
    .write('tests/test_job.py', 'from app.job import Job\n\ndef test_job():\n    Job()\n')
    .write('web/view.ts', 'export class View {\n  draw() {\n  }\n}\n')
    .write('web/page.ts', 'export class Page extends View {\n  open() {\n  }\n}\n')
  const got = graph(r, 'HEAD')
  for (const edge of ['Job ext Base', 'test_job.py tests Job', 'Page ext View'])
    assert.ok(got.edges.includes(edge), `${edge} in ${got.edges.join(', ')}`)
  assert.equal(got.nodes['test_job.py'].kind, 'module')
})

test('a link that leaves the repository is not followed', () => {
  const outside = new Repo().write(
    'Gateway.php',
    '<?php\nnamespace App\\Base;\nabstract class Gateway {}\n',
  )
  const r = php()
  r.git('rm', '-q', 'src/Base/Gateway.php')
  r.commit()
  run('mkdir', ['-p', join(r.dir, 'src/Base')])
  run('ln', ['-s', join(outside.dir, 'Gateway.php'), join(r.dir, 'src/Base/Gateway.php')])
  r.git('add', '-A')
  r.commit()
  const got = graph(r.write('src/Pay/Card.php', card(pay + refund)), 'HEAD')
  assert.deepEqual(got.edges, ['Card impl Refunds'])
})
