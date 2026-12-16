# AA Movies

A movie, web series and anime site that learns what you like and recommends what to watch next. The recommender is a machine learning model trained on 100,000 real movie ratings, and it runs entirely in the browser.

I first built this as a plain HTML, CSS and JavaScript site in college. This version adds the recommendation engine, smart search and a new design.

**Live site:** https://flourishing-taffy-452b98.netlify.app/

## What it does

- **Learns your taste.** Pick three titles you love and the home page rebuilds itself around them. Every like or dislike after that changes it again.
- **Explains its picks.** Recommendations say which of your likes they come from.
- **Understands searches** such as "funny Hindi movies", "90s thriller", "spy series" or "movies like Inception".
- **Keeps separate profiles,** so one person's likes do not affect another's.
- **Respects privacy.** There is no server or account. Likes are saved only in your browser.

The catalogue has 168 titles. Trailers open as a YouTube search.

## How the recommendations work

Two models work together:

1. **Collaborative filtering** learns from what people rate alike. I trained an implicit-feedback matrix factorisation model (ALS) on [MovieLens](https://grouplens.org/datasets/movielens/), counting ratings of 4 stars or more as likes.
2. **Content-based filtering** compares genres, keywords, language and descriptions using TF-IDF. MovieLens has very little on Indian films, web series and anime, so these titles depend on this model.

Training happens once in Python. The browser then works out a new viewer's taste from their likes by solving the same least-squares equation used in training, so no retraining or server is needed.

```
MovieLens ratings ─> ml/train.py ─> data/model.json ─> js/recommender.js ─> home page
ml/catalog.csv    ─┘                                   your likes ─┘
```

### Does it work?

I hid 20% of the likes of 579 MovieLens users and checked how many the model could find among all 9,742 movies, looking at its top 10 picks.

| Method | Precision@10 | Recall@10 | NDCG@10 |
| --- | --- | --- | --- |
| Most popular | 10.8% | 9.3% | 0.139 |
| Content only | 0.3% | 0.3% | 0.004 |
| Collaborative only | 19.2% | 19.3% | 0.266 |
| Hybrid | 19.2% | 19.6% | 0.267 |

The trained model finds about twice as many hidden likes as simply recommending the most popular movies. Adding content barely changes the score here. Its job is to cover titles that have no ratings.

**What this does not measure:** the test covers MovieLens movies only. Picks for web series, anime and most Indian films come from the content model plus a few hand-set rules, and have not been tested with real viewers.

## Run it locally

```bash
python -m http.server 8000
# open http://localhost:8000
```

Opening `index.html` directly will not work, because browsers block data files on `file://`.

Run the tests (Node 18 or newer):

```bash
npm test
```

Retrain the model after changing `ml/catalog.csv`. Download [ml-latest-small](https://grouplens.org/datasets/movielens/latest/) first:

```bash
pip install -r ml/requirements.txt
python ml/train.py --movielens path/to/ml-latest-small
```

## Project layout

```
index.html        The app
css/, js/         Design, pages, recommender and search (no frameworks)
data/             Catalogue and trained model, created by ml/train.py
ml/               Training code, catalogue source and test results
tests/            Checks for recommendations and search
movies.html, Webseries.html, Anime.html    Redirects that keep old links working
```

## Credits

- Ratings: F. Maxwell Harper and Joseph A. Konstan. 2015. The MovieLens Datasets: History and Context. ACM TiiS 5, 4: 19:1-19:19. https://doi.org/10.1145/2827872. `data/model.json` is derived from this data, whose terms do not allow commercial use without permission.
- Posters belong to their owners and load from third-party sites. When one is missing, the site draws its own.
