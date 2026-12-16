// Run with: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Recommender } from "../js/recommender.js";
import { createSearch } from "../js/search.js";

const load = (name) => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url)));
const catalog = load("catalog");
const rec = new Recommender(catalog, load("model"));
const search = createSearch(catalog, rec);
const top = (likes, n = 10, dislikes = []) =>
  rec.topPicks(rec.score(likes, dislikes), new Set([...likes, ...dislikes]), n);
const share = (titles, test) => titles.filter(test).length / titles.length;

test("no recommendations before the first like", () => {
  assert.equal(rec.score([]), null);
});

test("scores stay between 0 and 1", () => {
  for (const s of rec.score(["inception", "sholay"], ["shrek"])) assert.ok(s >= 0 && s <= 1);
});

test("liked titles are never recommended back", () => {
  assert.ok(!top(["inception", "the-matrix"]).some((t) => ["inception", "the-matrix"].includes(t.id)));
});

test("titles without MovieLens data still get sensible picks", () => {
  assert.ok(share(top(["naruto", "bleach", "one-piece"]), (t) => t.type === "anime") >= 0.7);
  assert.ok(share(top(["mirzapur", "asur", "farzi"]), (t) => t.genres.includes("Crime")) >= 0.7);
});

test("different tastes get different picks", () => {
  const a = top(["toy-story", "finding-nemo", "shrek"]).map((t) => t.id);
  const b = top(["se7en", "the-silence-of-the-lambs", "goodfellas"]).map((t) => t.id);
  assert.ok(a.filter((id) => b.includes(id)).length <= 2);
});

test("a dislike lowers similar titles", () => {
  const i = catalog.findIndex((t) => t.id === "the-shining");
  assert.ok(rec.score(["alien"], ["the-conjuring"])[i] < rec.score(["alien"])[i]);
});

test("search understands titles, moods, languages, decades and 'like ...'", () => {
  assert.equal(search("inception").results[0].id, "inception");
  assert.equal(search("3 idiots").results[0].id, "3-idiots");
  const funny = search("funny hindi movies").results;
  assert.ok(funny.length && funny.slice(0, 5).every((t) => t.language === "Hindi" && t.genres.includes("Comedy")));
  assert.ok(search("spy series").results.every((t) => t.type === "series"));
  assert.ok(search("90s thriller").results.every((t) => t.year >= 1990 && t.year < 2000));
  assert.equal(search("movies like interstellar").note, "Similar to Interstellar");
  assert.equal(search("zzzzqqq").results.length, 0);
});
