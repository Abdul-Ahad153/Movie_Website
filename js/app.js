import { Recommender } from "./recommender.js";
import { createSearch } from "./search.js";
import { store } from "./store.js";

const STARTERS = ["3-idiots", "the-dark-knight", "death-note", "mirzapur", "titanic", "toy-story",
  "baahubali-the-beginning", "the-conjuring", "panchayat", "inception", "naruto", "hera-pheri"];
const TYPE_NAMES = { movie: "Movie", series: "Web series", anime: "Anime" };
const NEEDED = 3;

const $ = (selector, root = document) => root.querySelector(selector);
const main = $("#main");
const details = $(".details");
const profiles = $(".profiles");
const searchInput = $(".searchbox input");

let catalog, recommender, search, scores, cutoffs;
const byId = (id) => catalog[recommender.index.get(id)];

// --- Small DOM helper ---------------------------------------------------------

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

function announce(text) { $("#status").textContent = text; }

// --- Pieces -------------------------------------------------------------------

// A drawn poster always sits underneath, so a missing image never leaves a hole
function poster(title) {
  const art = el("span", { class: "poster", "data-genre": title.genres[0].toLowerCase() },
    el("span", { class: "poster-title", "aria-hidden": "true" }, title.title),
    el("span", { class: "poster-year", "aria-hidden": "true" }, String(title.year)));
  if (title.poster) {
    const img = el("img", { src: title.poster, alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
    img.addEventListener("load", () => img.classList.add("ready"));
    img.addEventListener("error", () => img.remove());
    art.append(img);
  }
  return art;
}

// Scores only mean something compared with each other, so show a label and not a percentage
function matchOf(title) {
  const p = store.profile;
  if (!scores || p.likes.includes(title.id) || p.dislikes.includes(title.id)) return "";
  const score = scores[recommender.index.get(title.id)];
  return score >= cutoffs.great ? "Great match" : score >= cutoffs.good ? "Good match" : "";
}

function card(title) {
  const match = matchOf(title);
  const liked = store.profile.likes.includes(title.id);
  const meta = liked ? "Liked" : match || String(title.year);
  return el("button", { class: "card", type: "button", "data-open": title.id,
    "aria-label": `${title.title}, ${title.year}, ${meta}` },
    poster(title),
    el("span", { class: "card-name" }, title.title),
    el("span", { class: `card-meta${match ? " match" : ""}` }, meta));
}

function row(heading, titles, note) {
  if (!titles.length) return null;
  const track = el("div", { class: "track" }, titles.map(card));
  const move = (direction) => track.scrollBy({ left: direction * track.clientWidth * 0.85, behavior: "smooth" });
  return el("section", { class: "row" },
    el("div", { class: "row-head" },
      el("h2", {}, heading),
      note && el("p", {}, note),
      el("div", { class: "arrows" },
        el("button", { type: "button", "aria-label": `Scroll ${heading} left`, onclick: () => move(-1) }, "‹"),
        el("button", { type: "button", "aria-label": `Scroll ${heading} right`, onclick: () => move(1) }, "›"))),
    track);
}

const grid = (titles) => el("div", { class: "grid" }, titles.map(card));

function actions(title) {
  const p = store.profile;
  const toggle = (on, label, onLabel, act) =>
    el("button", { class: "action", type: "button", "aria-pressed": String(on), onclick: act }, on ? onLabel : label);
  return el("div", { class: "actions" },
    el("a", { class: "action primary", target: "_blank", rel: "noopener",
      href: `https://www.youtube.com/results?search_query=${encodeURIComponent(`${title.title} ${title.year} official trailer`)}`,
      onclick: () => store.markOpened(title.id) }, "Find trailer"),
    toggle(p.likes.includes(title.id), "Like", "Liked", () => store.rate(title.id, "likes")),
    toggle(p.dislikes.includes(title.id), "Not for me", "Hidden", () => store.rate(title.id, "dislikes")),
    toggle(p.list.includes(title.id), "Add to list", "In my list", () => store.toggleList(title.id)));
}

const facts = (title) => [TYPE_NAMES[title.type], title.year, title.language, title.genres.join(", ")].join(" · ");

function whyText(title) {
  const because = recommender.reason(title.id, store.profile.likes);
  if (because) return `Because you liked ${because.title}`;
  return scores ? "Popular with viewers who share your likes" : "";
}

// --- Pages --------------------------------------------------------------------

function starter() {
  const likes = store.profile.likes;
  const left = NEEDED - likes.length;
  return el("section", { class: "starter" },
    el("h1", {}, left === NEEDED ? "Pick three you love" : left === 1 ? "One more" : `${left} more`),
    el("p", {}, "Your home page is built from what you like. Nothing is sent anywhere."),
    el("div", { class: "starter-grid" }, STARTERS.map(byId).map((t) =>
      el("button", { class: "pick", type: "button", "data-rate": t.id, "aria-pressed": String(likes.includes(t.id)),
        "aria-label": t.title }, poster(t), el("span", { class: "card-name" }, t.title)))));
}

function hero(title) {
  return el("section", { class: "hero" },
    el("div", { class: "hero-text" },
      el("p", { class: "hero-why" }, whyText(title)),
      el("h1", {}, title.title),
      el("p", { class: "facts" }, facts(title)),
      el("p", { class: "hero-about" }, title.description),
      actions(title)),
    el("button", { class: "hero-poster", type: "button", "data-open": title.id, "aria-label": `More about ${title.title}` },
      poster(title)));
}

function homePage() {
  const p = store.profile;
  if (p.likes.length < NEEDED) {
    return [starter(), row("Popular with MovieLens viewers", popular(catalog)),
      row("Indian films", catalog.filter((t) => t.type === "movie" && isIndian(t))),
      row("Web series", catalog.filter((t) => t.type === "series")),
      row("Anime", catalog.filter((t) => t.type === "anime"))];
  }
  const seen = new Set([...p.likes, ...p.dislikes]);
  const picks = recommender.topPicks(scores, seen, 19);
  const ranked = rankForYou(catalog).filter((t) => !seen.has(t.id));
  return [
    hero(picks[0]),
    row("Top picks for you", picks.slice(1)),
    ...p.likes.slice(0, 2).map((id) =>
      row(`More like ${byId(id).title}`, recommender.similarTo(id, 16).filter((t) => !seen.has(t.id)))),
    row("My list", p.list.map(byId)),
    row("Indian films for you", ranked.filter((t) => t.type === "movie" && isIndian(t)).slice(0, 18)),
    row("Web series for you", ranked.filter((t) => t.type === "series").slice(0, 18)),
    row("Anime for you", ranked.filter((t) => t.type === "anime").slice(0, 18)),
    row("Recently opened", p.opened.map(byId)),
  ];
}

const isIndian = (t) => ["Hindi", "Telugu", "Tamil", "Kannada"].includes(t.language);
const popular = (titles) => [...titles].sort((a, b) => b.likes - a.likes).slice(0, 18);
const rankForYou = (titles) => (scores
  ? [...titles].sort((a, b) => scores[recommender.index.get(b.id)] - scores[recommender.index.get(a.id)])
  : titles);

const filters = {};
function browsePage(type, heading) {
  const all = catalog.filter((t) => t.type === type);
  const f = (filters[type] ||= { genre: "", language: "", sort: "you" });
  const options = (values) => [...new Set(values)].sort();
  const select = (key, label, entries) => {
    const node = el("select", { onchange: (e) => { f[key] = e.target.value; showResults(); } },
      entries.map(([value, text]) => el("option", { value, selected: f[key] === value }, text)));
    return el("label", {}, label, node);
  };
  const results = el("div");
  function showResults() {
    let titles = all.filter((t) => (!f.genre || t.genres.includes(f.genre)) && (!f.language || t.language === f.language));
    if (f.sort === "new") titles = [...titles].sort((a, b) => b.year - a.year);
    else if (f.sort === "name") titles = [...titles].sort((a, b) => a.title.localeCompare(b.title));
    else titles = rankForYou(titles);
    results.replaceChildren(titles.length ? grid(titles)
      : el("p", { class: "empty" }, "Nothing matches both filters. Try another genre or language."));
  }
  showResults();
  const languages = options(all.map((t) => t.language));
  return [el("div", { class: "page-head" }, el("h1", {}, heading),
    el("div", { class: "filters" },
      select("genre", "Genre", [["", "All"], ...options(all.flatMap((t) => t.genres)).map((g) => [g, g])]),
      languages.length > 1 && select("language", "Language", [["", "All"], ...languages.map((l) => [l, l])]),
      select("sort", "Sort by", [["you", "Best for you"], ["new", "Newest"], ["name", "A to Z"]]))),
  results];
}

function listPage() {
  const titles = store.profile.list.map(byId);
  return [el("div", { class: "page-head" }, el("h1", {}, "My list")),
    titles.length ? grid(titles)
      : el("p", { class: "empty" }, "Your list is empty. Open any title and choose “Add to list”.")];
}

function searchPage(query) {
  const { results, note } = search(query);
  announce(`${results.length} results`);
  return [el("div", { class: "page-head" }, el("h1", {}, results.length ? `Results for “${query}”` : `Nothing for “${query}”`),
    note && el("p", {}, note)),
  results.length ? grid(results)
    : el("p", { class: "empty" }, "Try a title, a mood, or something like “90s thriller” or “movies like Inception”.")];
}

// --- Dialogs ------------------------------------------------------------------

function openDetails(id) {
  const title = byId(id);
  details.dataset.id = id;
  details.replaceChildren(
    el("button", { class: "close", type: "button", "aria-label": "Close", onclick: () => details.close() }, "×"),
    el("div", { class: "details-top" }, poster(title),
      el("div", {},
        el("h2", { id: "details-title" }, title.title),
        el("p", { class: "facts" }, facts(title)),
        el("p", {}, title.description),
        matchOf(title) && el("p", { class: "why" }, el("strong", {}, `${matchOf(title)}. `), whyText(title)),
        actions(title))),
    row("Similar titles", recommender.similarTo(id, 12)));
  if (!details.open) details.showModal();
}

function openProfiles() {
  const form = el("form", { onsubmit: (e) => {
    e.preventDefault();
    const name = new FormData(form).get("name").trim();
    if (name) { store.addProfile(name); profiles.close(); location.hash = "#/"; }
  } }, el("label", {}, "New profile", el("input", { name: "name", maxlength: "20", required: true, autocomplete: "off" })),
  el("button", { class: "action primary", type: "submit" }, "Add"));
  const p = store.profile;
  profiles.replaceChildren(
    el("button", { class: "close", type: "button", "aria-label": "Close", onclick: () => profiles.close() }, "×"),
    el("h2", { id: "profiles-title" }, "Who's watching?"),
    el("div", { class: "profile-list" }, store.profiles.map((name, i) =>
      el("button", { class: "action", type: "button", "aria-pressed": String(i === store.current),
        onclick: () => { store.switchTo(i); profiles.close(); } }, name))),
    form,
    el("button", { class: "quiet", type: "button", disabled: !(p.likes.length + p.dislikes.length + p.list.length),
      onclick: () => { store.reset(); profiles.close(); location.hash = "#/"; } }, `Clear ${p.name}'s likes and list`));
  profiles.showModal();
}

// --- Routing ------------------------------------------------------------------

function render() {
  const p = store.profile;
  scores = recommender.score(p.likes, p.dislikes);
  if (scores) {
    const ranked = scores.filter((_, i) => !p.likes.includes(catalog[i].id)).sort((a, b) => b - a);
    cutoffs = { great: ranked[Math.floor(ranked.length * 0.08)], good: ranked[Math.floor(ranked.length * 0.25)] };
  }
  const [path, query = ""] = location.hash.slice(1).split("?");
  const q = new URLSearchParams(query).get("q") || "";
  const pages = {
    "/movies": () => browsePage("movie", "Movies"),
    "/series": () => browsePage("series", "Web series"),
    "/anime": () => browsePage("anime", "Anime"),
    "/list": listPage,
    "/search": () => searchPage(q),
  };
  const tracks = [...main.querySelectorAll(".track")].map((t) => t.scrollLeft);
  main.replaceChildren(...(pages[path] || homePage)().filter(Boolean));
  if (render.path === location.hash) main.querySelectorAll(".track").forEach((t, i) => { t.scrollLeft = tracks[i] || 0; });
  render.path = location.hash;

  $(".profile").textContent = p.name;
  $(".profile").setAttribute("aria-label", `Profile: ${p.name}`);
  if (document.activeElement !== searchInput) searchInput.value = q;
  document.querySelectorAll(".nav a").forEach((a) => {
    const here = a.getAttribute("href") === `#${path || "/"}`;
    if (here) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
}

document.addEventListener("click", (e) => {
  const open = e.target.closest("[data-open]");
  if (open) openDetails(open.dataset.open);
  const rate = e.target.closest("[data-rate]");
  if (rate) {
    store.rate(rate.dataset.rate, "likes");
    $(`[data-rate="${rate.dataset.rate}"]`)?.focus({ preventScroll: true });
    if (store.profile.likes.length === NEEDED) { scrollTo(0, 0); main.focus({ preventScroll: true }); announce("Your recommendations are ready"); }
  }
  if (e.target === details || e.target === profiles) e.target.close();   // click on the backdrop
});
$(".profile").addEventListener("click", openProfiles);

let typing;
const runSearch = () => {
  const q = searchInput.value.trim();
  location.hash = q ? `#/search?q=${encodeURIComponent(q)}` : "#/";
};
searchInput.addEventListener("input", () => { clearTimeout(typing); typing = setTimeout(runSearch, 250); });
$(".searchbox").addEventListener("submit", (e) => { e.preventDefault(); clearTimeout(typing); runSearch(); });

addEventListener("hashchange", () => {
  details.close();
  render();
  scrollTo(0, 0);
});
store.onChange(() => {
  render();
  if (details.open) {
    const pressed = [...details.querySelectorAll(".actions > *")].indexOf(document.activeElement);
    openDetails(details.dataset.id);
    if (pressed >= 0) details.querySelectorAll(".actions > *")[pressed].focus();
  }
});

try {
  const load = async (name) => {
    const response = await fetch(`data/${name}.json`);
    if (!response.ok) throw new Error(`${name}: ${response.status}`);
    return response.json();
  };
  const [titles, model] = await Promise.all([load("catalog"), load("model")]);
  catalog = titles;
  recommender = new Recommender(catalog, model);
  search = createSearch(catalog, recommender);
  render();
} catch (error) {
  console.error(error);
  main.replaceChildren(el("p", { class: "empty" },
    "The catalogue could not be loaded. Refresh the page. If you opened the file directly, start a local server first (see the README)."));
}
