/** on(type, listener) returns a function that stops listening. */
export function emitter() {
  const all = new Map();
  return {
    on(type, listener) {
      if (!all.has(type)) all.set(type, new Set());
      all.get(type).add(listener);
      return () => all.get(type).delete(listener);
    },
    emit: (type, data) => [...all.get(type) ?? []].forEach((listener) => listener(data)),
  };
}
