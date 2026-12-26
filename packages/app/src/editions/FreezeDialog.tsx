import { TextField } from '@mapstudio/ui';
import { type ComponentProps, type ReactNode, useRef, useState } from 'react';
import type { DataSession } from '../data/open.ts';
import ExportDialog from '../export/ExportDialog.tsx';
import { ApiFailure, createRequest } from '../persistence/api.ts';
import { createEditions, Unsure } from '../persistence/editions.ts';
import { figuresOf, nameFor } from '../refresh/run.ts';
import { editionsTexts as say } from '../texts/editions.ts';

// As in `freezeRequestSchema`.
const MAX_NAME = 120;
export type Freezer = { id: string; auth: DataSession['auth']; timeZone: string };
export type FreezeDialogProps = ComponentProps<typeof ExportDialog> & {
  freezer: Freezer | undefined;
  /** Said outside: the dialog is closed. */
  onFrozen: (text: string) => void;
};

/** The export dialog, with the same checks: what comes out is kept by the service, with its figures. */
export default function FreezeDialog({ freezer, onFrozen, ...props }: FreezeDialogProps): ReactNode {
  const { id, auth, timeZone } = freezer as Freezer;
  // One for all the tries: it knows what an unsure one may have made.
  const [editions] = useState(() => createEditions(createRequest({ auth, fetch, tab: crypto.randomUUID() })));
  const [name, setName] = useState(() => {
    const { definition, results } = props.composition;
    return nameFor(figuresOf(definition, results ?? new Map()), new Date(), timeZone);
  });
  const given = name.trim();
  const said = useRef<(name: string, hasFile: boolean) => string>(say.frozen);
  const frozen = useRef('');
  return (
    <ExportDialog
      {...props}
      freezing={{
        title: say.freeze,
        start: say.start,
        running: say.running,
        children: (
          <>
            <p>{say.help}</p>
            <TextField label={say.name} value={name} onChange={setName} />
            <p>{say.seen}</p>
          </>
        ),
        refusal: () => (given && given.length <= MAX_NAME ? '' : say.noName),
        make: async ({ document, prints }, sent, signal) => {
          // Those of the pages that are sent, not of what came meanwhile.
          const results = figuresOf(sent.definition, sent.results ?? new Map());
          const made = await editions.freeze(
            id,
            { name: given, document, results, ...(prints && { prints }) },
            signal,
          );
          // That of a first try, if its answer was lost.
          frozen.current = made.edition.name;
          said.current = made.isKnown ? say.known : say.frozen;
          const file = signal.aborted ? null : await editions.pdf(made.edition);
          return { file, warnings: made.warnings };
        },
        failureOf: (error) =>
          error instanceof Unsure
            ? say.unsure
            : error instanceof ApiFailure && error.code === 'storage-quota'
              ? say.storage
              : null,
        onMade: (warnings, hasFile) => {
          onFrozen([said.current(frozen.current, hasFile), ...warnings].join(' '));
          props.onClose();
        },
      }}
    />
  );
}
