// Runs the trained model in the browser. Nothing about the viewer leaves the device.

const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);

// Rescale to 0-1. Titles the viewer already likes are left out of the range,
// otherwise they would squeeze every other title towards zero.
function minMax(values, skip) {
  const known = values.filter((v, i) => v !== null && !skip.has(i));
  const low = Math.min(...known);
  const span = Math.max(...known) - low;
  return values.map((v) => (v === null ? null : span > 0 ? Math.min(1, Math.max(0, (v - low) / span)) : 0));
}

// Solve A x = b (Gaussian elimination with partial pivoting)
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    [M[col], M[pivot]] = [M[pivot], M[col]];
    for (let r = col + 1; r < n; r++) {
      const f = M[r][col] / M[col][col];
      if (f) for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let sum = M[r][n];
    for (let c = r + 1; c < n; c++) sum -= M[r][c] * x[c];
    x[r] = sum / M[r][r];
  }
  return x;
}

export class Recommender {
  constructor(catalog, model) {
    this.catalog = catalog;
    this.model = model;
    this.index = new Map(catalog.map((t, i) => [t.id, i]));
    this.term = new Map(model.vocabulary.map((t, j) => [t, j]));
    this.content = model.content.map((pairs) => new Map(pairs));
  }

  // Cosine similarity between two titles' content vectors
  similarity(a, b) {
    let sum = 0;
    for (const [term, weight] of this.content[a]) sum += weight * (this.content[b].get(term) || 0);
    return sum;
  }

  // Learned taste of a new viewer: the same least-squares step used in training.
  // Likes pull the taste vector towards a title, dislikes push its score to zero.
  foldIn(likes, dislikes) {
    const { params, gram, factors } = this.model;
    const A = gram.map((row, i) => row.map((v, j) => v + (i === j ? params.reg : 0)));
    const b = new Array(gram.length).fill(0);
    const add = (item, liked) => {
      const y = factors[item];
      for (let i = 0; i < y.length; i++) {
        for (let j = 0; j < y.length; j++) A[i][j] += params.alpha * y[i] * y[j];
        if (liked) b[i] += (1 + params.alpha) * y[i];
      }
    };
    likes.forEach((item) => add(item, true));
    dislikes.forEach((item) => add(item, false));
    return solve(A, b);
  }

  // Score every title from 0 to 1 for one viewer. Returns null before the first like.
  score(likedIds, dislikedIds = []) {
    const toIndex = (ids) => ids.map((id) => this.index.get(id)).filter((i) => i !== undefined);
    const likes = toIndex(likedIds);
    const dislikes = toIndex(dislikedIds);
    if (!likes.length) return null;
    const skip = new Set(likes);

    // Someone who mostly likes anime probably wants more anime
    const typeShare = {};
    likes.forEach((i) => {
      const { type } = this.catalog[i];
      typeShare[type] = (typeShare[type] || 0) + 1 / likes.length;
    });

    const content = minMax(this.catalog.map((title, i) => {
      const near = likes.map((j) => this.similarity(i, j)).sort((a, b) => b - a);
      // Closest likes count most, so mixed tastes do not average out
      return 0.7 * near[0] + 0.3 * (near.reduce((s, v) => s + v, 0) / near.length) + 0.15 * (typeShare[title.type] || 0);
    }), skip);
    // Push titles down when they resemble something the viewer disliked
    const penalise = (scores) => scores.map((s, i) =>
      Math.max(0, s - 0.5 * Math.max(0, ...dislikes.map((j) => this.similarity(i, j)))));

    const { factors, params } = this.model;
    const known = (items) => items.filter((i) => factors[i]);
    const knownLikes = known(likes);
    if (!knownLikes.length) return penalise(content);

    const taste = this.foldIn(knownLikes, known(dislikes));
    const collaborative = minMax(factors.map((f) => (f ? dot(f, taste) : null)), skip);
    // Trust the ratings model only as far as it knows this viewer's likes
    const weight = params.cf_weight * (knownLikes.length / likes.length);
    return penalise(content.map((c, i) =>
      collaborative[i] === null ? c : weight * collaborative[i] + (1 - weight) * c));
  }

  // Best unseen titles, spread out so one franchise does not fill the row
  topPicks(scores, exclude, count = 18, variety = 0.15) {
    const pool = this.catalog.map((_, i) => i).filter((i) => !exclude.has(this.catalog[i].id));
    const picks = [];
    while (picks.length < count && pool.length) {
      let best = 0;
      let bestValue = -Infinity;
      pool.forEach((item, position) => {
        const closest = Math.max(0, ...picks.map((p) => this.similarity(item, p)));
        const value = scores[item] - variety * closest;
        if (value > bestValue) [bestValue, best] = [value, position];
      });
      picks.push(pool.splice(best, 1)[0]);
    }
    return picks.map((i) => this.catalog[i]);
  }

  // Titles closest to one title, by content and, where known, by shared audience
  similarTo(id, count = 12) {
    const item = this.index.get(id);
    const { factors } = this.model;
    const norm = (f) => Math.sqrt(dot(f, f));
    const score = (i) => {
      const content = this.similarity(item, i);
      if (!factors[item] || !factors[i]) return content;
      const audience = dot(factors[item], factors[i]) / (norm(factors[item]) * norm(factors[i]) || 1);
      return 0.6 * content + 0.4 * Math.max(0, audience);
    };
    return this.catalog.map((_, i) => i).filter((i) => i !== item)
      .map((i) => [score(i), i]).sort((a, b) => b[0] - a[0])
      .slice(0, count).map(([, i]) => this.catalog[i]);
  }

  // The liked title that best explains a recommendation
  reason(id, likedIds) {
    const item = this.index.get(id);
    const ranked = likedIds.filter((l) => l !== id && this.index.has(l))
      .map((l) => [this.similarity(item, this.index.get(l)), l]).sort((a, b) => b[0] - a[0]);
    return ranked.length && ranked[0][0] > 0.08 ? this.catalog[this.index.get(ranked[0][1])] : null;
  }
}
