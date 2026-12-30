import { Menu } from '@mapstudio/ui';
import { type ComponentType, type ReactNode, type RefObject, useState } from 'react';
import { keepFocus } from '../focus.ts';
import type { Saving } from '../persistence/useSync.ts';
import type { Session } from '../session.ts';
import { texts } from '../texts/actions.ts';

export type ActionProps = {
  id: string;
  session: Session;
  saving: Saving;
  /** Opens the dialog of a new edition over the page, once the panel is closed. */
  onFreeze: () => void;
  onClose: () => void;
};
/** One entry for each screen. `load`: the import() of its panel, which must export it by default. */
export type Action = {
  id: string;
  label: string;
  /** The access to the infographic. Whoever opens one today owns it: nothing is hidden yet. */
  needs: 'read' | 'edit' | 'own';
  load: () => Promise<{ default: ComponentType<ActionProps> }>;
  /** Without it: always there. */
  isOffered?: (session: Session) => boolean;
};

const ACTIONS: readonly Action[] = [
  {
    ...{ id: 'versions', label: texts.versions, needs: 'read' },
    load: () => import('../versions/VersionsPanel.tsx'),
  },
  {
    ...{ id: 'editions', label: texts.editions, needs: 'read' },
    load: () => import('../editions/EditionsPanel.tsx'),
  },
  {
    ...{ id: 'atlas', label: texts.atlas, needs: 'own' },
    load: () => import('../atlas/AtlasPanel.tsx'),
    // A long job: only where the service makes them.
    isOffered: ({ jobs }) => jobs,
  },
  {
    ...{ id: 'series', label: texts.series, needs: 'own' },
    load: () => import('../series/SeriesLaunch.tsx'),
    isOffered: ({ jobs }) => jobs,
  },
  {
    ...{ id: 'model', label: texts.saveModel, needs: 'edit' },
    load: () => import('../models/SaveModel.tsx'),
  },
];

export default function ActionsMenu({
  trigger,
  isOpen,
  onOpenChange,
  onMessage,
  ...props
}: Omit<ActionProps, 'onClose'> & {
  trigger: RefObject<HTMLButtonElement | null>;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  onMessage: (text: string) => void;
}): ReactNode {
  const [Panel, setPanel] = useState<ComponentType<ActionProps> | null>(null);
  const choose = (id: string) =>
    ACTIONS.find((action) => action.id === id)
      ?.load()
      .then(
        (loaded) => setPanel(() => loaded.default),
        () => onMessage(texts.panelNotLoaded),
      );
  return (
    <>
      <Menu
        label={texts.actions}
        {...{ trigger, isOpen, onOpenChange }}
        items={ACTIONS.filter(({ isOffered }) => isOffered?.(props.session) ?? true)}
        onAction={(id) => void choose(id)}
      />
      {Panel && (
        <Panel
          {...props}
          onClose={() => {
            setPanel(null);
            // The item of the menu that opened it is gone.
            keepFocus(trigger);
          }}
        />
      )}
    </>
  );
}
