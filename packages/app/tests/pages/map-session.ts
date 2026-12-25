// The session of the SDK of the maps, without the application: the test drives it from its own side.
// Another file of the package, which no screen can import: it opens a map without `openMap`.
import { ask, drawn, holdsToken, move, show } from '../../../map/src/testing/show.ts';
import { auth, problems, signIn, start } from './person.ts';

const container = document.getElementById('map') as HTMLDivElement;
// Not in the page: the security policy refuses the attribute.
Object.assign(container.style, { width: '680px', height: '480px' });

const session = {
  ...{ problems, signIn, start },
  state: () => auth.getState().status,
  signOut: () => auth.signOut(),
  show: (id: string) => show(container, id),
  ...{ drawn, move, ask, holdsToken },
};
export type MapSession = typeof session;
Object.assign(window, { session });
