import questsData from '../../../data/quests/quests.json';
import type { QuestDef, QuestProgress } from '../../core/types';

export const QUEST_CATALOG: QuestDef[] = questsData as QuestDef[];

export function createInitialQuests(): QuestProgress[] {
  return QUEST_CATALOG.map((q) => ({
    questId: q.id,
    progress: 0,
    completed: false,
    claimed: false,
  }));
}

export function recordMonsterKillForQuests(
  quests: QuestProgress[],
  monsterId: string
): { quests: QuestProgress[]; newlyCompleted: QuestDef[] } {
  const newlyCompleted: QuestDef[] = [];
  const next = quests.map((qp) => {
    if (qp.claimed || qp.completed) return qp;
    const def = QUEST_CATALOG.find((q) => q.id === qp.questId);
    if (!def || def.targetMonsterId !== monsterId) return qp;

    const progress = Math.min(def.requiredCount, qp.progress + 1);
    const completed = progress >= def.requiredCount;
    if (completed && !qp.completed) newlyCompleted.push(def);
    return { ...qp, progress, completed };
  });
  return { quests: next, newlyCompleted };
}

export function getQuestDef(questId: string): QuestDef | undefined {
  return QUEST_CATALOG.find((q) => q.id === questId);
}
