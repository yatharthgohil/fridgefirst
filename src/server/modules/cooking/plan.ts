import { z } from "zod";
import {
  scheduledStepSchema,
  timelineSchema,
  type ScheduledStep,
  type Timeline,
} from "@/contracts/cooking";

export type PlanTask = Omit<ScheduledStep, "startSeconds">;
const taskSchema = scheduledStepSchema.omit({ startSeconds: true });
const compareIds = (a: Pick<PlanTask, "id">, b: Pick<PlanTask, "id">) =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const overlaps = (
  start: number,
  end: number,
  otherStart: number,
  otherEnd: number,
) => start < otherEnd && otherStart < end;

export function buildPlan({
  tasks,
  maxMinutes,
}: {
  tasks: readonly PlanTask[];
  maxMinutes: number;
}): Timeline {
  const pending = z
    .array(taskSchema)
    .min(1)
    .max(40)
    .parse(tasks)
    .sort(compareIds);
  z.number().int().min(1).max(180).parse(maxMinutes);
  const ids = new Set(pending.map((task) => task.id));
  if (ids.size !== pending.length)
    throw new Error("Plan task IDs must be unique.");
  for (const task of pending) {
    if (
      new Set(task.equipment).size !== task.equipment.length ||
      new Set(task.dependsOn).size !== task.dependsOn.length
    )
      throw new Error("Duplicate plan resources or dependencies.");
    if (task.dependsOn.some((id) => !ids.has(id) || id === task.id))
      throw new Error("Invalid plan dependency.");
    if (
      task.attention === "inactive" &&
      (task.equipment.length !== 1 || task.equipment[0] !== "fridge")
    )
      throw new Error("Only refrigerated waiting may be inactive.");
  }
  const steps: ScheduledStep[] = [];
  while (pending.length) {
    const ready = pending.filter((task) =>
      task.dependsOn.every((id) => steps.some((step) => step.id === id)),
    );
    if (!ready.length) throw new Error("Plan dependencies contain a cycle.");
    const candidates = ready
      .map((task) => {
        let startSeconds = Math.max(
          0,
          ...steps
            .filter((step) => task.dependsOn.includes(step.id))
            .map((step) => step.startSeconds + step.durationSeconds),
        );
        while (true) {
          const conflict = steps.find((step) => {
            const shared = task.equipment.some((resource) =>
              step.equipment.includes(resource),
            );
            const bothActive =
              task.attention === "active" && step.attention === "active";
            const buffer = task.attention !== step.attention ? 60 : 0;
            if (shared || bothActive)
              return overlaps(
                startSeconds,
                startSeconds + task.durationSeconds,
                step.startSeconds,
                step.startSeconds + step.durationSeconds,
              );
            if (buffer) {
              const activeStart =
                task.attention === "active" ? startSeconds : step.startSeconds;
              const activeEnd =
                activeStart +
                (task.attention === "active"
                  ? task.durationSeconds
                  : step.durationSeconds);
              const waitStart =
                task.attention === "inactive"
                  ? startSeconds
                  : step.startSeconds;
              const waitEnd =
                waitStart +
                (task.attention === "inactive"
                  ? task.durationSeconds
                  : step.durationSeconds);
              return (
                overlaps(activeStart, activeEnd, waitStart, waitEnd) &&
                !(
                  activeStart >= waitStart + buffer &&
                  activeEnd <= waitEnd - buffer
                )
              );
            }
            return false;
          });
          if (!conflict) break;
          const waitStart = conflict.startSeconds + 60;
          if (
            task.attention === "active" &&
            conflict.attention === "inactive" &&
            !task.equipment.some((resource) =>
              conflict.equipment.includes(resource),
            ) &&
            startSeconds < waitStart &&
            waitStart + task.durationSeconds <=
              conflict.startSeconds + conflict.durationSeconds - 60
          )
            startSeconds = waitStart;
          else startSeconds = conflict.startSeconds + conflict.durationSeconds;
        }
        return { ...task, startSeconds };
      })
      .sort((a, b) => a.startSeconds - b.startSeconds || compareIds(a, b));
    const next = candidates[0];
    if (!next) throw new Error("No schedulable task.");
    steps.push(next);
    pending.splice(
      pending.findIndex((task) => task.id === next.id),
      1,
    );
  }
  steps.sort((a, b) => a.startSeconds - b.startSeconds || compareIds(a, b));
  const totalSeconds = Math.max(
    ...steps.map((step) => step.startSeconds + step.durationSeconds),
  );
  if (totalSeconds > maxMinutes * 60)
    throw new Error("Recipe exceeds the maximum cooking time.");
  const cleanup: Timeline["cleanup"] = [];
  for (const wait of steps.filter((step) => step.attention === "inactive")) {
    let start = wait.startSeconds + 60;
    const limit = wait.startSeconds + wait.durationSeconds - 60;
    for (const active of steps.filter(
      (step) =>
        step.attention === "active" &&
        overlaps(
          step.startSeconds,
          step.startSeconds + step.durationSeconds,
          start,
          limit,
        ),
    )) {
      if (active.startSeconds - start >= 120) break;
      start = Math.max(start, active.startSeconds + active.durationSeconds);
    }
    if (start + 120 <= limit) {
      cleanup.push({
        instruction:
          "Wipe an unused part of the counter. Keep food refrigerated and leave equipment still in use alone.",
        startSeconds: start,
        durationSeconds: 120,
      });
      break;
    }
  }
  return timelineSchema.parse({ steps, cleanup, totalSeconds });
}
