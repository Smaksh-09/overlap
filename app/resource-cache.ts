type Entry = { promise: Promise<unknown>; value?: unknown };

export function createResourceCache() {
  const entries = new Map<string, Entry>();
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((notify) => notify());
  return {
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
    peek<T>(path: string) {
      return entries.get(path)?.value as T | undefined;
    },
    read<T>(path: string, request: () => Promise<T>) {
      const current = entries.get(path);
      if (current) return current.promise as Promise<T>;
      const promise = Promise.resolve().then(request);
      const entry: Entry = { promise };
      entries.set(path, entry);
      void promise.then((value) => {
        if (entries.get(path) === entry) { entry.value = value; changed(); }
      }, () => {
        if (entries.get(path) === entry) entries.delete(path);
      });
      return promise;
    },
    write<T>(path: string, value: T) {
      entries.set(path, { value, promise: Promise.resolve(value) });
      changed();
    },
    invalidate(prefix: string) {
      for (const path of entries.keys()) {
        if (path === prefix || path.startsWith(prefix + "/") || path.startsWith(prefix + "?") ||
          (prefix.endsWith("/") && path.startsWith(prefix))) entries.delete(path);
      }
      changed();
    },
  };
}
