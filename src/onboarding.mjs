import { now, Problem } from './store.mjs';

export const onboardingId = 'onboarding';
export const onboardingSteps = ['welcome', 'library', 'assistant', 'capture', 'search', 'studio', 'finish'];
const goals = ['collect', 'research', 'assistant'];
const initialProgress = status => ({
  id: onboardingId, version: 1, revision: 0,
  status, step: 'welcome', goal: null, recent: [], completed: [],
});
export const newOnboarding = () => initialProgress('new');

export async function readOnboarding(store) {
  return await store.get('settings', onboardingId) ?? initialProgress('legacy');
}

export async function updateOnboarding(store, input) {
  const { action, step, goal, revision, tutorial } = input;
  const learning = action === 'view' || action === 'learn';
  if (learning) {
    if (typeof tutorial !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(tutorial)) {
      throw new Problem(400, '教程标识无效。');
    }
  } else if (!['start','move','pause','skip','complete'].includes(action) ||
      !Number.isSafeInteger(revision) || revision < 0 ||
      (action === 'move' && !onboardingSteps.includes(step)) ||
      (action === 'start' && goal != null && !goals.includes(goal))) {
    throw new Problem(400, '引导操作无效。');
  }

  return store.mutate(async () => {
    const progress = await readOnboarding(store);
    const next = { ...progress };
    if (learning) {
      const field = action === 'view' ? 'recent' : 'completed';
      if (progress[field][0] === tutorial) return {value:progress};
      next[field] = [tutorial, ...progress[field].filter(item => item !== tutorial)].slice(0, 40);
    } else {
      if (revision !== progress.revision) throw new Problem(409, '引导进度已在另一处更新。');
      if (action === 'start') {
        next.status = 'in_progress';
        next.step = 'welcome';
        next.goal = goal ?? null;
      } else if (action === 'skip' && ['new','in_progress','paused'].includes(progress.status)) {
        next.status = 'skipped';
      } else if (action === 'pause' && ['new','in_progress'].includes(progress.status)) {
        next.status = 'paused';
      } else if (action === 'move' && ['in_progress','paused'].includes(progress.status)) {
        next.status = 'in_progress';
        next.step = step;
      } else if (action === 'complete' && progress.status === 'in_progress' && progress.step === 'finish') {
        next.status = 'completed';
      } else {
        throw new Problem(409, '请重新打开引导后继续。');
      }
      next.revision++;
    }
    next.updatedAt = now();
    return {value: next, ops: [store.put('settings', next)]};
  });
}
