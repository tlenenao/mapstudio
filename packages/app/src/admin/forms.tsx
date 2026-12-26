import { type CatalogueKind, catalogueContentSchemas } from '@mapstudio/core';
import { Banner, Button, Dialog } from '@mapstudio/ui';
import { type ComponentType, type ReactNode, useCallback } from 'react';
import type { DataSession } from '../data/open.ts';
import { OnDemand } from '../OnDemand.tsx';
import { useAnswer } from '../SignedIn.tsx';
import { texts } from '../texts/admin.ts';
import { labels } from '../texts/admin-labels.ts';
import { texts as common } from '../texts.ts';
import { EntryForm, type FormProps } from './EntryForm.tsx';
import { reloading } from './Notice.tsx';

const SubjectForm = (props: FormProps) => (
  <EntryForm {...props} schema={catalogueContentSchemas.subject} labels={labels.subject} />
);
type DataForm = ComponentType<FormProps & { data: DataSession }>;
/** The data client is only for the trial and the fields of the layers. `load`: the same one for the life of the form. */
function WithData({ load, ...props }: FormProps & { load: () => Promise<DataForm> }): ReactNode {
  const { openData } = props.session;
  const open = useCallback(async () => ({ data: await openData(), Form: await load() }), [openData, load]);
  const answer = useAnswer(open);
  if (answer === 'waiting') return <p role="status">{common.loading}</p>;
  if (!answer.failed) return <answer.value.Form {...props} data={answer.value.data} />;
  return (
    <Banner tone="error" action={reloading}>
      {common.session.unavailable}
    </Banner>
  );
}
// Apart: nobody opens both at once.
const indicatorForm = async () => (await import('./IndicatorCheck.tsx')).IndicatorForm;
const policyForm = async () => (await import('./PoliciesTab.tsx')).PolicyForm;

const loadSkinForm = () => import('../themes/SkinForm.tsx');
const SkinPanel = (props: FormProps) => (
  <OnDemand load={loadSkinForm} notLoaded={texts.form.notLoaded}>
    {({ default: SkinForm }) => <SkinForm {...props} />}
  </OnDemand>
);

/** That of each tab. This module loads on demand: `Admin` only shows the lists at first. */
export const FORMS: Partial<Record<CatalogueKind, ComponentType<FormProps>>> = {
  subject: SubjectForm,
  skin: SkinPanel,
  indicator: (props) => <WithData {...props} load={indicatorForm} />,
  'layer-policy': (props) => <WithData {...props} load={policyForm} />,
};

export const LeaveDialog = ({
  isOpen,
  onStay,
  onLeave,
}: {
  isOpen: boolean;
  onStay: () => void;
  onLeave: () => void;
}): ReactNode => (
  <Dialog
    title={texts.leave.title}
    isOpen={isOpen}
    onClose={onStay}
    actions={
      <>
        <Button onPress={onStay}>{texts.leave.stay}</Button>
        <Button variant="danger" onPress={onLeave}>
          {texts.leave.leave}
        </Button>
      </>
    }
  >
    {texts.leave.text}
  </Dialog>
);
