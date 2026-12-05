// Recipes: build a meal from ingredients once, then track it with one tap.
// Stored on the profile so they sync across devices.
import { h, icon, sheet, toast } from "./ui.js";
import { state, mutate } from "./state.js";
import { pointsRaw } from "./points.js";

const NKEYS = ["calories", "fat", "satFat", "carbs", "sugar", "addedSugar", "protein", "fiber", "sodium"];

export function allRecipes() { return state.data?.recipes || []; }

export function searchRecipes(query) {
  const w = query.toLowerCase().split(/\s+/).filter(Boolean);
  return allRecipes().filter((r) => w.every((x) => r.name.toLowerCase().includes(x)));
}

// Per-serving nutrition for a recipe.
export function perServing(r) {
  const n = {};
  for (const ing of r.ingredients || []) {
    for (const k of NKEYS) if (ing.nutrition?.[k] != null) n[k] = (n[k] || 0) + ing.nutrition[k];
  }
  const s = Math.max(1, r.servings || 1);
  for (const k of Object.keys(n)) n[k] = +(n[k] / s).toFixed(2);
  return n;
}

// Points for the recipe, per serving. ZeroPoint ingredients cost nothing
// unless the recipe says to count them, so a bowl of chicken and veg comes
// out the same whether it's tracked as a recipe or as separate foods.
export function recipePointsRaw(r) {
  let raw = 0;
  for (const ing of r.ingredients || []) {
    if (ing.zero && !r.countZero) continue;
    raw += Math.max(0, pointsRaw(ing.nutrition) ?? 0);
  }
  return raw / Math.max(1, r.servings || 1);
}

// A recipe presented as a trackable food.
export function recipeItem(r) {
  const n = perServing(r);
  const raw = recipePointsRaw(r);
  return {
    id: r.id, name: r.name, brand: "", serving: "1 serving", grams: null,
    nutrition: n, zero: false, pointsRaw: Math.max(0, raw), points: Math.max(0, Math.round(raw)),
    recipe: true, recipeId: r.id,
  };
}

function saveRecipe(r) {
  mutate((d) => {
    const list = d.recipes || (d.recipes = []);
    const i = list.findIndex((x) => x.id === r.id);
    if (i >= 0) list[i] = r; else list.unshift(r);
  });
}
export function deleteRecipe(id) { mutate((d) => { d.recipes = (d.recipes || []).filter((x) => x.id !== id); }); }

// ---- Builder ---------------------------------------------------------------
export function openRecipeBuilder(existing, onDone) {
  const r = existing
    ? JSON.parse(JSON.stringify(existing))
    : { id: "rc_" + Date.now().toString(36), name: "", servings: 1, ingredients: [] };

  const nameInput = h("input", { class: "f-input", placeholder: "Recipe name (e.g. Chicken burrito bowl)", value: r.name });
  nameInput.addEventListener("input", () => (r.name = nameInput.value));

  const servVal = h("span", { class: "ob-step-val" }, String(r.servings));
  const servings = h("div", { class: "ob-step" }, h("span", {}, "Makes"),
    h("div", { class: "ob-step-ctl" },
      h("button", { onClick: () => { r.servings = Math.max(1, r.servings - 1); servVal.textContent = r.servings; paint(); } }, "–"),
      servVal,
      h("button", { onClick: () => { r.servings = r.servings + 1; servVal.textContent = r.servings; paint(); } }, "+")),
  );

  const list = h("div", { class: "rc-list" });
  const summary = h("div", { class: "rc-summary" });
  let sh;

  function paint() {
    list.replaceChildren(...(r.ingredients.length
      ? r.ingredients.map((ing, i) => h("div", { class: "rc-ing" },
          h("div", { class: "rc-ing-main" },
            h("div", { class: "rc-ing-name" }, ing.name),
            h("div", { class: "rc-ing-sub" }, ing.label)),
          h("div", { class: "rc-ing-pts" + (ing.zero && !r.countZero ? " zero" : "") },
            ing.zero && !r.countZero ? "0" : String(Math.max(0, Math.round(pointsRaw(ing.nutrition) ?? 0)))),
          h("button", { class: "li-del", "aria-label": "Remove", onClick: () => { r.ingredients.splice(i, 1); paint(); } }, icon("trash"))))
      : [h("div", { class: "rc-empty" }, "No ingredients yet — add the things that go into it.")]));
    const n = perServing(r);
    const pts = Math.max(0, Math.round(recipePointsRaw(r)));
    const zc = (r.ingredients || []).filter((i) => i.zero).length;
    summary.replaceChildren(
      h("div", { class: "rc-sum-pts" }, String(pts)),
      h("div", { class: "rc-sum-lbl" }, `Points per serving · makes ${r.servings}`),
      h("div", { class: "rc-sum-n" }, `${Math.round(n.calories || 0)} cal · ${Math.round(n.protein || 0)}g protein · ${Math.round(n.fiber || 0)}g fiber`),
      zc ? h("label", { class: "rc-zero" },
        h("input", { type: "checkbox", checked: !!r.countZero, onChange: (e) => { r.countZero = e.target.checked; paint(); } }),
        h("span", {}, `Count the ${zc} ZeroPoint ingredient${zc > 1 ? "s" : ""}`)) : null);
  }
  paint();

  const addBtn = h("button", { class: "create-row", onClick: async () => {
    const { openAddFood } = await import("./foodsearch.js");
    openAddFood("breakfast", undefined, { pick: (item, amt, unitIdx, res) => {
      r.ingredients.push({ name: item.name, label: res.label, nutrition: res.nutrition, zero: !!item.zero });
      paint();
    } });
  } }, icon("plus"), h("div", {}, h("div", { class: "cr-h" }, "Add ingredient"), h("div", { class: "cr-p" }, "Search any food, set the amount")));

  const save = h("button", { class: "btn-track", onClick: () => {
    if (!r.name.trim()) { toast("Name your recipe"); return; }
    if (!r.ingredients.length) { toast("Add at least one ingredient"); return; }
    saveRecipe(r); toast(existing ? "Recipe updated" : "Recipe saved");
    sh.close(); onDone && onDone();
  } }, existing ? "Save changes" : "Save recipe");

  const body = h("div", { class: "td-body" }, nameInput, servings, summary,
    h("div", { class: "tr-label" }, "INGREDIENTS"), list, addBtn,
    existing ? h("button", { class: "btn-ghost danger", onClick: () => {
      deleteRecipe(r.id); toast("Recipe deleted"); sh.close(); onDone && onDone();
    } }, "Delete recipe") : null);

  sh = sheet(existing ? "Edit recipe" : "New recipe", body, { full: true, footer: save });
  if (!existing) setTimeout(() => nameInput.focus(), 300);
}
