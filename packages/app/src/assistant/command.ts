import type { Asking } from '../editor/Palette.tsx';
import { bar } from '../texts/assistant.ts';

/** What is typed in the palette, sent as it is to the assistant, with the blocks that are chosen. */
export const askingOf = (names: readonly string[], ask: (request: string) => void): Asking => ({
  about: names.length > 0 ? bar.about(names.join(', ')) : null,
  entryOf(typed) {
    const request = typed.trim();
    if (!request) return null;
    return {
      ...{ id: 'ask', label: bar.ask(request), keys: null },
      isOffered: () => true,
      run: () => ask(request),
    };
  },
});
