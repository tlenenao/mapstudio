import type { JobPlan } from '@mapstudio/core';
import { Button } from '@mapstudio/ui';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import Launch from '../../src/jobs/Launch.tsx';
import Progress from '../../src/jobs/Progress.tsx';
import { createRequest } from '../../src/persistence/api.ts';
import { createJobsClient } from '../../src/persistence/jobs.ts';
import { SignedIn } from '../../src/SignedIn.tsx';
import type { Session } from '../../src/session.ts';
import '../../../ui/src/tokens.css';

// No screen asks for a job yet: this one stands for them.
const plan: JobPlan = {
  ...{ kind: 'series', definition: '00000000-0000-4000-8000-000000000001', revision: 1, prints: [] },
  entities: [{ entity: { level: 'zone', code: 'Z1' }, name: 'Zone 1', extent: null }],
};

function Holder({ session: { auth } }: { session: Session }) {
  const [client] = useState(() => createJobsClient(createRequest({ auth, fetch, tab: 'tab' })));
  const [isOpen, setIsOpen] = useState(false);
  const [started, setStarted] = useState('');
  return (
    <>
      <Progress auth={auth} />
      <main>
        <h1>Travaux</h1>
        <Button onPress={() => setIsOpen(true)}>Demander</Button>
        <p data-testid="started">{started}</p>
      </main>
      {isOpen && (
        <Launch
          client={client}
          plan={plan}
          onStarted={(id) => {
            setStarted(id);
            setIsOpen(false);
          }}
          onClose={() => setIsOpen(false)}
        />
      )}
    </>
  );
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<SignedIn>{(session) => <Holder session={session} />}</SignedIn>);
