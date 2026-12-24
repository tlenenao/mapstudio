// The only place that touches the stored tokens (ADR-15). sessionStorage: one tab, gone when it closes.
// `id` names the session: a duplicated tab copies it with the rest.
type Saved = { refreshToken: string; username: string; id: string };
type Pending = { state: string; verifier: string; returnTo: string; at: number };

const SESSION = 'mapstudio.session';
const PENDING = 'mapstudio.sign-in';

export function createTokenStore(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {
  const read = <T>(key: string): T | null => {
    try {
      return JSON.parse(storage.getItem(key) ?? 'null');
    } catch {
      return null;
    }
  };
  // The storage only serves reloads: this page keeps its session when the storage is full or emptied.
  let held: Saved | null = null;
  return {
    read: () => {
      held ??= read<Saved>(SESSION);
      return held;
    },
    write: (saved: Saved) => {
      held = saved;
      try {
        storage.setItem(SESSION, JSON.stringify(saved));
      } catch {
        // The stored copy is out of date, and may be of another person: a reload must not use it.
        storage.removeItem(SESSION);
      }
    },
    clear: () => {
      held = null;
      storage.removeItem(SESSION);
    },
    writePending: (pending: Pending) => storage.setItem(PENDING, JSON.stringify(pending)),
    // Read once: an answer cannot be replayed.
    takePending: () => {
      const pending = read<Pending>(PENDING);
      storage.removeItem(PENDING);
      return pending;
    },
  };
}
