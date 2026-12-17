import { samplePlan } from '../src/sample'
import { setStatus } from '../src/model'

export const today = '2026-06-10'
export type Step = 'open' | 'patched' | 'done' | 'images' | 'email' | 'tour'

export function storyPlan(step: Step = 'open') {
  const plan = samplePlan(today)
  const find = (id: string) => plan.tasks.find(t => t.id === id)!
  const fix = find('fix')
  const home = find('home')
  const email = find('copy')
  const done = step !== 'open' && step !== 'patched'
  fix.items = [
    { text: 'Reproduce on Safari', checked: true },
    { text: 'Patch the payment form', checked: step !== 'open' },
  ]
  fix.completed = ''
  Object.assign(fix, setStatus(fix, done ? 'Done' : 'In progress', today), { date: today })
  home.items[1].checked = step === 'images' || step === 'tour'
  if (step === 'email' || step === 'tour') Object.assign(email, setStatus(email, 'In progress', today))
  for (const task of [fix, home, email]) task.repos = ['acme/shop']
  const first = [fix, email, home]
  plan.tasks = [...first, ...plan.tasks.filter(task => !first.includes(task))]
  return plan
}
