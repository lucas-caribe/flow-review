// The file list as a tree of folders. A folder that holds nothing but one folder shares its row.
import type { FileEntry } from '../src/protocol'

export type Folder = { name: string; path: string; folders: Folder[]; files: FileEntry[] }

const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

export function treeOf(files: readonly FileEntry[]): Folder {
  type Open = { name: string; path: string; folders: Map<string, Open>; files: FileEntry[] }
  const open = (name: string, path: string): Open => ({ name, path, folders: new Map(), files: [] })
  const root = open('', '')
  for (const file of files) {
    const names = file.path.split('/')
    let at = root
    names.slice(0, -1).forEach((name, i) => {
      let next = at.folders.get(name)
      if (!next) at.folders.set(name, (next = open(name, names.slice(0, i + 1).join('/'))))
      at = next
    })
    at.files.push(file)
  }
  const close = (folder: Open): Folder => {
    const folders = [...folder.folders.values()].map((f) => {
      let one = f
      let name = f.name
      while (!one.files.length && one.folders.size === 1) {
        one = [...one.folders.values()][0]
        name += `/${one.name}`
      }
      return { ...close(one), name }
    })
    return {
      name: folder.name,
      path: folder.path,
      folders: folders.sort((a, b) => byName(a.name, b.name)),
      files: folder.files.sort((a, b) => byName(a.path, b.path)),
    }
  }
  return close(root)
}

/** One row of the drawn tree. */
export type TreeRow =
  | { kind: 'folder'; depth: number; folder: Folder; open: boolean; holds: boolean }
  | { kind: 'file'; depth: number; file: FileEntry }

/** The rows to draw, in order. `marked` holds the files of the selected flow: a folder says whether
 * it `holds` one, and with `only` the rest is left out. */
export function treeRows(
  root: Folder,
  closed: ReadonlySet<string>,
  marked: ReadonlySet<string>,
  only: boolean,
): TreeRow[] {
  const out: TreeRow[] = []
  const holds = (f: Folder): boolean =>
    f.files.some((x) => marked.has(x.path)) || f.folders.some(holds)
  const walk = (at: Folder, depth: number) => {
    for (const folder of at.folders) {
      const has = holds(folder)
      if (only && !has) continue
      const open = !closed.has(folder.path)
      out.push({ kind: 'folder', depth, folder, open, holds: has })
      if (open) walk(folder, depth + 1)
    }
    for (const file of at.files)
      if (!only || marked.has(file.path)) out.push({ kind: 'file', depth, file })
  }
  walk(root, 0)
  return out
}
