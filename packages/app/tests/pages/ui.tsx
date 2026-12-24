import { Banner, Button, Dialog, Select, TextField, Toolbar, Tooltip } from '@mapstudio/ui';
import { type ReactNode, StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../../ui/src/tokens.css';
import '../../src/fonts.css';

const column = {
  display: 'grid',
  gap: 'var(--ms-space-5)',
  maxWidth: '40rem',
  margin: 'var(--ms-space-6) auto',
};
const row = { display: 'flex', flexWrap: 'wrap', gap: 'var(--ms-space-2)', alignItems: 'start' } as const;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2>{title}</h2>
      <div style={row}>{children}</div>
    </section>
  );
}

function Gallery() {
  const [calls, setCalls] = useState<string[]>([]);
  const [title, setTitle] = useState('Rapport annuel');
  const [tag, setTag] = useState('');
  const [period, setPeriod] = useState<'year' | 'quarter' | 'month'>('year');
  const [isOpen, setIsOpen] = useState(false);
  const call = (name: string) => () => setCalls((all) => [...all, name]);
  // For the tests: a change that does not come from the field, such as an undo.
  Object.assign(window, { setTitle });
  return (
    <main style={column}>
      <h1>Galerie</h1>
      <Section title="Boutons">
        <Button variant="primary" onPress={call('save')}>
          Enregistrer
        </Button>
        <Button onPress={call('duplicate')}>Dupliquer</Button>
        <Button variant="danger" onPress={call('delete')}>
          Supprimer
        </Button>
        <Button isDisabled onPress={call('disabled')}>
          Indisponible
        </Button>
        <Button aria-label="Réduire" onPress={call('reduce')}>
          −
        </Button>
      </Section>
      <Section title="Champs">
        <TextField
          label="Titre"
          description="Affiché en haut de la page."
          value={title}
          onChange={setTitle}
          onCommit={call('commit')}
          error={title ? null : 'Le titre est obligatoire.'}
        />
        <TextField
          label="Étiquette"
          value={tag}
          onChange={setTag}
          onCommit={() => {
            call(`add-${tag}`)();
            setTag('');
          }}
        />
        <Select
          label="Période"
          value={period}
          options={[
            { value: 'year', label: 'Année' },
            { value: 'quarter', label: 'Trimestre' },
            { value: 'month', label: 'Mois' },
          ]}
          onChange={setPeriod}
        />
      </Section>
      <Section title="Barre d’outils">
        <Toolbar label="Mise en forme">
          <Button onPress={call('bold')}>Gras</Button>
          <Button onPress={call('italic')}>Italique</Button>
          <Tooltip text="Annuler la dernière action" shortcut="Ctrl+Z">
            <Button onPress={call('undo')}>Annuler</Button>
          </Tooltip>
        </Toolbar>
      </Section>
      <Section title="Boîte de dialogue">
        <Button onPress={() => setIsOpen(true)}>Ouvrir</Button>
        <Dialog
          title="Supprimer la page ?"
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
          actions={
            <>
              <Button onPress={() => setIsOpen(false)}>Garder</Button>
              <Button variant="danger" onPress={() => setIsOpen(false)}>
                Confirmer
              </Button>
            </>
          }
        >
          Les blocs de cette page seront supprimés.
        </Dialog>
      </Section>
      <Section title="Bandeaux">
        <Banner tone="info">Une nouvelle version est disponible.</Banner>
        <Banner tone="warning" action={<Button onPress={call('retry')}>Réessayer</Button>}>
          Le portail ne répond pas.
        </Banner>
        <Banner tone="error">L’enregistrement a échoué.</Banner>
      </Section>
      <p>
        Appels : <span data-testid="calls">{calls.join(' ')}</span>
      </p>
    </main>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('No #root element');
createRoot(root).render(
  <StrictMode>
    <Gallery />
  </StrictMode>,
);
