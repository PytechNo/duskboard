import type { Caption } from '@remotion/captions'

// Times are seconds on the 30 fps timeline. The same text and timecodes drive the render, SRT and recording guide.
function track(rows: [number, number, string][]): Caption[] {
  return rows.map(([start, end, text]) => ({
    startMs: Math.round(start * 1000), endMs: Math.round(end * 1000), text, timestampMs: null, confidence: null,
  }))
}

export const film = track([
  [0, 2.4, 'Your agent just finished five tasks.'],
  [2.4, 4.8, 'Which ones? You’ve got four repos.'],
  [4.8, 7.2, 'Duskboard puts them on one board.'],
  [7.2, 10.8, 'Claude Code and Codex read it over MCP.'],
  [10.8, 13.2, 'Ask your agent to fix checkout.'],
  [13.2, 16.2, 'It patches the form and marks checkout done.'],
  [16.2, 19.8, 'Your phone shows the change within a second.'],
  [19.8, 22.8, 'Drag “Write launch email” to In progress.'],
  [22.8, 25.8, 'Your TODO.md shows the new status, too.'],
  [25.8, 28.8, 'Try the reverse.\nTick “Choose images” in the file.'],
  [28.8, 31.2, 'The count jumps from one to two.'],
  [31.2, 33.6, 'See all your projects together.'],
  [33.6, 36.6, 'Switch to a list or check the calendar.'],
  [36.6, 40.8, 'Self-host for free, or choose a hosted board\nfor $6 a month.'],
  [40.8, 44.4, 'Bring your own assistant.\nDuskboard never charges for AI.'],
  [44.4, 47.4, 'Seven days free. No credit card needed.'],
])

export const tall = track([
  [0, 1.8, 'Your agent finishes a task.'],
  [1.8, 6, 'You see it on your phone.\nWithin a second.'],
  [6, 10.2, "It's in the repo's TODO.md too."],
  [10.2, 13.2, 'Every repo. Claude Code,\nCodex, any MCP client.'],
])

export const feed = track([
  [0, 2.4, 'Your agent finishes a task.'],
  [2.4, 7.2, 'You see it on your phone.\nWithin a second.'],
  [7.2, 12, "It's in the repo's TODO.md too."],
  [12, 16.2, 'Every repo. Claude Code,\nCodex, any MCP client.'],
  [16.2, 22.2, 'Tick a box in the file.\nThe board follows.'],
  [22.2, 26.1, 'Free to run yourself.\nHosted from $6 a month.'],
])
