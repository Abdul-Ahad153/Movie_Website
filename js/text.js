// Text handling shared by search and the recommender.
// The rules must match tokenize() in ml/train.py.
const STOP_WORDS = new Set(("a an and are as at be by for from has have he her him his how if in into is it its " +
  "of off on one or out so that the their them then they this to up was what when who " +
  "whom whose will with while").split(" "));

export function stem(word) {
  if (word.length > 4 && word.endsWith("ies")) return word.slice(0, -3) + "y";
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

export function tokenize(text) {
  const words = text.toLowerCase().replaceAll("sci-fi", "scifi").match(/[a-z0-9]+/g) || [];
  return words.filter((w) => !STOP_WORDS.has(w)).map(stem);
}
