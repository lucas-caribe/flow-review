// The standalone HTML page in a test: its script runs in Node over a stand-in document, so that what the page
// works out and what it hands back can be looked at without a browser. Nothing is drawn or laid out.
import { ROOT, tick } from './testenv'
import { cli } from './testreview'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createContext, runInContext } from 'node:vm'
import { assert } from 'orca/testing'

/** An element that takes any call and holds what is set on it. As a number it is 0. */
function element(): object {
  const held: Record<string | symbol, unknown> = { innerHTML: '', textContent: '', value: '' }
  return new Proxy(() => undefined, {
    get(_, key) {
      if (key === Symbol.toPrimitive) return () => 0
      if (key === 'querySelectorAll') return () => []
      return (held[key] ??= element())
    },
    set(_, key, value) {
      held[key] = value
      return true
    },
    apply: () => element(),
  })
}

const VIEWER = join(ROOT, 'frontends', 'html', 'viewer.html')
/** The page of a review: the command's data in the page's file, as `html_of` puts it there
 * (frontends/html/page.py). */
export function exported(store: string, id: string): string {
  const done = cli(store, ['export', id])
  assert.equal(done.code, 0, done.err)
  return readFileSync(VIEWER, 'utf8').replace('/*__DATA__*/null', () => done.data!)
}

/** The page's script, as a browser would cut it out: up to the first `</script`. */
export function scriptOf(html: string): string {
  const [, script] = /<script[^>]*>([\s\S]*?)<\/script/i.exec(html)!
  return script
}

/** The data the page was written with. */
export const dataOf = (html: string) => JSON.parse(/^const D = (.*);$/m.exec(scriptOf(html))![1])

/** Opens a page. `browser` is its localStorage: pages that share one are open in one browser. */
export function open(html: string, browser = new Map<string, string>()) {
  const elements = new Map<string, object>()
  const byId = (id: string) => {
    if (!elements.has(id)) elements.set(id, element())
    return elements.get(id)
  }
  const context = createContext({
    document: { getElementById: byId, querySelector: element, addEventListener() {} },
    window: {},
    navigator: {},
    setTimeout() {},
    clearTimeout() {},
    localStorage: {
      getItem: (key: string) => browser.get(key) ?? null,
      setItem: (key: string, value: string) => void browser.set(key, String(value)),
      removeItem: (key: string) => void browser.delete(key),
    },
  })
  context.tick = tick
  runInContext('Date.now = tick', context) // a comment's id is the time, and here two take less than 1 ms
  runInContext(scriptOf(html), context)
  /** Runs code of the page and answers its result. The code finds `args` under that name: a value never
   * becomes a part of the code. */
  const run = (code: string, ...args: unknown[]) => {
    context.input = JSON.stringify(args)
    const json = runInContext(
      `JSON.stringify(((args) => { ${code} })(JSON.parse(input)) ?? null)`,
      context,
    )
    return JSON.parse(json)
  }
  // Selects the step that the first argument names.
  const step =
    'const [fl, st] = ALLSTEPS.find(([, s]) => s.key === args[0]); S.flow = fl.id; S.step = st.id;'
  return {
    run,
    /** Marks a step as reviewed, or takes the mark away. */
    mark: (key: string) => run(`${step} toggleRv(fl, st)`, key),
    /** Marks the range `n` of a step, or takes the mark away. */
    markRange: (key: string, n: number) =>
      run(`${step} toggleRange(st.ranges[args[1]].id)`, key, n),
    /** Comments on the rows of a file from the one that has `first` to the one that has `last`. */
    comment: (file: string, first: string, text: string, last = first) =>
      run(
        `const [file, first, last, text] = args;
        const rows = FILES[file].rows, at = (t) => rows.findIndex((r) => r.text?.includes(t));
        S.file = file;
        S.sel = { file, a: at(first), b: at(last) };
        $('cbox').value = text; addComment()`,
        file,
        first,
        last,
        text,
      ),
    remove: (text: string) => run("cmAction('del', CM.find((c) => c.text === args[0]).id)", text),
    test: (id: string, result: 'pass' | 'fail' | '', note = '') =>
      run(
        `const [id, s, note] = args, t = D.tests.find((x) => x.id === id);
        TS[t.id] = { s, cleared: !s, note, fp: testFp(t) }; saveTS()`,
        id,
        result,
        note,
      ),
    note: (text: string) => run('OVERALL = args[0]; saveCM()', text),
    submit: (): string => run('return buildPrompt()'),
    copyState: (): string => run('return stateBlock(false)'),
    /** Each step with ✓ when it is reviewed, else what happened to it since. */
    steps: (): Record<string, string> =>
      run(
        "return Object.fromEntries(ALLSTEPS.map(([fl, st]) => [st.key, isRv(fl, st) ? '✓' : since(st)]))",
      ),
    /** Of a step, each range with whether it is reviewed. */
    ranges: (key: string): [string, boolean][] =>
      run(`${step} return st.ranges.map((r) => [rngLabel(r), isRr(r.id)])`, key),
    /** The comments that will go with the next Submit: text, place, and whether the code is gone. */
    comments: (): [string, string, boolean][] =>
      run('return CM.map((c) => [c.text, c.file + " " + c.label, c.out])'),
    /** Last round's: number, text, whether it has a place, and the reply. */
    answered: (): [string, string, boolean, string | null][] =>
      run(
        "return OLD.map((o) => [o.n, o.text, !!o.at, o.reply && o.reply.status + ': ' + o.reply.text])",
      ),
    results: (): Record<string, string> =>
      run(
        "return Object.fromEntries(D.tests.map((t) => [t.id, TS[t.id] ? TS[t.id].s || 'was ' + (TS[t.id].was || 'none') : '']))",
      ),
    round: (): number => run('return ROUND'),
    /** What an element of the page holds. */
    html: (id: string): string => String(run('return $(args[0]).innerHTML', id)),
  }
}
