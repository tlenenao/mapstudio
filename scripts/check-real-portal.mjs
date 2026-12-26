// Tries what MapStudio needs from a real Portal, before or after its installation (docs/real-portal.md):
//   node --use-system-ca --env-file=.env.portal scripts/check-real-portal.mjs
// It changes nothing in the Portal. The person signs in there, in their own browser, twice. The two authorisations
// only live in the memory of this process, are never written nor shown, and are revoked at the end.
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
// These two files import nothing: the script runs without any installation.
import { isLayerAddress, isPlainAddress } from '../packages/core/src/schema/address.ts';
import { securityHeaders } from '../packages/core/src/security.ts';

// As the application: packages/auth/src/auth.ts and packages/server/src/jobs/grants.ts.
const TIMEOUT_MS = 10_000;
const SIGN_IN_MS = 10 * 60_000;
// What the application asks for: packages/auth/src/auth.ts and packages/server/src/jobs/grants.ts.
const SESSION_MINUTES = 600;
const JOB_MINUTES = 130;
// The service refuses a job under it.
const JOB_LEAST = 120;
const AIMED = '11.5';

/** What is wrong, and what to do. Neither quotes an answer of the Portal: it could hold a token. */
class Problem extends Error {
  constructor(message, advice = '', code = 0) {
    super(message);
    this.advice = advice;
    this.code = code;
  }
  /** The request may have been obeyed: nobody read the whole answer. */
  isUnsure = false;
}
const unsure = (problem) => Object.assign(problem, { isUnsure: true });
/** The Portal knows this authorisation no more, unlike a breakdown. */
const isRefusal = ({ code }) => code >= 400 && code < 500 && code !== 429;

const objectOf = (value) => (typeof value === 'object' && value !== null ? value : {});
const arrayOf = (value) => (Array.isArray(value) ? value : []);
const isLocal = ({ protocol, hostname }) =>
  protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(hostname);
/** Same rule as packages/data/src/runtime/token.ts: same origin, and same path or below. */
const isUnder = (address, bases) => {
  const url = URL.parse(address);
  if (!url || /%2f|%5c/i.test(url.pathname)) return false;
  return bases.some((base) => {
    const { origin, pathname } = new URL(base);
    return url.origin === origin && `${url.pathname}/`.startsWith(`${pathname.replace(/\/+$/, '')}/`);
  });
};

const withoutEnd = (address) => address.replace(/\/+$/, '');

/** Refuses what the service refuses: scripts/real-portal-config.test.mjs compares it with `loadConfig`. */
export function settingsOf(env) {
  const isAddress = (text) => {
    try {
      securityHeaders([text]);
      return URL.canParse(text) && !/[?#]/.test(text);
    } catch {
      return false;
    }
  };
  const need = (isRight, message, advice) => {
    if (!isRight) throw new Problem(message, advice);
  };
  const { PORTAL_URL = '', OAUTH_CLIENT_ID = '', PUBLIC_URL = '', PRINT_URL, LAYER_URL, WEB_MAP_ID } = env;
  need(
    // Stricter than the service: the token would travel in clear.
    isAddress(PORTAL_URL) && (PORTAL_URL.startsWith('https:') || isLocal(new URL(PORTAL_URL))),
    'le réglage PORTAL_URL manque ou n’est pas une adresse https',
    'donner par exemple PORTAL_URL=https://portal.example/portal : https:// et le serveur en minuscules, sans « ? », « # » ni nom de compte',
  );
  need(
    OAUTH_CLIENT_ID.trim(),
    'le réglage OAUTH_CLIENT_ID manque',
    'enregistrer l’application dans le Portal, puis copier son identifiant (jamais son secret)',
  );
  need(
    isAddress(PUBLIC_URL) &&
      new URL(PUBLIC_URL).origin === PUBLIC_URL &&
      (PUBLIC_URL.startsWith('https:') || isLocal(new URL(PUBLIC_URL))),
    'le réglage PUBLIC_URL manque, ou n’est pas écrit comme dans un navigateur',
    'donner par exemple PUBLIC_URL=https://mapstudio.example : en minuscules, sans dossier, sans « / » à la fin ni :443',
  );
  const [trusted, open] = ['TRUSTED_URLS', 'PUBLIC_URLS'].map((name) => {
    const list = env[name] ? env[name].split(',').map((one) => one.trim()) : [];
    const wrong = list.findIndex((one) => !isAddress(one));
    need(
      wrong < 0,
      `${name} : l’adresse numéro ${wrong + 1} est vide ou mal écrite`,
      'commencer chaque adresse par https://, serveur en minuscules, et mettre une seule virgule entre deux adresses, aucune à la fin',
    );
    return list;
  });
  const folder = (address) => `${withoutEnd(new URL(address).href)}/`.toLowerCase();
  for (const [name, addresses] of [
    ['PORTAL_URL', [PORTAL_URL]],
    ['TRUSTED_URLS', trusted],
  ])
    for (const one of addresses.map(folder))
      need(
        !open.map(folder).some((other) => one.startsWith(other) || other.startsWith(one)),
        `une adresse de PUBLIC_URLS est aussi sous ${name}`,
        'la garder dans une seule liste : TRUSTED_URLS si le serveur est fédéré avec le Portal, sinon PUBLIC_URLS',
      );
  need(
    !PRINT_URL || (isPlainAddress(PRINT_URL) && isUnder(PRINT_URL, trusted)),
    'PRINT_URL n’est pas une adresse https sous TRUSTED_URLS',
    'ajouter son serveur à TRUSTED_URLS s’il est à vous, ou laisser PRINT_URL vide pour prendre le service de l’organisation',
  );
  need(
    !WEB_MAP_ID || /^[0-9a-f]{32}$/i.test(WEB_MAP_ID),
    'WEB_MAP_ID n’est pas un identifiant',
    'le copier depuis l’adresse de la carte web',
  );
  return {
    ...{ portal: withoutEnd(PORTAL_URL), client: OAUTH_CLIENT_ID, app: PUBLIC_URL, trusted, open },
    ...{ layer: withoutEnd(LAYER_URL ?? ''), print: PRINT_URL, map: WEB_MAP_ID },
  };
}

const UNREACHABLE = {
  ENOTFOUND: ['ce nom de serveur est inconnu', 'vérifier l’adresse, et que ce poste est sur le bon réseau'],
  ECONNREFUSED: ['le serveur refuse la connexion', 'vérifier l’adresse et le port, puis le pare-feu'],
  TimeoutError: [
    `pas de réponse en ${TIMEOUT_MS / 1000} secondes`,
    'vérifier le réseau et le proxy de ce poste, puis recommencer',
  ],
};
function unreachable(error) {
  const code = error.cause?.code ?? error.name;
  if (/CERT|SIGNATURE|ISSUER/.test(code))
    return new Problem(
      'le certificat du serveur n’est pas reconnu',
      'relancer avec node --use-system-ca, ou donner l’autorité interne par NODE_EXTRA_CA_CERTS',
    );
  const [message, advice] = UNREACHABLE[code] ?? [`serveur injoignable (${code})`, UNREACHABLE.ENOTFOUND[1]];
  const problem = new Problem(message, advice);
  return ['ENOTFOUND', 'ECONNREFUSED'].includes(code) ? problem : unsure(problem);
}
function refusal(code) {
  if (code === 498 || code === 499)
    return new Problem(
      `le serveur ne reconnaît pas la connexion (code ${code})`,
      'vérifier que ce serveur est fédéré avec le Portal',
      code,
    );
  if (code === 401 || code === 403)
    return new Problem(
      `accès refusé (code ${code})`,
      'partager cet élément avec le compte qui fait l’essai, ou en choisir un autre',
      code,
    );
  if (code === 429) return new Problem('trop de demandes (code 429)', 'attendre une minute', code);
  if (code >= 500)
    return new Problem(
      `le serveur est en panne (code ${code})`,
      'attendre quelques minutes, puis recommencer',
      code,
    );
  return new Problem(`demande refusée (code ${code || 'non dit'})`, 'noter ce code', code);
}

/** `open` shows an address to the person, and gives the one where their browser came back. */
export async function checkRealPortal(
  env,
  { log = console.log, fetch = globalThis.fetch, open, signal = new AbortController().signal },
) {
  const counts = { ok: 0, ÉCHEC: 0, 'à savoir': 0, 'pas essayé': 0 };
  const secrets = new Set();
  // A last barrier: neither a secret, nor a character that moves the cursor of the terminal.
  const clean = (text) => {
    let shown = String(text);
    for (const secret of secrets) shown = shown.replaceAll(secret, '(retiré)');
    return shown.replace(/\p{C}/gu, ' ');
  };
  const say = (level, label, text, advice = '') => {
    counts[level]++;
    log(`${level.padEnd(10)}  ${label} : ${clean(text)}`);
    if (advice) log(`${' '.repeat(12)}Que faire : ${clean(advice)}`);
  };
  /** Null after a failure, which is told. */
  const check = async (label, work) => {
    try {
      const { text, value = true } = await work();
      say('ok', label, text);
      return value;
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof Problem)) throw error;
      say('ÉCHEC', label, error.message, error.advice);
      return null;
    }
  };
  const finish = () => {
    log(
      `\nBilan : ${Object.entries(counts)
        .map(([name, count]) => `${name} ${count}`)
        .join(', ')}.`,
    );
    if (counts['pas essayé'] > 0) log('L’essai n’est pas complet : voir les lignes « pas essayé ».');
    return counts.ÉCHEC === 0 && counts['pas essayé'] === 0;
  };

  let settings;
  try {
    settings = settingsOf(env);
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    say('ÉCHEC', 'Réglages', error.message, error.advice);
    finish();
    return false;
  }
  const { portal, client, app, trusted, open: publicUrls } = settings;
  const rest = `${portal}/sharing/rest`;

  const send = async (url, init = {}, all = signal) => {
    const response = await fetch(url, {
      ...init,
      headers: { origin: app, ...init.headers },
      // As the application: a redirection would take the token to a server that nobody chose.
      redirect: 'manual',
      signal: AbortSignal.any([all, AbortSignal.timeout(TIMEOUT_MS)]),
    }).catch((error) => {
      all.throwIfAborted();
      throw unreachable(error);
    });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new Problem(
        'le serveur renvoie vers une autre adresse',
        'écrire dans les réglages l’adresse finale, celle que montre le navigateur',
        response.status,
      );
    }
    const text = await response.text().catch((error) => {
      all.throwIfAborted();
      if (error.name === 'TimeoutError') throw unreachable(error);
      throw unsure(
        new Problem(
          'la réponse s’est arrêtée au milieu',
          'recommencer ; si cela se répète, regarder le proxy devant ce serveur',
        ),
      );
    });
    return { text, status: response.status, ok: response.ok, headers: response.headers };
  };
  /** The JSON object of ArcGIS, whose errors often come with a status of 200. */
  const ask = async (url, { token, form, query, all } = {}) => {
    const response = form
      ? await send(
          url,
          { method: 'POST', body: new URLSearchParams({ f: 'json', ...form, ...(token && { token }) }) },
          all,
        )
      : await send(
          `${url}?${new URLSearchParams({ f: 'json', ...query })}`,
          token ? { headers: { 'x-esri-authorization': `Bearer ${token}` } } : {},
          all,
        );
    let json = null;
    try {
      json = JSON.parse(response.text);
    } catch {
      // Told below.
    }
    if (response.headers.get('www-authenticate') && response.status === 401)
      throw new Problem(
        'le serveur web demande une session Windows ou un mot de passe avant ArcGIS',
        'demander à la personne qui administre le Portal une adresse sans cette protection : le service de MapStudio ne peut pas la passer',
      );
    if (json?.error) throw refusal(Number(json.error.code));
    if (typeof json !== 'object' || json === null || !response.ok)
      throw unsure(
        new Problem(
          `la réponse n’est pas celle d’ArcGIS (HTTP ${response.status})`,
          'vérifier l’adresse, dossier compris, et le proxy',
        ),
      );
    return { json, headers: response.headers };
  };
  /** Whether a page of MapStudio may read this answer. */
  const checkOrigin = (headers) => {
    const allowed = headers.get('access-control-allow-origin');
    if (allowed !== '*' && allowed !== app)
      throw new Problem(
        `les pages de ${app} n’ont pas le droit de lire ce serveur (CORS)`,
        `ajouter ${app} aux origines autorisées, dans la sécurité de l’organisation ou du serveur, puis vérifier que le proxy n’ajoute pas ses propres en-têtes`,
      );
  };
  /** What the browser asks first, for a reading whose token is in a header. */
  const checkPreflight = async (url) => {
    const { headers, ok, status } = await send(url, {
      method: 'OPTIONS',
      headers: {
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'x-esri-authorization',
      },
    });
    if (!ok)
      throw new Problem(
        `la demande OPTIONS, que le navigateur envoie d’abord, est refusée (HTTP ${status})`,
        'demander que le proxy ou le pare-feu laisse passer OPTIONS jusqu’à ArcGIS, sans connexion',
      );
    checkOrigin(headers);
    const names = (headers.get('access-control-allow-headers') ?? '').toLowerCase().split(/\s*,\s*/);
    if (!names.includes('*') && !names.includes('x-esri-authorization'))
      throw new Problem(
        'l’en-tête X-Esri-Authorization n’est pas accepté depuis une page (CORS)',
        'chercher le proxy ou le pare-feu qui répond à la place d’ArcGIS aux demandes OPTIONS',
      );
  };
  // Each authorisation: its latest refresh token.
  const held = new Map();
  // All those that may still work: a renewal can give another one without ending the former.
  const alive = new Set();
  let isLost = false;
  // An interruption does not stop these: what the Portal gives must be known, to be revoked.
  const whole = new AbortController().signal;
  const tokens = async (name, form) => {
    signal.throwIfAborted();
    const { json } = await ask(`${rest}/oauth2/token`, {
      form: { client_id: client, ...form },
      all: whole,
    }).catch((error) => {
      isLost ||= error.isUnsure;
      throw error;
    });
    for (const secret of [json.access_token, json.refresh_token]) if (secret) secrets.add(secret);
    if (json.refresh_token) {
      held.set(name, json.refresh_token);
      alive.add(json.refresh_token);
    }
    signal.throwIfAborted();
    const missing = [
      ['le jeton', json.access_token],
      ['le nom de la personne', json.username],
      ['la durée du jeton', json.expires_in > 0],
    ].flatMap(([what, has]) => (has ? [] : [what]));
    if (missing.length > 0)
      throw new Problem(
        `il manque dans la réponse du Portal : ${missing.join(', ')}`,
        'vérifier le proxy devant le Portal, et noter sa version : MapStudio ne peut pas s’y connecter ainsi',
      );
    return json;
  };
  const renew = (name) => tokens(name, { grant_type: 'refresh_token', refresh_token: held.get(name) });
  const revoke = async (token, all = signal) => {
    const form = { client_id: client, auth_token: token, token_type_hint: 'refresh_token' };
    const { json } = await ask(`${rest}/oauth2/revokeToken`, { form, all });
    if (json.success === false)
      throw new Problem(
        'le Portal répond qu’il a refusé de fermer la connexion',
        'le signaler : la déconnexion ne ferme pas la session',
      );
    alive.delete(token);
  };
  const readPerson = async (token) => (await ask(`${rest}/community/self`, { token })).json;

  async function authorise(name, path, minutes) {
    const redirectUri = app + path;
    const [state, verifier] = [0, 0].map(() => randomBytes(32).toString('base64url'));
    const address = `${rest}/oauth2/authorize?${new URLSearchParams({
      client_id: client,
      response_type: 'code',
      redirect_uri: redirectUri,
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      expiration: String(minutes),
    })}`;
    const fix = `dans le Portal, ouvrir l’élément de l’application et ajouter exactement cette adresse de redirection : ${redirectUri}`;
    // The page of the Portal says it to the person only, and never sends them back.
    const page = await send(address)
      .then(({ text }) => text)
      .catch((error) => {
        // Many Portals send to their own sign-in page.
        if (error.code >= 300 && error.code < 400) return '';
        throw error;
      });
    if (/invalid client_id/i.test(page))
      throw new Problem('le Portal ne connaît pas cette application', 'vérifier OAUTH_CLIENT_ID');
    if (/invalid redirect_uri/i.test(page)) throw new Problem('adresse de retour non enregistrée', fix);
    const back = URL.parse(await open({ name, address, redirectUri, state }));
    if (!back || back.searchParams.get('state') !== state)
      throw new Problem(
        'le retour du navigateur n’a pas été reçu',
        `recommencer ; si le Portal a montré une erreur, ${fix}`,
      );
    const code = back.searchParams.get('code');
    if (!code)
      throw new Problem('la connexion a été refusée ou annulée', 'recommencer et accepter la demande');
    secrets.add(code);
    const form = {
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    };
    const given = await tokens(name, form);
    if (!given.refresh_token)
      throw new Problem(
        'le Portal ne donne pas de jeton de rafraîchissement',
        'vérifier que l’application est enregistrée pour un navigateur, avec OAuth 2.0',
      );
    return given;
  }

  const readings = async (token, person) => {
    let organisation = {};
    await check('Version', async () => {
      organisation = (await ask(`${rest}/portals/self`, { token })).json;
      const version = organisation.enterpriseVersion ?? organisation.currentVersion;
      if (!version) throw new Problem('le Portal ne dit pas sa version', 'la noter à la main');
      return { text: `${organisation.isPortal ? 'ArcGIS Enterprise' : 'ArcGIS Online'} ${version}` };
    });
    const { enterpriseVersion } = organisation;
    if (enterpriseVersion && String(enterpriseVersion).localeCompare(AIMED, 'en', { numeric: true }) < 0)
      say(
        'à savoir',
        'Version',
        `MapStudio vise la ${AIMED} ; une version plus ancienne n’a jamais été essayée`,
      );

    const megabytes = (bytes) => `${Math.round(bytes / 2 ** 20)} Mo`;
    const { storageUsage: used, storageQuota: quota } = person;
    const parts = [];
    if (used >= 0)
      parts.push(
        `${megabytes(used)} utilisés${quota > 0 ? ` sur ${megabytes(quota)}` : ', sans limite dite'}`,
      );
    if (typeof organisation.availableCredits === 'number')
      parts.push(`${Math.floor(organisation.availableCredits)} crédits dans l’organisation`);
    say(
      'à savoir',
      'Quota du compte',
      `${parts.join(', ') || 'le Portal n’en dit rien'}. MapStudio n’enregistre rien dans le Portal`,
    );

    const lists = [portal, ...trusted];
    let layer = settings.layer;
    let map = settings.map;
    if (!map) {
      const query = { q: 'type:"Web Map"', num: '1' };
      const found = await ask(`${rest}/search`, { token, query }).catch((error) => {
        if (error instanceof Problem) return { json: {} };
        throw error;
      });
      map = arrayOf(found.json.results)
        .map(({ id }) => id)
        .find((id) => /^[0-9a-f]{32}$/i.test(id));
    }
    if (!map)
      say('pas essayé', 'Carte web', 'aucune trouvée', 'donner WEB_MAP_ID, l’identifiant d’une carte web');
    else
      await check('Carte web', async () => {
        const { json: item } = await ask(`${rest}/content/items/${map}`, { token });
        if (item.type !== 'Web Map')
          throw new Problem(`l’élément ${map} n’est pas une carte web`, 'choisir un élément « Carte web »');
        const { json: data } = await ask(`${rest}/content/items/${map}/data`, { token });
        const flat = (layers) => arrayOf(layers).flatMap((one) => [objectOf(one), ...flat(one?.layers)]);
        const layers = flat(data.operationalLayers);
        const urls = [...layers, ...flat(objectOf(data.baseMap).baseMapLayers)]
          .flatMap(({ url, styleUrl }) => [url ?? styleUrl])
          .filter((url) => URL.canParse(url));
        const outside = urls.filter((url) => !isUnder(url, [...lists, ...publicUrls]));
        if (outside.length > 0)
          say(
            'à savoir',
            'Carte web',
            `ces serveurs ne sont dans aucune liste, leurs couches ne s’afficheront pas : ${[...new Set(outside.map((url) => new URL(url).origin))].join(', ')}`,
            'les ajouter à TRUSTED_URLS (serveurs fédérés, avec le jeton) ou à PUBLIC_URLS (serveurs publics, sans jeton)',
          );
        layer ||=
          urls.find((url) => !outside.includes(url) && /\/(?:Map|Feature)Server\/\d+$/i.test(url)) ?? '';
        return { text: `${map} se lit, ${layers.length} couche(s)` };
      });

    if (!layer)
      say(
        'pas essayé',
        'Couche',
        'aucune adresse',
        'donner LAYER_URL, l’adresse d’une couche avec son numéro',
      );
    else
      await check('Couche', async () => {
        if (!isLayerAddress(layer))
          throw new Problem(
            'ce n’est pas l’adresse https d’une couche, avec son numéro à la fin',
            'écrire par exemple …/FeatureServer/0',
          );
        // Only then is the token sent, as in the application.
        const isTrusted = isUnder(layer, lists);
        if (!isTrusted && !isUnder(layer, publicUrls))
          throw new Problem(
            'le serveur de la couche n’est dans aucune liste',
            'ajouter son adresse à TRUSTED_URLS (serveur fédéré) ou à PUBLIC_URLS (serveur public)',
          );
        const given = isTrusted ? { token } : {};
        const { json, headers } = await ask(layer, { ...given, form: {} });
        checkOrigin(headers);
        const can = String(json.capabilities ?? '').split(/\s*,\s*/);
        if (!can.includes('Query'))
          throw new Problem(
            'cette couche ne permet pas les requêtes',
            'activer « Requête » (Query) sur la couche',
          );
        const hasId =
          json.objectIdField ?? arrayOf(json.fields).find(({ type }) => type === 'esriFieldTypeOID');
        if (!hasId || !(json.maxRecordCount > 0))
          throw new Problem(
            'cette couche n’a pas d’identifiant de ligne',
            'la publier de nouveau avec un champ ObjectID',
          );
        const form = { where: '1=1', returnCountOnly: 'true' };
        const { json: answer } = await ask(`${layer}/query`, { ...given, form });
        if (!Number.isInteger(answer.count))
          throw new Problem('la couche ne compte pas ses lignes', 'essayer une autre couche');
        const advanced = objectOf(json.advancedQueryCapabilities);
        const powers = [
          ['statistiques', advanced.supportsStatistics ?? json.supportsStatistics],
          ['tri', advanced.supportsOrderBy ?? json.supportsAdvancedQueries],
          ['pages', advanced.supportsPagination],
        ].map(([name, has]) => `${name} ${has ? 'oui' : 'non'}`);
        return {
          text: `se lit ${isTrusted ? 'avec' : 'sans'} jeton, ${answer.count} ligne(s), ${json.maxRecordCount} au plus par réponse ; ${powers.join(', ')}`,
        };
      });

    await check('Impression', async () => {
      const task = settings.print || objectOf(objectOf(organisation.helperServices).printTask).url;
      if (!URL.canParse(task))
        throw new Problem(
          'l’organisation n’a pas de service d’impression',
          'en déclarer un dans les services utilitaires du Portal, ou donner PRINT_URL',
        );
      if (!isPlainAddress(task) || !isUnder(task, lists))
        throw new Problem(
          `le service d’impression (${new URL(task).origin}) n’est pas une adresse https sous TRUSTED_URLS`,
          'ajouter son serveur à TRUSTED_URLS s’il est à vous, ou en choisir un autre : il reçoit le jeton de la personne',
        );
      await checkPreflight(task);
      const { json, headers } = await ask(task, { token });
      checkOrigin(headers);
      const parameter = (name) => arrayOf(json.parameters).find((one) => one?.name === name);
      const choices = (name) => arrayOf(parameter(name)?.choiceList).map(String);
      if (!parameter('Web_Map_as_JSON'))
        throw new Problem(
          'cette adresse n’est pas celle d’une impression de carte web',
          'elle doit finir par …/GPServer/ puis le nom de la tâche « Export Web Map »',
        );
      const templates = choices('Layout_Template');
      if (!templates.includes('MAP_ONLY') || !choices('Format').includes('PDF'))
        throw new Problem(
          `le modèle MAP_ONLY ou le format PDF manque (modèles : ${templates.join(', ') || 'non dits'})`,
          'les remettre dans la configuration du service d’impression',
        );
      const mode = json.executionType === 'esriExecutionTypeSynchronous' ? 'direct' : 'par travaux';
      return { text: `présente, mode ${mode}, modèles : ${templates.join(', ')}` };
    });
  };

  const run = async () => {
    const answers = await check('Portal', async () => {
      const { json } = await ask(rest);
      return { text: `répond${json.currentVersion ? `, API ${json.currentVersion}` : ''}` };
    });
    if (!answers) return say('pas essayé', 'La suite', 'le Portal ne répond pas comme prévu');
    await check('Origine', async () => {
      await checkPreflight(`${rest}/portals/self`);
      // Without a token nor a code: they may be refused. Only their headers count.
      checkOrigin((await send(`${rest}/portals/self?f=json`)).headers);
      const body = new URLSearchParams({ f: 'json', client_id: client });
      checkOrigin((await send(`${rest}/oauth2/token`, { method: 'POST', body })).headers);
      return { text: `les pages de ${app} peuvent lire le Portal` };
    });

    // Installed, the application erases the address of its own return: the page of the jobs leaves it to be copied.
    const isInstalled = await fetch(`${app}/health`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    }).then(
      ({ headers }) => headers.get('content-type')?.startsWith('application/json') ?? false,
      () => false,
    );
    const paths = [isInstalled ? '/api/jobs/return' : '/auth/callback', '/api/jobs/return'];
    const first = await check('Connexion 1 sur 2', async () => {
      const value = await authorise('first', paths[0], SESSION_MINUTES);
      return { text: `application et adresse de retour ${paths[0]} acceptées`, value };
    });
    if (!first) return say('pas essayé', 'La suite', 'il faut d’abord réussir la connexion');
    if (isInstalled)
      say(
        'pas essayé',
        'Adresse de retour /auth/callback',
        'MapStudio est déjà installé et l’efface aussitôt',
        'se connecter à MapStudio : si la bibliothèque s’ouvre, elle est bonne',
      );
    const minutes = (seconds) => (seconds > 0 ? `${Math.floor(seconds / 60)} minutes` : 'durée non dite');
    say(
      'à savoir',
      'Session du navigateur',
      `jeton d’accès : ${minutes(first.expires_in)} ; session : ${minutes(first.refresh_token_expires_in)}, ${SESSION_MINUTES} demandées`,
    );
    let person = {};
    await check('Compte', async () => {
      person = await readPerson(first.access_token);
      if (!person.username)
        throw new Problem('le Portal ne dit pas qui est connecté', 'essayer un autre compte');
      return { text: 'le Portal reconnaît la personne' };
    });
    await readings(first.access_token, person);

    const second = await check('Connexion 2 sur 2', async () => {
      const value = await authorise('second', paths[1], JOB_MINUTES);
      if (value.username !== first.username)
        throw new Problem(
          'les deux connexions ne sont pas du même compte',
          'recommencer avec un seul compte',
        );
      return { text: `application et adresse de retour ${paths[1]} acceptées`, value };
    });
    if (!second) return say('pas essayé', 'Révocation', 'il faut deux connexions du même compte');
    await check('Durée d’un travail long', async () => {
      const given = second.refresh_token_expires_in;
      if (!(given >= JOB_LEAST * 60))
        throw new Problem(
          `${JOB_MINUTES} minutes demandées, ${minutes(given)} : les travaux longs seront refusés`,
          `relever la durée maximale des jetons de l’organisation (maxTokenExpirationMinutes) à ${JOB_MINUTES} minutes au moins`,
        );
      return { text: `${minutes(given)} accordées, ${JOB_MINUTES} demandées` };
    });
    const both = await check('Deux connexions à la fois', async () => {
      const former = held.get('first');
      const fresh = await renew('first');
      await renew('second');
      const isNew = fresh.refresh_token && fresh.refresh_token !== former;
      return {
        text: `les deux se renouvellent ; jeton de rafraîchissement ${isNew ? 'changé' : 'gardé'} au passage`,
      };
    });
    if (!both) return say('pas essayé', 'Révocation', 'il faut deux connexions qui se renouvellent');
    // What signing out of the application does, while a job of the same person goes on.
    const isRevoked = await check('Révocation de la première', async () => {
      await revoke(held.get('first'));
      const isAlive = await renew('first').then(
        () => true,
        (error) => {
          if (isRefusal(error)) return false;
          throw error;
        },
      );
      if (isAlive)
        throw new Problem(
          'elle fonctionne encore après sa révocation',
          'le signaler : la déconnexion ne ferme pas la session',
        );
      return { text: 'elle ne fonctionne plus' };
    });
    if (!isRevoked)
      return say('pas essayé', 'La seconde après la révocation', 'la première n’est pas révoquée');
    await check('La seconde après la révocation', async () => {
      try {
        const { access_token: token } = await renew('second');
        await readPerson(token);
      } catch (error) {
        if (!isRefusal(error)) throw error;
        throw new Problem(
          'elle est tombée avec la première',
          'le signaler : se déconnecter de MapStudio arrêtera un travail long en cours',
        );
      }
      return { text: 'elle fonctionne toujours : un travail long survit à la déconnexion' };
    });
  };

  try {
    await run();
  } finally {
    // Even after an interruption, whose signal must not stop this.
    const ends = await Promise.allSettled([...alive].map((token) => revoke(token, whole)));
    const isLeft = ends.some(({ status }) => status === 'rejected');
    if (isLeft || isLost)
      say(
        'à savoir',
        'Fin',
        isLeft
          ? 'une connexion de cet essai n’a pas pu être fermée ; elle finira seule, en 10 heures au plus'
          : 'une réponse du Portal s’est perdue : une connexion est peut-être restée ouverte ; elle finira seule, en 10 heures au plus',
        'pour ne pas attendre, la personne qui administre le Portal peut y supprimer l’application, puis en enregistrer une autre, avec un nouvel identifiant ; ne pas le faire si MapStudio se sert déjà de celle-ci',
      );
  }
  return finish();
}

const PAGE =
  '<!doctype html><html lang="fr"><meta charset="utf-8"><title>Essai du Portal</title><p>Réponse reçue. Fermez cet onglet et revenez au terminal.</p></html>';

/** On this machine, the answer is received here. Null: the port is taken. */
async function receive({ redirectUri, state }, shown, signal) {
  const { hostname, port, pathname, origin } = new URL(redirectUri);
  const server = createServer();
  const listening = once(server, 'listening');
  server.listen(Number(port) || 80, hostname);
  try {
    await listening;
  } catch {
    return null;
  }
  try {
    shown();
    return await new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      server.on('request', (request, response) => {
        const url = URL.parse(request.url, origin);
        // Another page of the browser may call here: only the answer to this very request counts.
        const isOurs =
          request.method === 'GET' && url?.pathname === pathname && url.searchParams.get('state') === state;
        response.writeHead(isOurs ? 200 : 404, {
          'content-type': 'text/html; charset=utf-8',
          connection: 'close',
        });
        response.end(isOurs ? PAGE : '', () => isOurs && resolve(url.href));
      });
    });
  } finally {
    server.close();
  }
}

async function main() {
  const stop = new AbortController();
  // Each time: a second Ctrl+C must not cut the revocation, which has its own limit.
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(name, () => stop.abort());
  stop.signal.addEventListener('abort', () =>
    console.log('\nInterruption reçue : fermeture des connexions, 20 secondes au plus.'),
  );
  const open = async (request) => {
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(SIGN_IN_MS)]);
    const show = (then) =>
      console.log(
        `\nOuvrez cette adresse dans votre navigateur et connectez-vous :\n\n${request.address}\n\n${then}\n`,
      );
    try {
      if (isLocal(new URL(request.redirectUri))) {
        const back = await receive(
          request,
          () => show('La suite se fait seule (10 minutes au plus).'),
          signal,
        );
        if (back) return back;
      }
      show(
        `Le navigateur revient ensuite à ${request.redirectUri}. Une page d’erreur est normale.\nCopiez alors l’adresse entière de la barre du navigateur et collez-la ici (10 minutes au plus).`,
      );
      const lines = createInterface({ input: process.stdin, output: process.stdout });
      lines.on('SIGINT', () => stop.abort());
      const onClose = () => setImmediate(() => stop.abort()).unref();
      lines.on('close', onClose);
      try {
        return await new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
          // Not `question`: it would lose a line pasted along with a blank one.
          lines.on('line', (line) => {
            if (line.trim()) return resolve(line.trim());
            console.log('Rien n’a été collé. Copiez l’adresse entière de la barre du navigateur.');
            lines.prompt();
          });
          lines.setPrompt('Adresse : ');
          lines.prompt();
        });
      } finally {
        // Only ours: Node has its own, without which this question would go on listening.
        lines.off('close', onClose);
        lines.close();
      }
    } catch (error) {
      if (stop.signal.aborted || !signal.aborted) throw error;
      return '';
    }
  };
  console.log('Essai du Portal. Rien n’y est modifié ; aucun jeton n’est affiché ni gardé.\n');
  try {
    process.exitCode = (await checkRealPortal(process.env, { open, signal: stop.signal })) ? 0 : 1;
  } catch (error) {
    // Its message could quote an address or an answer.
    console.log(stop.signal.aborted ? '\nEssai interrompu.' : `\nErreur imprévue du script (${error.name}).`);
    process.exitCode = 1;
  }
}

if (import.meta.main) await main();
