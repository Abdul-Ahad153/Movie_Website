// Search by title, mood or description: "funny hindi movies", "90s thriller", "like inception".
import { stem, tokenize } from "./text.js";

const SYNONYMS = {
  funny: "comedy", laugh: "comedy", hilarious: "comedy", scary: "horror", spooky: "horror", creepy: "horror",
  romantic: "romance", love: "romance", sad: "emotional", cry: "emotional", tearjerker: "emotional",
  suspense: "thriller", robbery: "heist", bollywood: "hindi", tollywood: "telugu", kollywood: "tamil",
  cartoon: "animation", animated: "animation", space: "space", superhero: "superhero", kid: "kids",
  motivational: "inspiring", motivation: "inspiring", inspirational: "inspiring", biopic: "biography",
  sport: "sports", cop: "police", mob: "mafia", mindbending: "mind", twisted: "twist", happy: "feel",
  wholesome: "heartwarming", real: "true", football: "sports", scientific: "science", fight: "action",
};
const byStem = (entries) => Object.fromEntries(Object.entries(entries).map(([k, v]) => [stem(k), v]));
const TYPES = byStem({ movies: "movie", movie: "movie", film: "movie", series: "series", show: "series", tv: "series", anime: "anime" });
const FILLER = new Set(["some", "any", "good", "best", "great", "top", "watch", "want", "something", "me", "i", "my",
  "please", "about", "where", "there", "which", "indian", "really", "very", "new", "show", "give", "find"].map(stem));
const INDIAN = new Set(["Hindi", "Telugu", "Tamil", "Kannada", "Malayalam"]);

const simplify = (s) => s.toLowerCase().normalize("NFD").replace(/[^a-z0-9 ]+/g, "").replace(/\s+/g, " ").trim();

export function createSearch(catalog, recommender) {
  const { model, term, content } = recommender;
  const names = catalog.map((t) => simplify(t.title));
  const languages = new Map(catalog.map((t) => [t.language.toLowerCase(), t.language]));

  const findTitle = (text) => {
    const q = simplify(text);
    if (q.length < 2) return -1;
    const exact = names.indexOf(q);
    return exact >= 0 ? exact : names.findIndex((n) => n.startsWith(q) || (q.length > 3 && n.includes(q)));
  };

  return function search(query) {
    const text = query.trim();
    if (!text) return { results: [], note: "" };

    const like = text.match(/\b(?:like|similar to)\s+(.+)$/i);
    if (like) {
      const item = findTitle(like[1]);
      if (item >= 0) {
        return { results: recommender.similarTo(catalog[item].id, 24), note: `Similar to ${catalog[item].title}` };
      }
    }

    const q = simplify(text);
    const filters = [];
    const notes = [];
    const decade = text.match(/\b(?:19|20)?([0-9])0'?s\b/i);
    if (decade) {
      const start = Number(decade[1]) >= 3 ? 1900 + decade[1] * 10 : 2000 + decade[1] * 10;
      filters.push((t) => t.year >= start && t.year < start + 10);
      notes.push(`${start}s`);
    }
    if (/\bindian\b/i.test(text)) {
      filters.push((t) => INDIAN.has(t.language));
      notes.push("Indian");
    }

    const terms = [];
    for (const raw of tokenize(text.replace(/\b(?:19|20)?[0-9]0'?s\b/gi, " "))) {
      const word = SYNONYMS[raw] || raw;
      if (languages.has(word)) {
        filters.push((t) => t.language === languages.get(word));
        notes.push(languages.get(word));
      } else if (TYPES[raw]) {
        // "show me ..." is a request, not a type
        if (!(raw === "show" && /^show\b/i.test(text))) {
          filters.push((t) => t.type === TYPES[raw]);
          notes.push({ movie: "Movies", series: "Series", anime: "Anime" }[TYPES[raw]]);
        }
      } else if (!FILLER.has(raw)) {
        terms.push(tokenize(word)[0] || word);
      }
    }

    const scored = catalog.map((t, i) => {
      const name = names[i];
      let score = 0;
      if (name === q) score += 10;
      else if (name.startsWith(q)) score += 6;
      else if (q.length > 2 && name.includes(q)) score += 4;
      const passes = filters.every((f) => f(t));
      if (!passes) return [score, i];
      let matched = 0;
      for (const w of terms) {
        const j = term.get(w);
        const weight = j === undefined ? 0 : content[i].get(j) || 0;
        if (weight) {
          score += weight * 2;
          matched++;
        } else if (w.length > 2 && name.split(" ").some((n) => n.startsWith(w))) {
          score += 1;
          matched++;
        }
      }
      if (terms.length) score += matched / terms.length;
      else if (filters.length) score += 1 + t.likes / 1000;
      return [matched || !terms.length || score >= 4 ? score : 0, i];
    });
    const results = scored.filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]).slice(0, 48).map(([, i]) => catalog[i]);
    return { results, note: notes.join(", ") };
  };
}
