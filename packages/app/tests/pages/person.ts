// A session of the maps without the application: the person signs in without leaving the page.
import { createAuth, randomText } from '@mapstudio/auth';

const { authorize } = window as unknown as { authorize: (url: string) => Promise<string> };
let opened = Promise.withResolvers<void>();
export const auth = createAuth(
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
    navigate: (url) => {
      authorize(url)
        .then((back) => auth.init(back))
        .then(() => opened.resolve(), opened.reject);
    },
    claim: async () => true,
  },
);
export async function signIn(): Promise<void> {
  opened = Promise.withResolvers();
  await auth.signIn('/');
  await opened.promise;
}
export const problems: string[] = [];
export const told: [code: string, layer: string | null][] = [];
export async function start(
  trustedUrls = ['https://portal.example/server'],
  publicUrls: string[] = [],
): Promise<void> {
  // On demand, as in the application.
  const { startMaps } = await import('@mapstudio/map');
  await startMaps({
    auth,
    portalUrl: 'https://portal.example/portal',
    ...{ trustedUrls, publicUrls },
    ...{ assetsUrl: '/sdk/', fontsUrl: '/glyphs/' },
    onProblem: ({ message, code, layer }) => {
      problems.push(message);
      told.push([code, layer]);
    },
  });
}
