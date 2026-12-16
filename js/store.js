// Viewer profiles, saved in this browser only.
const KEY = "aa-movies-v1";
const blank = (name) => ({ name, likes: [], dislikes: [], list: [], opened: [] });

let state = { current: 0, profiles: [blank("Guest")] };
try {
  const saved = JSON.parse(localStorage.getItem(KEY));
  if (saved?.profiles?.length) state = saved;
} catch { /* storage blocked or damaged: start fresh */ }

const listeners = [];
function commit() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* storage blocked: keep in memory */ }
  listeners.forEach((fn) => fn());
}
const without = (items, id) => items.filter((x) => x !== id);

export const store = {
  get profile() { return state.profiles[state.current] || state.profiles[0]; },
  get profiles() { return state.profiles.map((p) => p.name); },
  get current() { return state.current; },
  onChange(fn) { listeners.push(fn); },

  // Press once to rate, press again to undo
  rate(id, kind) {
    const p = this.profile;
    const other = kind === "likes" ? "dislikes" : "likes";
    p[other] = without(p[other], id);
    p[kind] = p[kind].includes(id) ? without(p[kind], id) : [id, ...p[kind]];
    commit();
  },
  toggleList(id) {
    const p = this.profile;
    p.list = p.list.includes(id) ? without(p.list, id) : [id, ...p.list];
    commit();
  },
  markOpened(id) {
    const p = this.profile;
    p.opened = [id, ...without(p.opened, id)].slice(0, 20);
    commit();
  },
  addProfile(name) {
    state.profiles.push(blank(name));
    state.current = state.profiles.length - 1;
    commit();
  },
  switchTo(i) { state.current = i; commit(); },
  reset() {
    state.profiles[state.current] = blank(this.profile.name);
    commit();
  },
};
