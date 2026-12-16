import { dayKey, offset, type Plan, type Task } from './model'

export function samplePlan(): Plan {
  const today = dayKey()
  function task(id: string, title: string, project: string, status: Task['status'], priority: Task['priority'],
    days: number, steps: string[] = []): Task {
    const date = offset(today, days)
    return {
      id, title, project, status, priority, notes: '',
      date, dateKind: days > 2 ? 'Planned' : 'Deadline', completed: status === 'Done' ? date : '',
      items: steps.map((text, i) => ({ text, checked: i === 0 })), repos: [],
    }
  }

  return {
    user: 'Alex Morgan',
    profiles: [{ id: 'work', name: 'Work' }],
    projects: [
      { id: 'studio', name: 'Studio', color: 'purple', icon: 'layers', profile: 'work' },
      { id: 'web', name: 'Website', color: 'blue', icon: 'globe', profile: 'work' },
      { id: 'launch', name: 'Launch', color: 'orange', icon: 'rocket', profile: 'work' },
      { id: 'personal', name: 'Personal', color: 'teal', icon: 'coffee', profile: 'work' },
    ],
    tasks: [
      task('brief', 'Review design brief', 'studio', 'To do', 'High', 0),
      task('copy', 'Write launch email', 'launch', 'To do', 'Medium', 1),
      task('coffee', 'Pick up coffee beans', 'personal', 'To do', 'Low', 2),
      task('seo', 'Audit page titles', 'web', 'To do', 'Low', 4),
      task('home', 'Design homepage', 'web', 'In progress', 'Urgent', 0, ['Sketch layout', 'Choose images', 'Check mobile']),
      task('deck', 'Build pitch deck', 'studio', 'In progress', 'High', 1),
      task('photos', 'Edit trip photos', 'personal', 'In progress', 'Low', 5),
      task('approval', 'Get final approval', 'launch', 'Waiting', 'High', 1),
      task('print', 'Check print proofs', 'studio', 'Waiting', 'Medium', -1),
      task('flight', 'Book flights', 'personal', 'Done', 'Medium', 0),
      task('fix', 'Fix checkout flow', 'web', 'Done', 'Urgent', -1),
      task('invite', 'Send invitations', 'launch', 'Done', 'Low', -2),
    ],
  }
}
