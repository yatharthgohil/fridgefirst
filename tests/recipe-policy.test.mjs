import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/register-ts-paths.mjs";
const { buildRecipe, projectRecipe, buildDeductionReview } =
  await import("../src/server/modules/recipes/policy.ts");
const id = "11111111-1111-4111-8111-111111111111";
const createdAt = "2026-11-25T12:00:00Z";
const asOfDate = "2026-11-25";
const constraints = {
  servings: 2,
  maxMinutes: 40,
  diets: [],
  allergies: [],
  excludedFoods: [],
  equipment: [
    "knife",
    "board",
    "bowl",
    "pot",
    "stovetop",
    "pan",
    "fridge",
    "microwave",
  ],
};
const draft = {
  template: "chickpea_salad",
  servings: 2,
  ingredients: [
    { foodId: "cooked_chickpeas", amount: 1, unit: "cup" },
    { foodId: "tomato", amount: 2, unit: "item" },
  ],
};
const build = (changes = {}) =>
  buildRecipe({ id, createdAt, constraints, draft, ...changes });
function stock(n, name, quantity, unit, date = null, overrides = {}) {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    name,
    quantity,
    unit,
    status: "active",
    version: 3,
    storageLocation: "Fridge",
    addedOn: asOfDate,
    createdAt,
    updatedAt: createdAt,
    notes: null,
    expiration: date
      ? { kind: "override", date }
      : { kind: "unknown", date: null, reason: "no_match" },
    urgency: { kind: "unknown", daysRemaining: null, label: "Unknown" },
    ...overrides,
  };
}

test("reviewed repertoire preserves every explicit ingredient and quantity", () => {
  for (const [template, foodId, unit] of [
    ["chickpea_salad", "cooked_chickpeas", "cup"],
    ["rice_bowl", "cooked_rice", "cup"],
    ["pasta_vegetables", "dry_pasta", "g"],
  ]) {
    const input = {
      ...draft,
      template,
      ingredients: [{ foodId, amount: 1.125, unit }, draft.ingredients[1]],
    };
    const recipe = build({ draft: input });
    assert.deepEqual(
      recipe.ingredients.map(({ foodId, amount, unit }) => ({
        foodId,
        amount,
        unit,
      })),
      input.ingredients,
    );
    assert.ok(
      recipe.timeline.steps.every((step) => step.instruction.length > 0),
    );
    assert.ok(recipe.timeline.totalSeconds <= 2400);
  }
});

test("rejects mismatched servings, absent base or vegetable, and inappropriate groups", () => {
  for (const invalid of [
    { ...draft, servings: 3 },
    {
      ...draft,
      ingredients: [
        { foodId: "cooked_rice", amount: 1, unit: "cup" },
        draft.ingredients[1],
      ],
    },
    {
      ...draft,
      ingredients: [
        draft.ingredients[0],
        { foodId: "salt", amount: 1, unit: "tsp" },
      ],
    },
    ...["egg", "peanut", "sesame", "tofu", "broccoli", "plain_yogurt"].map(
      (foodId) => ({
        ...draft,
        ingredients: [...draft.ingredients, { foodId, amount: 1, unit: "g" }],
      }),
    ),
    { ...draft, ingredients: [draft.ingredients[0], draft.ingredients[0]] },
    {
      ...draft,
      ingredients: [
        draft.ingredients[0],
        { ...draft.ingredients[1], amount: 0 },
      ],
    },
    {
      ...draft,
      ingredients: [
        draft.ingredients[0],
        { ...draft.ingredients[1], unit: "tub" },
      ],
    },
  ])
    assert.throws(() => build({ draft: invalid }));
});

test("hard filters apply to all ingredients even with an empty pantry", () => {
  const dairy = {
    ...draft,
    ingredients: [
      ...draft.ingredients,
      { foodId: "feta", amount: 30, unit: "g" },
    ],
  };
  for (const changes of [
    { allergies: ["milk"] },
    { diets: ["vegan"] },
    { diets: ["dairy_free"] },
    { excludedFoods: ["feta cheese"] },
  ]) {
    assert.throws(() =>
      build({ draft: dairy, constraints: { ...constraints, ...changes } }),
    );
  }
  for (const changes of [
    { allergies: ["wheat"] },
    { diets: ["gluten_free"] },
  ]) {
    assert.throws(() =>
      build({
        draft: {
          ...draft,
          template: "pasta_vegetables",
          ingredients: [
            { foodId: "dry_pasta", amount: 100, unit: "g" },
            draft.ingredients[1],
          ],
        },
        constraints: { ...constraints, ...changes },
      }),
    );
  }
  assert.doesNotThrow(() =>
    build({
      constraints: {
        ...constraints,
        diets: ["vegan", "gluten_free", "dairy_free"],
        allergies: ["egg", "peanut", "soy", "sesame"],
      },
    }),
  );
});

test("unsupported exclusions fail explicitly and known exact aliases exclude canonical foods", () => {
  for (const name of [
    "nuts",
    "dairy",
    "spicy food",
    "tomato sauce",
    "cooked_chickpeas",
    " TOMATOES ",
  ]) {
    assert.throws(() =>
      build({ constraints: { ...constraints, excludedFoods: [name] } }),
    );
  }
  assert.doesNotThrow(() =>
    build({ constraints: { ...constraints, excludedFoods: ["egg"] } }),
  );
});

test("equipment and total wall time are hard constraints", () => {
  assert.throws(() =>
    build({
      constraints: { ...constraints, equipment: ["knife", "board", "bowl"] },
    }),
  );
  assert.throws(() =>
    build({ constraints: { ...constraints, maxMinutes: 5 } }),
  );
  assert.equal(build().timeline.totalSeconds, 900);
});

test("stored display fields and instructions are reconstructed from draft and constraints", () => {
  const recipe = build();
  const forged = structuredClone(recipe);
  forged.title = "Forged";
  forged.ingredients[0].name = "Peanut";
  forged.ingredients[0].amount = 999;
  forged.timeline.steps[0].instruction = "Eat raw chicken";
  forged.timeline.steps[0].attention = "inactive";
  forged.timeline.totalSeconds = 1;
  const projected = projectRecipe({ document: forged, pantry: [], asOfDate });
  assert.equal(projected.title, recipe.title);
  assert.deepEqual(projected.ingredients, recipe.ingredients);
  assert.deepEqual(projected.timeline, recipe.timeline);
  forged.draft.ingredients.push({ foodId: "feta", amount: 10, unit: "g" });
  forged.constraints.allergies = ["milk"];
  assert.throws(() =>
    projectRecipe({ document: forged, pantry: [], asOfDate }),
  );
});

test("matching is exact alias and unit only, excludes expired and inactive stock", () => {
  const pantry = [
    stock(1, "cooked chickpeas", 1, "cup"),
    stock(2, "Tomato sauce", 10, "item"),
    stock(3, "Brand tomatoes", 10, "item"),
    stock(4, "tomato", 10, "g"),
    stock(5, "tomatoes", 10, "item", "2026-11-24"),
    stock(6, "tomato", 10, "item", null, { status: "consumed" }),
  ];
  const result = projectRecipe({ document: build(), pantry, asOfDate });
  assert.equal(result.matches[0].missingAmount, 0);
  assert.equal(result.matches[1].missingAmount, 2);
  assert.equal(result.rank.coverage, 0.5);
  assert.equal(result.rank.urgency, 0);
  assert.equal(result.rank.timeFit, 0.625);
  assert.equal(result.rank.score, 0.275);
});

test("allocation uses earliest expiration then ID and freezes current row snapshots", () => {
  const pantry = [
    stock(4, "cooked chickpeas", 0.5, "cup", "2026-11-28"),
    stock(3, "cooked chickpeas", 0.7, "cup", "2026-11-25"),
    stock(2, "tomatoes", 1, "item", "2026-11-26"),
    stock(1, "tomato", 0.5, "item", "2026-11-25"),
  ];
  const document = build();
  const before = structuredClone(pantry);
  const result = projectRecipe({ document, pantry, asOfDate });
  assert.deepEqual(
    result.matches[0].allocations.map((row) => [row.itemId, row.amount]),
    [
      [pantry[1].id, 0.7],
      [pantry[0].id, 0.3],
    ],
  );
  assert.equal(result.matches[1].missingAmount, 0.5);
  assert.equal(result.rank.coverage, 0.875);
  assert.equal(result.rank.urgency, 0.8);
  assert.equal(result.rank.score, 0.5 * 0.8 + 0.3 * 0.875 + 0.2 * 0.625);
  const review = buildDeductionReview({
    sessionId: id,
    reviewId: id,
    recipe: document,
    pantry,
    asOfDate,
  });
  assert.equal(review.missing.length, 1);
  assert.equal(review.missing[0].foodId, "tomato");
  assert.equal(
    new Set(review.lines.map((line) => line.item.id)).size,
    review.lines.length,
  );
  for (const line of review.lines) {
    const original = pantry.find((row) => row.id === line.item.id);
    assert.deepEqual(line.item, {
      id: original.id,
      name: original.name,
      quantity: original.quantity,
      unit: original.unit,
      version: original.version,
    });
    assert.ok(line.suggestedAmount <= original.quantity);
  }
  pantry[0].quantity = 99;
  assert.equal(
    review.lines.find((line) => line.item.id === pantry[0].id).item.quantity,
    0.5,
  );
  pantry[0].quantity = before[0].quantity;
  assert.deepEqual(pantry, before);
});

test("integer thousandths never over-allocate fractional stock", () => {
  const document = build({
    draft: {
      ...draft,
      ingredients: [
        { ...draft.ingredients[0], amount: 0.3 },
        draft.ingredients[1],
      ],
    },
  });
  const pantry = [
    stock(1, "cooked chickpeas", 0.1, "cup"),
    stock(2, "canned chickpeas", 0.2, "cup"),
    stock(3, "tomato", 2, "item"),
  ];
  const result = projectRecipe({ document, pantry, asOfDate });
  assert.equal(result.matches[0].missingAmount, 0);
  assert.equal(result.rank.coverage, 1);
  assert.equal(
    buildDeductionReview({
      sessionId: id,
      reviewId: id,
      recipe: document,
      pantry,
      asOfDate,
    }).missing.length,
    0,
  );
  assert.throws(() =>
    projectRecipe({ document, pantry: [...pantry, pantry[0]], asOfDate }),
  );
});

test("allocation conservation holds across fractional pantry batches", () => {
  for (let seed = 1; seed <= 60; seed++) {
    const required = (((seed * 17) % 1000) + 1) / 1000;
    const document = build({
      draft: {
        ...draft,
        ingredients: [
          { ...draft.ingredients[0], amount: required },
          draft.ingredients[1],
        ],
      },
    });
    const pantry = Array.from({ length: 5 }, (_, n) =>
      stock(
        n + 1,
        "cooked chickpeas",
        (((seed * (n + 3) * 13) % 300) + 1) / 1000,
        "cup",
        n % 2 ? "2026-11-25" : null,
      ),
    );
    const result = projectRecipe({ document, pantry, asOfDate });
    const match = result.matches[0];
    const used = match.allocations.reduce(
      (sum, row) => sum + Math.round(row.amount * 1000),
      0,
    );
    assert.equal(
      used + Math.round(match.missingAmount * 1000),
      Math.round(required * 1000),
    );
    assert.ok(
      match.allocations.every(
        (allocation) =>
          allocation.amount <=
          pantry.find((row) => row.id === allocation.itemId).quantity,
      ),
    );
    assert.deepEqual(
      projectRecipe({ document, pantry: [...pantry].reverse(), asOfDate }),
      result,
    );
  }
});

test("urgency is recomputed from dates rather than trusting cached pantry labels", () => {
  const staleUrgency = {
    kind: "critical",
    daysRemaining: 0,
    label: "Use today",
  };
  const result = projectRecipe({
    document: build(),
    pantry: [
      stock(1, "cooked chickpeas", 1, "cup", null, { urgency: staleUrgency }),
      stock(2, "tomato", 2, "item", "2026-12-20", { urgency: staleUrgency }),
    ],
    asOfDate,
  });
  assert.equal(result.rank.coverage, 1);
  assert.equal(result.rank.urgency, 0);
});
