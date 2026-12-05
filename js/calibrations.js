// Shared food-points corrections pooled across everyone who uses the app.
// Each correction is stored for its exact food, and together they also apply a
// small automatic adjustment to every other (uncorrected) food, so Points drift
// toward what people actually enter over time.
import { slug, watchCalibrations, writeCalibration, deleteCalibration } from "./db.js";
import { state } from "./state.js";
import { pointsRaw } from "./points.js";

const cal = { entries: {}, unsub: null, onUpdate: null };

export function initCalibrations(onUpdate) {
  cal.onUpdate = onUpdate;
  if (cal.unsub) { cal.unsub(); cal.unsub = null; }
  if (state.id === "__demo__") { cal.entries = demoEntries(); onUpdate && onUpdate(); return; }
  cal.unsub = watchCalibrations((data) => {
    cal.entries = (data && data.entries) || {};
    onUpdate && onUpdate();
  });
}

export function calKey(item) { return slug(item.name) + "|" + slug(item.brand || ""); }

export function calibratedEntry(item) { return cal.entries[calKey(item)] || null; }

// What the corrections have taught us about the formula.
//
// Each correction is a pair (what we calculated, what WW actually says). Fit
// entered ≈ scale × calculated + offset by least squares, pulled toward
// (scale 1, offset 0) so a couple of corrections can't swing everything. A
// scale is far better than a flat offset: if the formula runs high it runs
// high proportionally, so a big meal needs a bigger adjustment than a snack.
const PRIOR = 6;        // strength of the "trust the formula" prior
// A correction wildly different from the calculation is a quirk of that one
// food (a different serving, or WW treating it as ZeroPoint) rather than
// evidence the formula is wrong — it still applies to its own food, but it
// doesn't get a vote on the global fit.
function teaches(e) {
  if (e.zero || e.calculated == null || e.entered == null) return false;
  if (e.calculated < 2) return false;                    // too small to tell
  const ratio = e.entered / e.calculated;
  return ratio >= 0.6 && ratio <= 1.7;
}
export function fit() {
  let n = 0, sc = 0, se = 0, sc2 = 0, sce = 0;
  for (const e of Object.values(cal.entries)) {
    if (!teaches(e)) continue;
    const c = e.calculated, v = e.entered;
    n++; sc += c; se += v; sc2 += c * c; sce += c * v;
  }
  if (!n) return { scale: 1, offset: 0, n: 0 };
  const det = (sc2 + PRIOR) * (n + PRIOR) - sc * sc;
  if (!det) return { scale: 1, offset: 0, n };
  let scale = ((sce + PRIOR) * (n + PRIOR) - sc * se) / det;
  let offset = ((sc2 + PRIOR) * se - sc * (sce + PRIOR)) / det;
  scale = Math.max(0.6, Math.min(1.6, scale));
  offset = Math.max(-3, Math.min(3, offset));
  return { scale, offset, n };
}

// Apply what we've learned to a raw calculated value.
export function adjust(raw) {
  const f = fit();
  return Math.max(0, raw * f.scale + f.offset);
}

// Kept for the corrections screen: the net effect on a typical food.
export function biasValue() {
  const f = fit();
  return f.n ? adjust(8) - 8 : 0;
}

// Points for an amount of a food. `factor` is the amount relative to the
// food's default serving; `nutrition` is the nutrition for that amount.
// An exact correction wins and scales with the amount; otherwise the
// calculated value gets the adjustment learned from everyone's corrections.
export function pointsFor(item, factor = 1, nutrition = null) {
  if (item.zero) return 0;
  const e = calibratedEntry(item);
  if (e) return Math.max(0, Math.round(e.entered * factor));
  let raw = nutrition ? pointsRaw(nutrition) : null;
  if (raw == null) raw = (item.pointsRaw ?? item.points ?? 0) * factor;
  return Math.max(0, Math.round(adjust(raw)));
}

// Points for the food's default serving (lists, badges).
export function effectivePoints(item) {
  return pointsFor(item, 1, item.nutrition && Object.keys(item.nutrition).length ? item.nutrition : null);
}

export function saveCalibration(item, entered, zeroState) {
  const calculated = zeroState ? 0 : (item.points ?? 0);
  const entry = {
    name: item.name, brand: item.brand || "", calculated, entered,
    zero: !!zeroState, by: state.data?.name || "", at: Date.now(),
    serving: item.serving || "", nutrition: item.nutrition || {},
  };
  cal.entries[calKey(item)] = entry;        // optimistic
  cal.onUpdate && cal.onUpdate();
  if (state.id !== "__demo__") writeCalibration(calKey(item), entry).catch(() => {});
}

export function removeByKey(key) {
  delete cal.entries[key];
  cal.onUpdate && cal.onUpdate();
  if (state.id !== "__demo__") deleteCalibration(key).catch(() => {});
}

export function updateEntered(key, entered) {
  const e = cal.entries[key];
  if (!e) return;
  e.entered = entered; e.at = Date.now(); e.by = state.data?.name || e.by;
  cal.onUpdate && cal.onUpdate();
  if (state.id !== "__demo__") writeCalibration(key, e).catch(() => {});
}

export function allCalibrations() {
  return Object.entries(cal.entries)
    .map(([key, e]) => ({ key, ...e }))
    .sort((a, b) => (b.at || 0) - (a.at || 0));
}

function demoEntries() {
  return {
    "cheese-pizza|": { name: "Cheese pizza", brand: "", calculated: 10, entered: 9, zero: false, by: "Sarah", at: Date.now() - 86400000, serving: "1 slice", nutrition: { calories: 285, fat: 10, satFat: 4.5, carbs: 36, sugar: 4, protein: 12, fiber: 2.5 } },
    "turkey-sandwich|": { name: "Turkey sandwich", brand: "", calculated: 9, entered: 8, zero: false, by: "Mike", at: Date.now() - 43200000, serving: "1 sandwich", nutrition: { calories: 320, fat: 8, satFat: 3, carbs: 34, sugar: 5, protein: 28, fiber: 3 } },
  };
}
