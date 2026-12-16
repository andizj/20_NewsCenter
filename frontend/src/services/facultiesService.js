import api from "./api";

// Fakultäten ändern sich nur mit der Backend-Config → einmal laden und cachen.
let cache = null;

/** Liefert [{ key, name }]; bei Fehler eine leere Liste (Formular bleibt nutzbar). */
export function getFaculties() {
  if (!cache) {
    cache = api
      .get("/faculties")
      .then((res) => res.data)
      .catch(() => {
        cache = null;
        return [];
      });
  }
  return cache;
}
