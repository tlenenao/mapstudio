import type { Case, PartialAction } from './judge.ts';

// 50 requests that ask for a whole page: ten for each of the five subjects, from the plainest to the most complete.
// The fourth of each has faults of spelling; the eighth is not clear, and the right answer is to ask.
// A few start from a page that is not empty, where the wrong answer is to change that page.
//
// Written before the prompt and its examples, without reading them. To put one of them in the prompt spoils the
// measure: a test refuses it.
//
// Not judged: what the request leaves open. Most often the angle, the format or the period, whatever the model takes.
// Always judged: the subject, and the entity, null when the request names none.
//
// Left out, since the assistant cannot do it: a period that needs the date of today ("depuis janvier"), as the model
// is not told that date; two subjects on one page; an entity that is not in the catalogue.

type Create = Omit<Extract<PartialAction, { do: 'create' }>, 'do' | 'subject' | 'entity'>;
type Row = [request: string, entity: string | null, rest?: Create, page?: string] | [ask: string];

const year = (year: number) => ({ kind: 'year', year }) as const;
const months = (count: number) => ({ kind: 'last-months', count }) as const;
const last = (unit: 'month' | 'quarter' | 'year') => ({ kind: 'last-complete', unit }) as const;
const between = (from: string, to: string) => ({ kind: 'between', from, to }) as const;

const ROWS: Record<string, readonly Row[]> = {
  repairs: [
    ['Les réparations en 2025', null, { period: year(2025) }],
    ['Fais-moi une infographie sur les réparations', null],
    [
      'Je voudrais une page A4 en paysage sur les réparations de l’antenne Sud',
      'e2',
      { format: 'a4-landscape' },
    ],
    ['une infografie sur les réparatoins de 2024', null, { period: year(2024) }],
    [
      'Montre comment les réparations ont évolué sur les vingt-quatre derniers mois',
      null,
      { period: months(24), angle: 'change' },
    ],
    [
      'Un classement des antennes selon leurs réparations, sur 2023, en format carré',
      null,
      { period: year(2023), format: 'square', angle: 'ranking' },
    ],
    [
      'Portrait de l’antenne du Port : ses réparations en 2025, sur une A3 en hauteur',
      'e3',
      { period: year(2025), format: 'a3-portrait', angle: 'portrait' },
    ],
    ['Une infographie sur l’antenne'],
    [
      'Un seul grand chiffre : les réparations du dernier trimestre terminé, pour une story',
      null,
      { period: last('quarter'), format: 'story', angle: 'figure' },
    ],
    [
      'Laisse tomber cette page et recommence avec les réparations du 1er mars au 31 août 2025',
      null,
      { period: between('2025-03-01', '2025-08-31') },
      'stock',
    ],
  ],
  stock: [
    ['Une infographie sur les pièces détachées', null],
    ['Fais le point sur notre stock de pièces pour l’antenne Nord', 'e1'],
    ['Les pièces détachées, sur une diapositive', null, { format: 'slide' }],
    ['jveux un truc sur les piéces détaché, format carré', null, { format: 'square' }],
    [
      'Vue d’ensemble des pièces détachées en 2024, A4 paysage',
      null,
      { period: year(2024), format: 'a4-landscape', angle: 'overview' },
    ],
    ['Pour l’antenne des Halles, une bannière sur les pièces détachées', 'e4', { format: 'banner' }],
    [
      'Nos pièces détachées sur les douze derniers mois, en A3 portrait',
      null,
      { period: months(12), format: 'a3-portrait' },
    ],
    ['J’hésite entre une page sur les pièces détachées et une page sur les dons'],
    [
      'Crée une nouvelle page, cette fois sur les pièces détachées du dernier mois complet',
      null,
      { period: last('month') },
      'life',
    ],
    [
      'Quelle a été l’évolution des pièces détachées de l’antenne Sud en 2025 ? Il me faut une page A3 paysage',
      'e2',
      { period: year(2025), format: 'a3-landscape', angle: 'change' },
    ],
  ],
  members: [
    ['Nos adhérents en 2024', null, { period: year(2024) }],
    ['Fais une page sur les adhérents de l’antenne des Halles', 'e4'],
    ['Une story sur les adhérents', null, { format: 'story' }],
    ['infographie adhérants anntenne du port 2025', 'e3', { period: year(2025) }],
    [
      'Où en sont les adhérents sur les douze derniers mois ? Montre surtout leur évolution',
      null,
      { period: months(12), angle: 'change' },
    ],
    [
      'Prépare une diapositive qui classe les antennes par nombre d’adhérents',
      null,
      { format: 'slide', angle: 'ranking' },
    ],
    [
      'Un portrait de l’antenne Nord à travers ses adhérents, année 2025, A4 en hauteur',
      'e1',
      { period: year(2025), format: 'a4-portrait', angle: 'portrait' },
    ],
    ['Une infographie sur les gens qui viennent chez nous'],
    [
      'Je veux une autre infographie, sur les adhérents, pour le dernier trimestre complet',
      null,
      { period: last('quarter') },
      'activity',
    ],
    [
      'Les adhérents du 1er septembre 2024 au 31 août 2025, toutes antennes confondues, en carré',
      null,
      { period: between('2024-09-01', '2025-08-31'), format: 'square' },
    ],
  ],
  workshops: [
    ['Une infographie sur les ateliers de l’année 2025', null, { period: year(2025) }],
    ['Présente nos ateliers des six derniers mois', null, { period: months(6) }],
    ['Les ateliers de l’antenne du Port, en A4 paysage', 'e3', { format: 'a4-landscape' }],
    ['fait moi une page sur les atelier de lantenne nord', 'e1'],
    [
      'Une vue d’ensemble des ateliers de 2024, sur une A3 en hauteur',
      null,
      { period: year(2024), format: 'a3-portrait', angle: 'overview' },
    ],
    [
      'Quelles antennes tiennent le plus d’ateliers ? Un classement pour 2025, en bannière',
      null,
      { period: year(2025), format: 'banner', angle: 'ranking' },
    ],
    [
      'Juste un gros chiffre sur les ateliers de l’antenne Sud, format story, dernier mois terminé',
      'e2',
      { period: last('month'), format: 'story', angle: 'figure' },
    ],
    ['Fais-moi un bilan de l’année dernière'],
    ['On repart de zéro : les ateliers de 2023', null, { period: year(2023) }, 'delays'],
    [
      'Raconte l’évolution des ateliers aux Halles entre le 1er janvier 2023 et le 31 décembre 2024, sur une diapositive',
      'e4',
      { period: between('2023-01-01', '2024-12-31'), format: 'slide', angle: 'change' },
    ],
  ],
  donations: [
    ['Les dons d’objets de 2023', null, { period: year(2023) }],
    ['Montre-moi dans une infographie ce qu’on nous donne comme objets', null],
    ['Une image carrée sur les dons d’objets de l’antenne Nord', 'e1', { format: 'square' }],
    ['les don d objet sur les 3 dernier mois', null, { period: months(3) }],
    [
      'Comment les dons d’objets ont-ils changé sur les trente-six derniers mois ? Fais-en une infographie',
      null,
      { period: months(36), angle: 'change' },
    ],
    [
      'Une bannière pour le site web avec les dons d’objets de l’année dernière',
      null,
      { period: last('year'), format: 'banner' },
    ],
    [
      'Dons d’objets : classe les antennes, sur les douze derniers mois, A4 portrait',
      null,
      { period: months(12), format: 'a4-portrait', angle: 'ranking' },
    ],
    ['Il me faut une infographie pour demain'],
    [
      'Passons aux dons d’objets : nouvelle infographie pour l’antenne du Port en 2025',
      'e3',
      { period: year(2025) },
      'stock',
    ],
    [
      'Portrait de l’antenne des Halles avec ses dons d’objets, du 1er avril au 30 juin 2025, en A3 paysage',
      'e4',
      { period: between('2025-04-01', '2025-06-30'), format: 'a3-landscape', angle: 'portrait' },
    ],
  ],
};

export const CREATIONS: readonly Case[] = Object.entries(ROWS).flatMap(([subject, rows]) =>
  rows.map(([request, entity, rest, page = 'blank'], i): Case => {
    const create: PartialAction = { do: 'create', subject, entity: entity ?? null, ...rest };
    return {
      ...{ id: `${subject}-${i + 1}`, set: 'creation', page, selection: [], request },
      accept: [entity === undefined ? { kind: 'ask' } : { kind: 'act', actions: [create] }],
    };
  }),
);
