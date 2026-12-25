import { type CatalogueKind, catalogueContentSchemas } from '@mapstudio/core';
import { Banner, Button, Dialog } from '@mapstudio/ui';
import type { ComponentType, ReactNode } from 'react';
import { OnDemand } from '../OnDemand.tsx';
import { useAnswer } from '../SignedIn.tsx';
import { texts } from '../texts/admin.ts';
import { labels } from '../texts/admin-labels.ts';
import { texts as common } from '../texts.ts';
import { EntryForm, type FormProps } from './EntryForm.tsx';
import { IndicatorForm } from './IndicatorCheck.tsx';
import { reloading } from './Notice.tsx';

const SubjectForm = (props: FormProps) => (
  <EntryForm {...props} schema={catalogueContentSchemas.subject} labels={labels.subject} />
);
/** The data client is only for the trial and the fields of the layers. */
function IndicatorPanel(props: FormProps): ReactNode {
  const data = useAnswer(props.session.openData);
  if (data === 'waiting') return <p role="status">{common.loading}</p>;
  if (!data.failed) return <IndicatorForm {...props} data={data.value} />;
  return (
    <Banner tone="error" action={reloading}>
      {common.session.unavailable}
    </Banner>
  );
}

const loadSkinForm = () => import('../themes/SkinForm.tsx');
const SkinPanel = (props: FormProps) => (
  <OnDemand load={loadSkinForm} notLoaded={texts.form.notLoaded}>
    {({ default: SkinForm }) => <SkinForm {...props} />}
  </OnDemand>
);

/** That of each tab. This module loads on demand: `Admin` only shows the lists at first. */
export const FORMS: Partial<Record<CatalogueKind, ComponentType<FormProps>>> = {
  subject: SubjectForm,
  indicator: IndicatorPanel,
  skin: SkinPanel,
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
