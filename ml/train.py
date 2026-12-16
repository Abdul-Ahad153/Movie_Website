"""Train the AA Movies recommender and export it for the browser.

Two models are combined:
  1. Collaborative filtering: implicit-feedback matrix factorisation (ALS)
     trained on MovieLens ratings. "People who liked this also liked that."
  2. Content-based: TF-IDF over genres, keywords, language and description.
     Works for titles MovieLens has little or no data on.

Usage:
  python ml/train.py --movielens path/to/ml-latest-small
"""
import argparse
import csv
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
LIKED = 4.0          # a rating of 4 or more counts as a like
TOP_K = 10
MIN_RATERS = 10      # fewer likes than this: do not trust the learned factors
SEED = 42


# --- Data --------------------------------------------------------------------

def read_csv(path):
    with open(path, encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def load_movielens(folder):
    """Return movie ids, each user's liked movies and the feature text of each movie."""
    movies = read_csv(folder / "movies.csv")
    index = {m["movieId"]: i for i, m in enumerate(movies)}
    liked = defaultdict(set)
    for r in read_csv(folder / "ratings.csv"):
        if float(r["rating"]) >= LIKED:
            liked[r["userId"]].add(index[r["movieId"]])
    tags = defaultdict(list)
    for t in read_csv(folder / "tags.csv"):
        tags[t["movieId"]].append(t["tag"])
    texts = [m["genres"].replace("|", " ") + " " + " ".join(tags[m["movieId"]]) for m in movies]
    return index, liked, texts


# --- Content model -----------------------------------------------------------

STOP_WORDS = set("a an and are as at be by for from has have he her him his how if in into is it its "
                 "of off on one or out so that the their them then they this to up was what when who "
                 "whom whose will with while".split())


def stem(word):
    """Very small stemmer. js/text.js has the same rules."""
    if len(word) > 4 and word.endswith("ies"):
        return word[:-3] + "y"
    if len(word) > 3 and word.endswith("s") and not word.endswith("ss"):
        return word[:-1]
    return word


def tokenize(text):
    words = re.findall(r"[a-z0-9]+", text.lower().replace("sci-fi", "scifi"))
    return [stem(w) for w in words if w not in STOP_WORDS]


def tfidf(documents):
    """Documents are {term: weight} dicts. Returns (L2-normalised matrix, vocabulary, idf)."""
    vocabulary = sorted({t for d in documents for t in d})
    column = {t: j for j, t in enumerate(vocabulary)}
    counts = Counter(t for d in documents for t in d)
    idf = np.array([np.log((1 + len(documents)) / (1 + counts[t])) + 1 for t in vocabulary])
    X = np.zeros((len(documents), len(vocabulary)), dtype=np.float32)
    for i, d in enumerate(documents):
        for term, weight in d.items():
            X[i, column[term]] = weight
    X *= idf
    X /= np.linalg.norm(X, axis=1, keepdims=True) + 1e-9
    return X, vocabulary, idf


def catalog_document(row):
    """Genres and keywords say more about a title than its one-line description."""
    weights = Counter()
    for text, weight in ((row["genres"], 2.0), (row["keywords"], 2.0), (row["language"], 1.5),
                         (row["type"], 1.5), (row["description"], 0.7)):
        for term in set(tokenize(text.replace("|", " "))):
            weights[term] = max(weights[term], weight)
    return weights


# --- Collaborative model -------------------------------------------------------

def als(likes, n_items, factors, reg, alpha, iterations=12):
    """Implicit ALS (Hu, Koren and Volinsky, 2008). `likes` is a list of item-id arrays."""
    rng = np.random.default_rng(SEED)
    U = np.zeros((len(likes), factors))
    V = rng.normal(0, 0.01, (n_items, factors))
    fans = [[] for _ in range(n_items)]
    for u, items in enumerate(likes):
        for i in items:
            fans[i].append(u)

    def solve(out, other, groups):
        gram = other.T @ other + reg * np.eye(factors)
        for row, group in enumerate(groups):
            if len(group) == 0:
                out[row] = 0
                continue
            Y = other[group]
            out[row] = np.linalg.solve(gram + alpha * Y.T @ Y, (1 + alpha) * Y.sum(axis=0))

    for _ in range(iterations):
        solve(U, V, likes)
        solve(V, U, fans)
    return V


def fold_in(V, gram, items, reg, alpha):
    """Factors for a new user from the items they like. The browser does the same."""
    Y = V[items]
    return np.linalg.solve(gram + reg * np.eye(V.shape[1]) + alpha * Y.T @ Y,
                           (1 + alpha) * Y.sum(axis=0))


# --- Evaluation ------------------------------------------------------------------

def min_max(x):
    span = x.max() - x.min()
    return (x - x.min()) / span if span > 0 else np.zeros_like(x)


def split_users(liked, seed):
    """Hide 20% of each user's likes. Users with fewer than 10 likes are skipped."""
    rng = np.random.default_rng(seed)
    shown, hidden = {}, {}
    for user, items in liked.items():
        items = rng.permutation(sorted(items))
        if len(items) < 10:
            shown[user] = items
            continue
        n = max(1, int(len(items) * 0.2))
        hidden[user], shown[user] = items[:n], items[n:]
    return shown, hidden


def evaluate(score, shown, hidden):
    """Average precision@10, recall@10 and NDCG@10 over users, ranking every unseen movie."""
    precision, recall, ndcg = [], [], []
    for user, targets in hidden.items():
        s = score(user).copy()
        s[shown[user]] = -np.inf
        top = np.argpartition(-s, TOP_K)[:TOP_K]
        top = top[np.argsort(-s[top])]
        hits = np.isin(top, targets)
        ideal = sum(1 / np.log2(r + 2) for r in range(min(TOP_K, len(targets))))
        precision.append(hits.mean())
        recall.append(hits.sum() / len(targets))
        ndcg.append((hits / np.log2(np.arange(TOP_K) + 2)).sum() / ideal)
    return {"precision": float(np.mean(precision)), "recall": float(np.mean(recall)),
            "ndcg": float(np.mean(ndcg))}


def make_scorers(shown, n_items, content, params):
    popularity = np.zeros(n_items)
    for items in shown.values():
        popularity[items] += 1
    V = als(list(shown.values()), n_items, params["factors"], params["reg"], params["alpha"])
    gram = V.T @ V
    cf = lambda u: V @ fold_in(V, gram, shown[u], params["reg"], params["alpha"])
    cb = lambda u: content @ content[shown[u]].mean(axis=0)
    return popularity, cf, cb


def run_evaluation(liked, n_items, content):
    """Tune on one split of the visible data, then report once on held-out likes."""
    shown, hidden = split_users(liked, SEED)
    tune_shown, tune_hidden = split_users({u: set(v.tolist()) for u, v in shown.items()}, SEED + 1)

    best = None
    for factors in (32, 64, 96):
        for reg in (10.0, 30.0, 100.0):
            for alpha in (1.0, 5.0, 15.0):
                params = {"factors": factors, "reg": reg, "alpha": alpha}
                _, cf, _ = make_scorers(tune_shown, n_items, content, params)
                ndcg = evaluate(cf, tune_shown, tune_hidden)["ndcg"]
                if best is None or ndcg > best[0]:
                    best = (ndcg, params)
    params = best[1]
    _, cf, cb = make_scorers(tune_shown, n_items, content, params)
    blend = lambda w: lambda u: w * min_max(cf(u)) + (1 - w) * min_max(cb(u))
    weights = {w: evaluate(blend(w), tune_shown, tune_hidden)["ndcg"] for w in (0.5, 0.6, 0.7, 0.8, 0.9)}
    params["cf_weight"] = max(weights, key=weights.get)

    popularity, cf, cb = make_scorers(shown, n_items, content, params)
    w = params["cf_weight"]
    results = {
        "Most popular": evaluate(lambda u: popularity, shown, hidden),
        "Content only": evaluate(cb, shown, hidden),
        "Collaborative only": evaluate(cf, shown, hidden),
        "Hybrid": evaluate(lambda u: w * min_max(cf(u)) + (1 - w) * min_max(cb(u)), shown, hidden),
    }
    return params, results, len(hidden)


# --- Main ----------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--movielens", type=Path, required=True)
    args = parser.parse_args()

    index, liked, texts = load_movielens(args.movielens)
    content, _, _ = tfidf([Counter(tokenize(t.replace("Sci-Fi", "scifi"))) for t in texts])
    params, results, n_users = run_evaluation(liked, len(index), content)
    print(f"Best settings: {params}")
    for name, r in results.items():
        print(f"{name:<20} precision@10 {r['precision']:.3f}  recall@10 {r['recall']:.3f}  NDCG@10 {r['ndcg']:.3f}")

    # Final model: train on every like
    V = als([np.array(sorted(v)) for v in liked.values()], len(index),
            params["factors"], params["reg"], params["alpha"])
    n_likes = Counter(i for items in liked.values() for i in items)

    rows = read_csv(ROOT / "ml" / "catalog.csv")
    documents = [catalog_document(r) for r in rows]
    X, vocabulary, idf = tfidf(documents)

    titles, factors = [], []
    for row in rows:
        item = index.get(row["movielens_id"])
        warm = item is not None and n_likes[item] >= MIN_RATERS
        titles.append({
            "id": row["id"], "title": row["title"], "year": int(row["year"]), "type": row["type"],
            "language": row["language"], "genres": row["genres"].split("|"),
            "description": row["description"], "poster": row["poster"],
            "likes": n_likes[item] if item is not None else 0,
        })
        factors.append([round(float(v), 5) for v in V[item]] if warm else None)

    model = {
        "params": params,
        "gram": np.round(V.T @ V, 5).tolist(),
        "factors": factors,
        "vocabulary": vocabulary,
        "idf": np.round(idf, 4).tolist(),
        "content": [[[int(j), round(float(x[j]), 4)] for j in np.nonzero(x)[0]] for x in X],
    }
    data = ROOT / "data"
    data.mkdir(exist_ok=True)
    (data / "catalog.json").write_text(json.dumps(titles, ensure_ascii=False, indent=1), encoding="utf-8")
    (data / "model.json").write_text(json.dumps(model, separators=(",", ":")), encoding="utf-8")
    (ROOT / "ml" / "evaluation.json").write_text(json.dumps(
        {"users_tested": n_users, "settings": params, "results": results}, indent=2), encoding="utf-8")
    print(f"Exported {len(titles)} titles, {sum(f is not None for f in factors)} with learned factors")


if __name__ == "__main__":
    main()
