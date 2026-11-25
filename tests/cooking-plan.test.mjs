import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/register-ts-paths.mjs";
const { buildPlan } = await import("../src/server/modules/cooking/plan.ts");
const task = (
  id,
  durationSeconds,
  attention = "active",
  equipment = ["knife"],
  dependsOn = [],
) => ({
  id,
  instruction: `Perform ${id}`,
  durationSeconds,
  attention,
  equipment,
  dependsOn,
});
const overlap = (a, b) =>
  a.startSeconds < b.startSeconds + b.durationSeconds &&
  b.startSeconds < a.startSeconds + a.durationSeconds;
function verify(plan) {
  const ids = new Set(plan.steps.map((step) => step.id));
  assert.equal(ids.size, plan.steps.length);
  for (const step of plan.steps) {
    for (const id of step.dependsOn) {
      const dependency = plan.steps.find((candidate) => candidate.id === id);
      assert.ok(
        dependency.startSeconds + dependency.durationSeconds <=
          step.startSeconds,
      );
    }
    for (const other of plan.steps) {
      if (step.id === other.id || !overlap(step, other)) continue;
      assert.ok(step.attention !== "active" || other.attention !== "active");
      assert.ok(
        !step.equipment.some((resource) => other.equipment.includes(resource)),
      );
      if (step.attention === "active" && other.attention === "inactive") {
        assert.ok(step.startSeconds >= other.startSeconds + 60);
        assert.ok(
          step.startSeconds + step.durationSeconds <=
            other.startSeconds + other.durationSeconds - 60,
        );
      }
    }
  }
  for (const cleanup of plan.cleanup) {
    assert.ok(
      plan.steps.some(
        (wait) =>
          wait.attention === "inactive" &&
          cleanup.startSeconds >= wait.startSeconds + 60 &&
          cleanup.startSeconds + cleanup.durationSeconds <=
            wait.startSeconds + wait.durationSeconds - 60,
      ),
    );
    assert.ok(
      plan.steps
        .filter((step) => step.attention === "active")
        .every((step) => !overlap(step, cleanup)),
    );
  }
  assert.equal(
    plan.totalSeconds,
    Math.max(
      ...plan.steps.map((step) => step.startSeconds + step.durationSeconds),
    ),
  );
}

test("independent prep and cleanup fit inside refrigerated waiting with attention buffers", () => {
  const tasks = [
    task("01-base", 180, "active", ["bowl"]),
    task("02-chill", 600, "inactive", ["fridge"], ["01-base"]),
    task("03-prep", 240, "active", ["knife", "board"]),
    task("04-assemble", 120, "active", ["bowl"], ["02-chill", "03-prep"]),
  ];
  const plan = buildPlan({ tasks, maxMinutes: 15 });
  assert.equal(plan.totalSeconds, 900);
  assert.equal(plan.cleanup.length, 1);
  assert.ok(
    overlap(
      plan.steps.find((step) => step.id === "02-chill"),
      plan.steps.find((step) => step.id === "03-prep"),
    ),
  );
  verify(plan);
  assert.deepEqual(buildPlan({ tasks: tasks.reverse(), maxMinutes: 15 }), plan);
});

test("heat and cooking require active attention and cannot overlap other active tasks", () => {
  assert.throws(() =>
    buildPlan({
      tasks: [task("cook", 600, "inactive", ["stovetop"])],
      maxMinutes: 30,
    }),
  );
  const plan = buildPlan({
    tasks: [
      task("cook", 600, "active", ["pot", "stovetop"]),
      task("prep", 120, "active", ["knife"]),
    ],
    maxMinutes: 30,
  });
  assert.equal(plan.totalSeconds, 720);
  assert.equal(plan.cleanup.length, 0);
  verify(plan);
});

test("rejects cycles, unknown dependencies, duplicate IDs and resources, invalid durations and time limits", () => {
  for (const tasks of [
    [],
    [task("a", 60), task("a", 60)],
    [task("a", 60, "active", [], ["unknown"])],
    [task("a", 60, "active", [], ["a"])],
    [task("a", 60, "active", [], ["b"]), task("b", 60, "active", [], ["a"])],
    [task("a", 0)],
    [task("a", 60, "active", ["knife", "knife"])],
    [task("a", 60, "active", [], ["b", "b"]), task("b", 60)],
  ]) {
    assert.throws(() => buildPlan({ tasks, maxMinutes: 30 }));
  }
  assert.throws(() => buildPlan({ tasks: [task("a", 601)], maxMinutes: 10 }));
  assert.throws(() => buildPlan({ tasks: [task("a", 60)], maxMinutes: NaN }));
});

test("short waits omit unsafe prep and cleanup rather than crossing attention buffers", () => {
  const plan = buildPlan({
    tasks: [task("a", 120, "inactive", ["fridge"]), task("b", 60)],
    maxMinutes: 10,
  });
  assert.equal(plan.cleanup.length, 0);
  verify(plan);
});

test("pairwise dependency, attention, equipment, and cleanup invariants hold over varied DAGs", () => {
  for (let seed = 1; seed <= 100; seed++) {
    const tasks = Array.from({ length: 8 }, (_, n) => {
      const inactive = (seed + n) % 4 === 0;
      return task(
        `task-${n}`,
        inactive ? 300 + seed * 3 : 30 + ((seed * (n + 1)) % 240),
        inactive ? "inactive" : "active",
        inactive
          ? ["fridge"]
          : n % 2
            ? ["knife", "board"]
            : ["pan", "stovetop"],
        n > 1 && (seed + n) % 3 === 0 ? [`task-${n - 2}`] : [],
      );
    });
    const plan = buildPlan({ tasks, maxMinutes: 180 });
    verify(plan);
    assert.deepEqual(
      buildPlan({ tasks: [...tasks].reverse(), maxMinutes: 180 }),
      plan,
    );
  }
});
