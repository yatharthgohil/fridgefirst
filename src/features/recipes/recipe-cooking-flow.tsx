"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/Button";
import { Icon } from "@/components/Icon";
import {
  allergenSchema,
  dietSchema,
  equipmentSchema,
  cookingConstraintsSchema,
  type CookingConstraints,
  type RankedRecipe,
  type CookingSession,
  type RecipeDocument,
  type DeductionReview,
  type ConfirmCookingRequest,
} from "@/contracts/cooking";
import {
  createHttpCookingApi,
  CookingApiError,
  type CookingApi,
} from "./cooking-api";
import { buildCookingConfirmation, reviewAmounts } from "./cooking-review";
import "./recipe-cooking-flow.css";

type Flow =
  | { kind: "browse" }
  | { kind: "detail"; recipe: RankedRecipe }
  | { kind: "cooking"; session: CookingSession }
  | { kind: "review"; session: CookingSession; review: DeductionReview }
  | { kind: "complete"; session: CookingSession };
const initialConstraints: CookingConstraints = {
  servings: 2,
  maxMinutes: 30,
  diets: [],
  allergies: [],
  excludedFoods: [],
  equipment: ["knife", "board", "bowl", "fridge", "pot", "stovetop", "pan"],
};
const templateImages = {
  generated: "https://images.unsplash.com/photo-1498837167922-ddd27525d352?auto=format&fit=crop&w=1000&q=85",
  chickpea_salad:
    "https://images.unsplash.com/photo-1623428188474-b1d532c5e560?auto=format&fit=crop&w=1000&q=85",
  rice_bowl:
    "https://images.unsplash.com/photo-1547928578-bca3e9c5a0ab?auto=format&fit=crop&w=900&q=85",
  pasta_vegetables:
    "https://images.unsplash.com/photo-1649334021195-fbe5f2b3111e?auto=format&fit=crop&w=900&q=85",
};
const label = (value: string) => value.replaceAll("_", " ");
const minutes = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

export function RecipeCookingFlow({
  onInventoryChanged,
  onRecipeCountChange,
  api: injectedApi,
}: {
  onInventoryChanged: () => void;
  onRecipeCountChange?: (count: number) => void;
  api?: CookingApi;
}) {
  const [api] = useState(() => injectedApi ?? createHttpCookingApi());
  const [constraints, setConstraints] = useState(initialConstraints);
  const [excluded, setExcluded] = useState("");
  const [recipes, setRecipes] = useState<RankedRecipe[]>([]);
  const [sessions, setSessions] = useState<CookingSession[]>([]);
  const [flow, setFlow] = useState<Flow>({ kind: "browse" });
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [confirmNoStock, setConfirmNoStock] = useState(false);
  const [submitted, setSubmitted] = useState<ConfirmCookingRequest | null>(
    null,
  );
  const generation = useRef<{
    requestId: string;
    constraints: CookingConstraints;
  } | null>(null);
  const starting = useRef<{ requestId: string; recipeId: string } | null>(null);
  const lock = useRef(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.list(), api.sessions()])
      .then(([saved, cooking]) => {
        if (!cancelled) {
          setRecipes(saved.recipes);
          setSessions(cooking.sessions);
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled)
          setError(
            cause instanceof Error
              ? cause.message
              : "Your recipes could not be loaded.",
          );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  useEffect(() => {
    if (!loading && !error) onRecipeCountChange?.(recipes.length);
  }, [loading, error, recipes.length, onRecipeCountChange]);

  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "This action could not be completed. Please retry.",
      );
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  function generate(event: FormEvent) {
    event.preventDefault();
    const parsed = cookingConstraintsSchema.safeParse({
      ...constraints,
      excludedFoods: excluded
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean),
    });
    if (!parsed.success) {
      setError("Check your servings, time, and available equipment.");
      return;
    }
    void run(async () => {
      if (
        !generation.current ||
        JSON.stringify(generation.current.constraints) !==
          JSON.stringify(parsed.data)
      )
        generation.current = {
          requestId: crypto.randomUUID(),
          constraints: parsed.data,
        };
      const result = await api.generate(
        generation.current.requestId,
        generation.current.constraints,
      );
      setRecipes(result.recipes);
      setFlow({ kind: "browse" });
      generation.current = null;
      setNotice(
        result.recipes.length
          ? "Recipes made entirely from your available pantry, ranked for what to use first."
          : "No complete meals fit your current pantry quantities and preferences. Try fewer servings, more cooking time, or add ingredients for a fuller meal.",
      );
    });
  }

  function start(recipe: RankedRecipe) {
    void run(async () => {
      if (!starting.current || starting.current.recipeId !== recipe.id)
        starting.current = {
          requestId: crypto.randomUUID(),
          recipeId: recipe.id,
        };
      const { session } = await api.start(
        starting.current.requestId,
        recipe.id,
      );
      setSessions((current) => [
        session,
        ...current.filter((entry) => entry.id !== session.id),
      ]);
      setFlow({ kind: "cooking", session });
      starting.current = null;
    });
  }

  function review(session: CookingSession) {
    void run(async () => {
      const result = await api.review(session.id);
      setAmounts(reviewAmounts(result.review));
      setConfirmNoStock(false);
      setSubmitted(null);
      setFlow({ kind: "review", session, review: result.review });
    });
  }

  function confirm() {
    if (flow.kind !== "review") return;
    void run(async () => {
      const intent =
        submitted ??
        buildCookingConfirmation({
          review: flow.review,
          amounts,
          requestId: crypto.randomUUID(),
          confirmNoStock,
        });
      setSubmitted(intent);
      try {
        const result = await api.confirm(flow.session.id, intent);
        setSessions((current) =>
          current.map((session) =>
            session.id === result.session.id ? result.session : session,
          ),
        );
        setFlow({ kind: "complete", session: result.session });
        setSubmitted(null);
        onInventoryChanged();
      } catch (cause) {
        if (cause instanceof CookingApiError && cause.code === "conflict")
          setError(
            "Your pantry or cooking session changed. Reload the review to see the latest stock. No stale amounts will be applied.",
          );
        else throw cause;
      }
    });
  }

  function reload() {
    void run(async () => {
      const [saved, cooking] = await Promise.all([api.list(), api.sessions()]);
      setRecipes(saved.recipes);
      setSessions(cooking.sessions);
    });
  }

  const activeRecipe =
    flow.kind === "detail"
      ? flow.recipe
      : flow.kind === "browse"
        ? null
        : flow.session.recipe;
  return (
    <section
      className="live-recipes"
      aria-label="Recipes and cooking"
      aria-busy={pending || loading}
    >
      <header className="live-recipes-heading">
        <div>
          <span className="eyebrow">GOOD FOOD. LESS WASTE.</span>
          <h1>
            A little inspiration,
            <br />
            <em>already in your pantry.</em>
          </h1>
          <p>Find a meal for today. Make room for tomorrow.</p>
        </div>
        <div className="live-heading-stamp">
          <Icon name="sparkle" size={25} />
          <span>
            Pantry first.
            <br />
            Always.
          </span>
        </div>
      </header>
      {error && (
        <div role="alert" className="live-message live-error">
          <Icon name="alert" size={18} />
          <div>
            <p>{error}</p>
            <Button variant="ghost" disabled={pending} onClick={reload}>
              Reload saved recipes
            </Button>
            {flow.kind === "browse" && (
              <Button
                variant="ghost"
                disabled={pending}
                onClick={() => {
                  generation.current = null;
                  setError("");
                  setNotice(
                    "Ready for a fresh search. Choose Find my next meal to start.",
                  );
                }}
              >
                Start a fresh search
              </Button>
            )}
            {error.toLowerCase().includes("sign in") && (
              <a href="/login">Sign in again</a>
            )}
          </div>
        </div>
      )}
      {notice && (
        <p role="status" className="live-message">
          {notice}
        </p>
      )}
      {loading && (
        <div className="live-loading" role="status">
          <span className="live-loading-dot" /> Finding your saved recipes...
        </div>
      )}

      {flow.kind === "browse" && (
        <>
          <form className="live-constraints" onSubmit={generate}>
            <div className="live-constraints-top">
              <div>
                <span className="eyebrow">MAKE IT YOURS</span>
                <h2>What works for you?</h2>
              </div>
              <div className="live-number-fields">
                <label>
                  <Icon name="users" size={16} /> Servings
                  <input
                    type="number"
                    min={1}
                    max={6}
                    required
                    value={constraints.servings}
                    onChange={(e) =>
                      setConstraints({
                        ...constraints,
                        servings: e.target.valueAsNumber,
                      })
                    }
                  />
                </label>
                <label>
                  <Icon name="clock" size={16} /> Minutes
                  <input
                    type="number"
                    min={5}
                    max={180}
                    required
                    value={constraints.maxMinutes}
                    onChange={(e) =>
                      setConstraints({
                        ...constraints,
                        maxMinutes: e.target.valueAsNumber,
                      })
                    }
                  />
                </label>
              </div>
            </div>
            <fieldset className="live-pills">
              <legend>Dietary preferences</legend>
              {dietSchema.options.map((value) => (
                <label key={value}>
                  <input
                    type="checkbox"
                    checked={constraints.diets.includes(value)}
                    onChange={(e) =>
                      setConstraints({
                        ...constraints,
                        diets: e.target.checked
                          ? [...constraints.diets, value]
                          : constraints.diets.filter(
                              (entry) => entry !== value,
                            ),
                      })
                    }
                  />
                  <span>{label(value)}</span>
                </label>
              ))}
            </fieldset>
            <details className="live-extra-options">
              <summary>
                Allergies, equipment, and exclusions{" "}
                <span>Personalize your meal</span>
              </summary>
              <fieldset className="live-pills">
                <legend>Allergies to exclude</legend>
                {allergenSchema.options.map((value) => (
                  <label key={value}>
                    <input
                      type="checkbox"
                      checked={constraints.allergies.includes(value)}
                      onChange={(e) =>
                        setConstraints({
                          ...constraints,
                          allergies: e.target.checked
                            ? [...constraints.allergies, value]
                            : constraints.allergies.filter(
                                (entry) => entry !== value,
                              ),
                        })
                      }
                    />
                    <span>{label(value)}</span>
                  </label>
                ))}
              </fieldset>
              <fieldset className="live-pills">
                <legend>Equipment you have</legend>
                {equipmentSchema.options.map((value) => (
                  <label key={value}>
                    <input
                      type="checkbox"
                      checked={constraints.equipment.includes(value)}
                      onChange={(e) =>
                        setConstraints({
                          ...constraints,
                          equipment: e.target.checked
                            ? [...constraints.equipment, value]
                            : constraints.equipment.filter(
                                (entry) => entry !== value,
                              ),
                        })
                      }
                    />
                    <span>{label(value)}</span>
                  </label>
                ))}
              </fieldset>
              <label className="live-exclusions">
                Foods to leave out
                <input
                  value={excluded}
                  onChange={(e) => setExcluded(e.target.value)}
                  maxLength={2000}
                  placeholder="For example, tomato, feta"
                />
                <small>
                  Separate any food names with commas.
                </small>
              </label>
            </details>
            <div className="live-generate">
              <p>
                Complete dishes inspired by what you have.
                <br />
                <small>
                  Matched to your quantities. Ranked by what needs using first.
                </small>
              </p>
              <Button type="submit" disabled={pending || loading}>
                <Icon name={pending ? "refresh" : "sparkle"} size={17} />
                {pending ? "Finding your next meal..." : "Find my next meal"}
              </Button>
            </div>
          </form>
          {sessions.some((session) => session.status === "cooking") && (
            <div className="live-resume">
              <Icon name="clock" size={20} />
              <div>
                <h2>Pick up where you left off</h2>
                <p>Your saved cooking plans are ready when you are.</p>
              </div>
              <div>
                {sessions
                  .filter((session) => session.status === "cooking")
                  .map((session) => (
                    <Button
                      key={session.id}
                      variant="secondary"
                      disabled={pending}
                      onClick={() =>
                        void run(async () => {
                          const result = await api.session(session.id);
                          if (result.session.status === "completed")
                            onInventoryChanged();
                          setFlow(
                            result.session.status === "completed"
                              ? { kind: "complete", session: result.session }
                              : { kind: "cooking", session: result.session },
                          );
                        })
                      }
                    >
                      Resume {session.recipe.title}
                      <Icon name="arrow" size={15} />
                    </Button>
                  ))}
              </div>
            </div>
          )}
          <div className="live-results-heading">
            <h2>Your next good meal</h2>
            <span>
              {recipes.length
                ? `${recipes.length} saved ideas`
                : "Start with what you have"}
            </span>
          </div>
          {!loading && !recipes.length && (
            <div className="live-empty">
              <div className="live-empty-icon">
                <Icon name="recipes" size={32} />
              </div>
              <h3>Something delicious starts here.</h3>
              <p>
                Add your groceries, choose your preferences, and let your pantry
                inspire your next meal.
              </p>
              <span>No recipes are saved until you generate them.</span>
            </div>
          )}
          <div className="live-recipe-grid">
            {recipes.map((recipe, index) => (
              <article className="live-recipe-card" key={recipe.id}>
                <div
                  className="live-recipe-image"
                  style={{
                    backgroundImage: `url("${templateImages[recipe.draft.template]}")`,
                  }}
                  role="img"
                  aria-label={recipe.draft.template === "generated" ? "General cooking inspiration, not a photograph of this dish" : `Serving inspiration for ${recipe.title}`}
                >
                  {recipe.draft.template === "generated" && <small className="live-image-caption">Cooking inspiration</small>}
                  <span>
                    {index === 0
                      ? "YOUR PANTRY PICK"
                      : `${Math.round(recipe.rank.coverage * 100)}% PANTRY MATCH`}
                  </span>
                </div>
                <div className="live-recipe-card-body">
                  <div className="live-card-meta">
                    <span>
                      <Icon name="clock" size={14} />{" "}
                      {Math.ceil(recipe.timeline.totalSeconds / 60)} min
                    </span>
                    <span>
                      <Icon name="users" size={14} />{" "}
                      {recipe.constraints.servings} servings
                    </span>
                  </div>
                  <h3>{recipe.title}</h3>
                  <p>{recipe.description}</p>
                  <GeneratedDetails recipe={recipe} />
                  <div className="live-coverage">
                    <span
                      style={{
                        width: `${Math.round(recipe.rank.coverage * 100)}%`,
                      }}
                    />
                  </div>
                  <div className="live-match-copy">
                    <strong>
                      {Math.round(recipe.rank.coverage * 100)}% in your pantry
                    </strong>
                    <span>
                      {recipe.matches.filter((match) => match.missingAmount > 0)
                        .length || "No"}{" "}
                      ingredients to check
                    </span>
                  </div>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      void run(async () => {
                        const result = await api.recipe(recipe.id);
                        setFlow({ kind: "detail", recipe: result.recipe });
                      })
                    }
                    disabled={pending}
                  >
                    Let&apos;s make this
                    <Icon name="arrow" size={16} />
                  </Button>
                </div>
              </article>
            ))}
          </div>
        </>
      )}

      {activeRecipe && flow.kind !== "complete" && (
        <div className="live-recipe-detail">
          <Button
            variant="ghost"
            disabled={pending}
            onClick={() => {
              setFlow({ kind: "browse" });
              setSubmitted(null);
              setError("");
            }}
          >
            ← Back to recipes
          </Button>
          <div className="live-detail-heading">
            <span className="eyebrow">
              {flow.kind === "review"
                ? "ONE LAST CHECK"
                : flow.kind === "cooking"
                  ? "LET'S GET COOKING"
                  : "YOUR NEXT GOOD MEAL"}
            </span>
            <h2>{activeRecipe.title}</h2>
            <p>
              {flow.kind === "review"
                ? "Tell us what you actually used. Your pantry changes only after you confirm."
                : activeRecipe.description}
            </p>
            <div className="live-card-meta">
              <span>
                <Icon name="clock" size={16} />{" "}
                {Math.ceil(activeRecipe.timeline.totalSeconds / 60)} minutes
              </span>
              <span>
                <Icon name="users" size={16} />{" "}
                {activeRecipe.constraints.servings} servings
              </span>
            </div>
          </div>
          <GeneratedDetails recipe={activeRecipe} detailed />
          {flow.kind === "review" ? (
            <div className="live-review">
              <h3>Review pantry deductions</h3>
              <p>
                Amounts are in each item&apos;s stored unit. Enter 0 to leave an
                item unchanged.
              </p>
              <fieldset disabled={pending || submitted !== null}>
                {flow.review.lines.map(({ item }) => (
                  <label className="live-deduction-row" key={item.id}>
                    <span>
                      <strong>{item.name}</strong>
                      <small>
                        {item.quantity} {item.unit} available
                      </small>
                    </span>
                    <span>
                      <input
                        aria-label={`Amount of ${item.name} used`}
                        type="number"
                        min={0}
                        max={item.quantity}
                        step="0.001"
                        value={amounts[item.id] ?? ""}
                        onChange={(e) =>
                          setAmounts({ ...amounts, [item.id]: e.target.value })
                        }
                      />{" "}
                      {item.unit}
                    </span>
                  </label>
                ))}
                <label className="live-zero-confirm">
                  <input
                    type="checkbox"
                    checked={confirmNoStock}
                    onChange={(e) => setConfirmNoStock(e.target.checked)}
                  />{" "}
                  I used no pantry ingredients, if all amounts above are zero.
                </label>
              </fieldset>
              {flow.review.missing.length > 0 && (
                <div className="live-missing">
                  <h4>These amounts are not in your pantry</h4>
                  {flow.review.missing.map((item) => (
                    <p key={item.foodId}>
                      {item.name} · {item.missingAmount} {item.unit}
                    </p>
                  ))}
                  <small>
                    They will not be deducted or added automatically.
                  </small>
                </div>
              )}
              {submitted && (
                <p className="live-review-note">
                  Your confirmation is saved in this view. Retry it unchanged if
                  the connection was interrupted.
                </p>
              )}
              <div className="live-review-actions">
                <Button
                  variant="secondary"
                  disabled={pending}
                  onClick={() => review(flow.session)}
                >
                  Reload review
                </Button>
                <Button disabled={pending} onClick={confirm}>
                  {pending
                    ? "Updating your pantry..."
                    : submitted
                      ? "Retry same confirmation"
                      : "Confirm and update pantry"}
                  <Icon name="check" size={16} />
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="live-detail-columns">
                <aside className="live-ingredients">
                  <h3>Everything you&apos;ll need</h3>
                  <p>For {activeRecipe.constraints.servings} servings</p>
                  {activeRecipe.ingredients.map((item) => (
                    <div key={item.foodId}>
                      <strong>{item.name}</strong>
                      <span>
                        {item.amount} {item.unit}
                      </span>
                    </div>
                  ))}
                  {flow.kind === "detail" &&
                    flow.recipe.matches.some(
                      (match) => match.missingAmount > 0,
                    ) && (
                      <div className="live-missing">
                        <h4>Check before you start</h4>
                        {flow.recipe.matches
                          .filter((match) => match.missingAmount > 0)
                          .map((match) => (
                            <p key={match.foodId}>
                              {match.name} · {match.missingAmount} {match.unit}{" "}
                              missing
                            </p>
                          ))}
                      </div>
                    )}
                  <p className="live-safety-note">
                    Check ingredient labels and what you actually use for
                    allergens. Expiration dates are estimates. Past-date stock
                    is excluded from automatic matches.
                  </p>
                </aside>
                <div>
                  <CookingPlan recipe={activeRecipe} />
                </div>
              </div>
              <div className="live-cook-footer">
                <p>
                  {flow.kind === "detail"
                    ? "Starting saves your plan. Your pantry stays unchanged."
                    : "Finished cooking? Review what you used before updating your pantry."}
                </p>
                {flow.kind === "detail" ? (
                  <Button disabled={pending} onClick={() => start(flow.recipe)}>
                    Start cooking
                    <Icon name="arrow" size={16} />
                  </Button>
                ) : (
                  flow.kind === "cooking" && (
                    <Button
                      disabled={pending}
                      onClick={() => review(flow.session)}
                    >
                      I&apos;ve cooked this
                      <Icon name="check" size={16} />
                    </Button>
                  )
                )}
              </div>
            </>
          )}
        </div>
      )}
      {flow.kind === "complete" && (
        <div className="live-complete">
          <div>
            <Icon name="check" size={36} />
          </div>
          <span className="eyebrow">GOOD FOOD, PUT TO GOOD USE</span>
          <h2>That&apos;s a meal well made.</h2>
          <p>
            {flow.session.recipe.title} is complete.
            <br />
            Your confirmed pantry changes have been saved.
          </p>
          <Button
            onClick={() => {
              setFlow({ kind: "browse" });
              reload();
            }}
          >
            Find your next meal
            <Icon name="arrow" size={16} />
          </Button>
        </div>
      )}
    </section>
  );
}

function CookingPlan({ recipe }: { recipe: RecipeDocument }) {
  const events = [
    ...recipe.timeline.steps.map((step, index) => ({
      kind: "step",
      at: step.startSeconds,
      title: `Step ${index + 1}`,
      text: step.instruction,
      duration: step.durationSeconds,
      attention: step.attention,
    })),
    ...recipe.timeline.cleanup.map((step) => ({
      kind: "cleanup",
      at: step.startSeconds,
      title: "A little reset",
      text: step.instruction,
      duration: step.durationSeconds,
      attention: "optional",
    })),
  ].sort((a, b) => a.at - b.at);
  return (
    <div className="live-plan">
      <div className="live-plan-heading">
        <h3>A smarter cooking rhythm</h3>
        <span>
          <Icon name="clock" size={15} />{" "}
          {Math.ceil(recipe.timeline.totalSeconds / 60)} min
        </span>
      </div>
      <p>
        Follow the numbered steps. Independent tasks can overlap. Times are
        estimates from the start of your plan.
      </p>
      <ol>
        {events.map((event, index) => (
          <li
            key={`${event.kind}-${index}`}
            className={event.kind === "cleanup" ? "live-cleanup" : ""}
          >
            <time>{minutes(event.at)}</time>
            <div>
              <span className="live-plan-label">
                {event.title} · {event.attention} · {minutes(event.duration)}
              </span>
              <p>{event.text}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function GeneratedDetails({recipe, detailed = false}: {recipe: RecipeDocument; detailed?: boolean}) {
  if (recipe.draft.template !== "generated") return null;
  const {cuisine, adaptation, nutrition} = recipe.draft;
  return <div className="live-generated-details">
    <p className="live-cuisine">{cuisine}{adaptation ? `. ${adaptation}` : ""}</p>
    <div className="live-nutrition" aria-label="Estimated nutrition per serving">
      <strong>{Math.round(nutrition.calories)} kcal</strong>
      <span>{Math.round(nutrition.proteinG)} g protein</span>
      <span>{Math.round(nutrition.carbsG)} g carbs</span>
      <span>{Math.round(nutrition.fatG)} g fat</span>
    </div>
    <small>AI estimate per serving</small>
    {detailed && <details><summary>Nutrition assumptions</summary><ul>{nutrition.assumptions.map((text, index) => <li key={index}>{text}</li>)}</ul></details>}
  </div>;
}
