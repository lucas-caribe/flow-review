// Which Python runs the command on Windows (frontends/orca/src/python.ts). The lookup takes the environment
// and the files as arguments, so it is the same on every system.
import { test } from '../../../../tests/testenv'
import { assert } from 'orca/testing'
import { exeOnPath, findPython } from '../python'

const PATH = 'C:\\Store;C:\\Python;C:\\Windows'
const files =
  (...there: string[]) =>
  (p: string) =>
    there.includes(p)

test('a name stands for the first program on the PATH, never one of the current folder', () => {
  const env = { PATH, PATHEXT: '.COM;.EXE;.BAT;.CMD' }
  const both = files('C:\\Python\\python.exe', 'C:\\Windows\\python.exe')
  assert.equal(exeOnPath('python', env, both), 'C:\\Python\\python.exe')
  assert.equal(exeOnPath('python', env, files()), null)
  const script = files('C:\\Store\\python.bat', 'C:\\Python\\python.exe')
  assert.equal(exeOnPath('python', env, script), null)
  const beside = files('C:\\Python\\python.exe', 'C:\\Python\\python.bat')
  assert.equal(exeOnPath('python', env, beside), 'C:\\Python\\python.exe')
  const all = (p: string) => p.endsWith('python.exe')
  assert.equal(
    exeOnPath('python', { PATH: '.;;bin;"C:\\My Python"' }, all),
    'C:\\My Python\\python.exe',
  )
  const py = files('C:\\Windows\\py.exe')
  assert.equal(exeOnPath('py', { Path: 'C:\\Windows' }, py), 'C:\\Windows\\py.exe')
})

test('the first of python, py and python3 that runs and is 3.9 or later is taken', async () => {
  const all = (p: string) => p.startsWith('C:\\Store\\') && p.endsWith('.exe')
  let ran: string[] = []
  const find = (said: Record<string, string>) => {
    ran = []
    return findPython({ PATH }, all, async (bin) => {
      const name = bin.replace('C:\\Store\\', '').replace('.exe', '')
      ran.push(name)
      // The Store's stub fails.
      if (!(name in said)) throw new Error('stub')
      return said[name]
    })
  }
  const is = (version: [number, number], bin = 'C:\\P\\python.exe') =>
    JSON.stringify([version, bin])
  const named = (name: string) => ({ name, bin: 'C:\\P\\python.exe' })
  assert.deepEqual(await find({ python: is([3, 9]) }), named('python'))
  assert.deepEqual(ran, ['python'])
  assert.deepEqual(await find({ py: is([3, 14]) }), named('py'))
  assert.deepEqual(await find({ python: is([2, 7]), py: is([3, 14]) }), named('py'))
  const last = { python: is([3, 8]), py: 'no JSON', python3: is([3, 12], '') }
  assert.deepEqual(await find(last), { name: 'python3', bin: 'C:\\Store\\python3.exe' })
  assert.equal(await find({}), null)
  assert.deepEqual(ran, ['python', 'py', 'python3'])
})
