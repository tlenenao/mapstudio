// The session of the SDK of the maps, without the application: the test drives it from its own side.
import { createAuth, randomText } from '@mapstudio/auth';
// Another file of the package, which no screen can import: it opens a map without `openMap`.
import { ask, drawn, holdsToken, move, show } from '../../../map/src/testing/show.ts';

const { authorize } = window as unknown as { authorize: (url: string) => Promise<string> };
const container = document.getElementById('map') as HTMLDivElement;
// Not in the page: the security policy refuses the attribute.
Object.assign(container.style, { width: '680px', height: '480px' });

let opened = Promise.withResolvers<void>();
const auth = createAuth(
  {
    portalUrl: 'https://portal.example/portal',
    clientId: 'mapstudio',
    redirectUri: `${location.origin}/auth/callback`,
  },
  {
    fetch,
    storage: sessionStorage,
    now: Date.now,
    // Not the seconds of the real one.
    wait: () => new Promise((resolve) => setTimeout(resolve, 20)),
    random: randomText,
    // The person signs in without leaving the page.
    navigate: (url) => {
      authorize(url)
        .then((back) => auth.init(back))
        .then(() => opened.resolve(), opened.reject);
    },
    claim: async () => true,
  },
);
const problems: string[] = [];

const session = {
  problems,
  state: () => auth.getState().status,
  async signIn() {
    opened = Promise.withResolvers();
    await auth.signIn('/');
    await opened.promise;
  },
  signOut: () => auth.signOut(),
  async start(trustedUrls = ['https://portal.example/server']) {
    // On demand, as in the application.
    const { startMaps } = await import('@mapstudio/map');
    await startMaps({
      auth,
      portalUrl: 'https://portal.example/portal',
      trustedUrls,
      ...{ assetsUrl: '/sdk/', fontsUrl: '/glyphs/' },
      onProblem: ({ message }) => problems.push(message),
    });
  },
  show: (id: string) => show(container, id),
  ...{ drawn, move, ask, holdsToken },
};
export type MapSession = typeof session;
Object.assign(window, { session });
