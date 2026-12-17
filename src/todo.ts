// The Duskboard block of a repo's TODO.md or PLAN.md: Duskboard writes the repo's tasks into it and reads ticks and edits back
// (electron/todo.js runs it on the user's computer). Each task's heading carries its id and the base, the task as
// Duskboard last wrote it, so a three-way merge can tell which side changed what. The base lives in the file, so every
// worktree, computer and checkout carries the one that matches its own copy.
// With its extension: Electron and mcp.js run this file in plain Node.
import { mergeChecklist, onBoard, setStatus, statuses, type Status, type Task } from './model.ts'

type Item = Task['items'][number]
// The baseline stores item text as the label hash from the heading, in file order.
type Base = { title: string; status: Status; items: Item[] }
type Section = { id: string; title: string; status?: Status; items: Item[]; extra: string[]; base: Base }
// board: the id of the board the block belongs to, once it has synced with one.
export type Block = { before: string; after: string; eol: string; preamble: string[]; tasks: Section[]; board?: string }
export type TodoEdit = { id: string; title?: string; status?: Status; items?: Item[] }

const clean = (s: string) => s.replace(/\s+/g, ' ').trim()
// FNV-1a, cut to 24 bits: the same on every computer, and plenty to tell one task's items apart.
function hash(s: string) {
  let h = 0x811c9dc5
  for (const c of clean(s)) h = Math.imul(h ^ c.codePointAt(0)!, 0x01000193)
  return (h >>> 0).toString(16).padStart(8, '0').slice(0, 6)
}

// The opening line names the block's board. Versions up to 0.2.4 take any text after "start:" as a comment and write
// their own line back, which would drop the board, so a bound block puts "v2" straight after "start". They don't
// recognise that line, and leave the file alone. A later version's marker is left alone here in the same way.
const startLine = /^[ \t]*<!-- duskboard:start(?: v2 board=([A-Za-z0-9_-]{1,64}))?(?::[^\r\n]*)? -->[ \t]*$/m
const anyStart = /^[ \t]*<!-- duskboard:start\b/gm
const endLine = /^[ \t]*<!-- duskboard:end -->[ \t]*$/m
const note = ': Duskboard keeps this part in step with the board. Tick boxes, or edit a title, status or item, and the ' +
  'board follows. Write anything else outside it. -->'
const intro = (board?: string) => '<!-- duskboard:start' + (board ? ` v2 board=${board}` : '') + note
const outro = '<!-- duskboard:end -->'
const heading = /^#{1,6}\s+(.*?)\s*<!--\s*duskboard:task\s+([a-z0-9-]+)\s+([0-9a-f]{6})\s+([0-3])((?:\s+[xo][0-9a-f]{6})*)\s*-->\s*$/
const checkbox = /^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/

// The block between the markers, or nothing when the file has none. Lines Duskboard doesn't read are kept as extra
// lines of the task above them; a heading it didn't write keeps everything under it as it is.
export function parseTodo(text: string): Block | undefined {
  const starts = text.match(anyStart)?.length ?? 0
  if (!starts) return
  // Git's two alternatives can both contain valid task headings and checkboxes.
  // A line of equals signs alone can also be a Markdown heading underline.
  if (/^(?:<{7,}|>{7,}|\|{7,})(?:[ \t]|$)/m.test(text)) {
    throw new Error('Resolve the Git conflict in the planning file before syncing.')
  }
  // Such as an older version's empty markers added beside a bound block, which that version can't see.
  if (starts > 1) throw new Error('Keep one Duskboard block in the planning file.')
  const open = startLine.exec(text)
  if (!open) return
  const rest = text.slice(open.index + open[0].length)
  const close = endLine.exec(rest)
  if (!close) return
  const block: Block = { before: text.slice(0, open.index), after: rest.slice(close.index + close[0].length),
    eol: text.includes('\r\n') ? '\r\n' : '\n', preamble: [], tasks: [], ...(open[1] && { board: open[1] }) }
  let current: Section | undefined
  let verbatim = false
  for (const line of rest.slice(0, close.index).split(/\r?\n/)) {
    if (!line.trim()) continue
    const task = line.match(heading)
    if (task) {
      const [, title, id, t, s, items] = task
      current = { id, title: clean(title), items: [], extra: [], base: { title: t, status: statuses[Number(s)],
        items: items.trim().split(/\s+/).filter(Boolean).map(i => ({ text: i.slice(1), checked: i[0] === 'x' })) } }
      block.tasks.push(current)
      verbatim = false
      continue
    }
    if (/^#{1,6}\s/.test(line)) verbatim = true
    const box = !verbatim && current && line.match(checkbox)
    const status = !verbatim && current && !current.items.length && current.status === undefined && line.match(/^Status:(.*)$/i)
    if (box) current!.items.push({ text: clean(box[2]), checked: box[1] !== ' ' })
    // A status that isn't one of the board's counts as unchanged.
    else if (status) current!.status = statuses.find(x => x.toLowerCase() === clean(status[1]).toLowerCase()) ?? current!.base.status
    else (current?.extra ?? block.preamble).push(line)
  }
  return block
}

function taskLines(t: Task, extra: string[]) {
  const base = [hash(t.title), statuses.indexOf(t.status), ...t.items.map(i => (i.checked ? 'x' : 'o') + hash(i.text))].join(' ')
  return [`## ${clean(t.title)} <!-- duskboard:task ${t.id} ${base} -->`, 'Status: ' + t.status,
    ...t.items.map(i => `- [${i.checked ? 'x' : ' '}] ${clean(i.text)}`), ...extra]
}

const changed = (f: Section) => (!!f.title && hash(f.title) !== f.base.title) || (f.status ?? f.base.status) !== f.base.status ||
  f.items.length !== f.base.items.length ||
  f.items.some((item, i) => f.base.items[i].text !== hash(item.text) || f.base.items[i].checked !== item.checked)

// One task: per field, the side that changed it since the base wins; ticks merge per item. When both changed the same
// thing, the board wins and the file's version is returned as a conflict, to note in the file.
function mergeTask(board: Task, file: Section, today: string) {
  const { base } = file
  const conflicts: string[] = []
  const fileTitle = !!file.title && hash(file.title) !== base.title
  const boardTitle = hash(board.title) !== base.title
  if (fileTitle && boardTitle && file.title !== clean(board.title)) conflicts.push(`title "${file.title}"`)
  const status = file.status ?? base.status
  if (status !== base.status && board.status !== base.status && status !== board.status) conflicts.push('status ' + status)
  const { items, conflicts: itemConflicts } = mergeChecklist(base.items, board.items, file.items, hash)
  conflicts.push(...itemConflicts)
  const title = fileTitle && !boardTitle ? file.title : board.title
  return { task: setStatus({ ...board, title, items }, status !== base.status && board.status === base.status ? status : board.status, today), conflicts }
}

// Which board may sync a block. A block from before blocks named their board goes to a board that has every task in it,
// so an empty one goes to the first board that syncs it. Any other could be another board's, and syncing it here would
// drop that board's tasks and lose unsynced ticks on them, so the person chooses.
export function blockOwner(block: Block, board: string, ids: ReadonlySet<string>): 'this' | 'other' | 'unclear' {
  if (block.board) return block.board === board ? 'this' : 'other'
  return block.tasks.every(task => ids.has(task.id)) ? 'this' : 'unclear'
}

// Gives an unclear block to a board, changing only its opening line. The next sync drops the tasks that aren't on it.
export function claimTodo(text: string, board: string) {
  const block = parseTodo(text)
  if (!block) throw new Error('The planning file has no Duskboard block.')
  if (block.board === board) return text
  if (block.board) throw new Error('The planning file already syncs with another board.')
  return text.replace(startLine, () => intro(board))
}

// A board id that fits the opening line and reads back from it.
export const validBoard = (board: unknown): board is string => typeof board === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(board)

// Merge the opted-in planning block with the repo's board tasks. board: the id written into the block's opening line;
// without one, a bound block keeps its own and an unbound one stays unbound.
export function syncTodo(text: string, tasks: Task[], today: string, board?: string) {
  const block = parseTodo(text)
  if (!block) return
  const preamble = [...block.preamble]
  const merged = new Map<string, { task: Task; extra: string[] }>()
  const edits: TodoEdit[] = []
  const conflicts: string[] = []
  for (const file of block.tasks) {
    const seen = merged.get(file.id)
    if (seen) { seen.extra.push(...file.extra); continue }
    const board = tasks.find(t => t.id === file.id)
    if (!board) {
      const gone = `"${file.title}" is no longer on the board for this repo, so this file's changes to it weren't applied`
      if (changed(file)) { conflicts.push(gone); preamble.push(`> ${today}: ${gone}.`) }
      preamble.push(...file.extra)
      continue
    }
    const { task, conflicts: lost } = mergeTask(board, file, today)
    const edit: TodoEdit = { id: task.id }
    if (task.title !== board.title) edit.title = task.title
    if (task.status !== board.status) edit.status = task.status
    if (JSON.stringify(task.items) !== JSON.stringify(board.items)) edit.items = task.items
    if (Object.keys(edit).length > 1) edits.push(edit)
    conflicts.push(...lost.map(c => `"${task.title}": ${c}`))
    merged.set(task.id, { task, extra: [...file.extra, ...lost.map(c => `> ${today}: not applied, the board changed it too: ${c}.`)] })
  }
  const shown = tasks.map(t => merged.get(t.id) ?? { task: t, extra: [] }).filter(({ task, extra }) => {
    if (onBoard(task, today)) return true
    preamble.push(...extra)
    return false
  })
  const sections = [...(preamble.length ? [preamble] : []), ...shown.map(({ task, extra }) => taskLines(task, extra))]
  const lines = [intro(board ?? block.board), ...(sections.length ? ['', sections.map(s => s.join(block.eol)).join(block.eol + block.eol), ''] : []), outro]
  return { edits, conflicts, text: block.before + lines.join(block.eol) + block.after }
}
