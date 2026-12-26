// A computed document as the application wrote it in version 1, with one block of each type. Never to be updated: the
// editions keep theirs for ever. A plain object, since the types are those of the current version.
export const COMPUTED_1: Record<string, unknown> = {
  version: 1,
  title: 'Sans titre',
  language: 'fr',
  bleed: 3,
  theme: {
    ref: 'default@1',
    colors: {
      background: '#ffffff',
      surface: '#f3f5f7',
      text: '#000000',
      muted: '#525a63',
      line: '#c3cad1',
      primary: '#1f5a96',
      onPrimary: '#ffffff',
      accent: '#b4470f',
      good: '#1f7a45',
      bad: '#b3261e',
    },
    series: ['#1f5a96', '#b4470f', '#1f7a45', '#7a4fa3', '#8a6a00', '#a83268', '#1b7a85', '#5f6872'],
    fonts: {
      title: 'Source Serif 4',
      body: 'Source Sans 3',
    },
    neutrals: ['#f3f5f7', '#dde2e7', '#c3cad1', '#89939d', '#525a63', '#1b232b'],
    palettes: {
      sequential: ['#c6d4e1', '#9bb3cc', '#7193b7', '#4774a3', '#1d558e'],
      diverging: ['#8f380c', '#ad7357', '#c8ac9e', '#e5e5e6', '#a0b4c8', '#5f84ab', '#1d558e'],
    },
    strokes: {
      hairline: 0.15,
      line: 0.25,
      accent: 0.5,
    },
    radius: 0,
    space: 1,
    panel: 'none',
    titleWeight: 700,
    iconStroke: 0.08,
  },
  pages: [
    {
      format: 'a4-portrait',
      blocks: [
        {
          id: 'text-1',
          rect: {
            x: 15,
            y: 100.3125,
            width: 118,
            height: 28.125,
          },
          rotation: 0,
          alt: null,
          content: {
            kind: 'text',
            paragraphs: [
              {
                tag: 'p',
                style: {
                  family: 'Source Sans 3',
                  size: 11,
                  lineHeight: 1.4,
                  weight: 400,
                  color: '#000000',
                },
                y: 0,
                height: 3,
                lines: [
                  {
                    runs: [
                      {
                        text: 'CO',
                      },
                      {
                        text: '2',
                        bold: true,
                        italic: false,
                        position: 'sub',
                      },
                    ],
                    x: 0,
                    width: 118,
                    baseline: 1,
                    wordSpacing: 0,
                  },
                ],
                key: 'k',
              },
            ],
          },
        },
        {
          id: 'kpi-1',
          rect: {
            x: 15,
            y: 134.4375,
            width: 118,
            height: 11.0625,
          },
          rotation: 0,
          alt: 'Réparations : 20, année 2024.',
          content: {
            kind: 'drawing',
            caption: [],
            drawingRect: {
              x: 0,
              y: 0,
              width: 118,
              height: 11.0625,
            },
            drawing: {
              tag: 'svg',
              attributes: {
                viewBox: '0 0 118 11.063',
                'font-family': "'Source Sans 3'",
                'font-size': 3.57,
                fill: '#000000',
              },
              children: [
                {
                  tag: 'text',
                  attributes: {
                    x: 0,
                    y: 4.927,
                    'font-size': 5.355,
                    'font-weight': 700,
                  },
                  children: ['20'],
                },
                {
                  tag: 'text',
                  attributes: {
                    x: 0,
                    y: 9.71,
                  },
                  children: ['Réparations'],
                },
              ],
            },
          },
        },
        {
          id: 'chart-1',
          rect: {
            x: 15,
            y: 151.5,
            width: 118,
            height: 28.125,
          },
          rotation: 0,
          alt: 'Courbe. Réparations par mois, année 2024, 4 valeurs. Maximum : avril 2020, 8. Minimum : janvier 2020, 3. Total : 20.',
          content: {
            kind: 'drawing',
            caption: [
              {
                tag: 'p',
                style: {
                  family: 'Source Sans 3',
                  size: 11,
                  lineHeight: 1.4,
                  weight: 400,
                  color: '#000000',
                },
                y: 0,
                height: 20,
                lines: [
                  {
                    runs: [
                      {
                        text: 'Réparations par mois',
                      },
                    ],
                    x: 0,
                    width: 118,
                    baseline: 1,
                    wordSpacing: 0,
                  },
                ],
                key: 'k',
              },
            ],
            drawingRect: {
              x: 0,
              y: 21.940277777777776,
              width: 118,
              height: 6.184722222222224,
            },
            drawing: {
              tag: 'svg',
              attributes: {
                viewBox: '0 0 118 6.185',
                'font-family': "'Source Sans 3'",
                'font-size': 3.881,
                fill: '#000000',
              },
              children: [
                {
                  tag: 'text',
                  attributes: {
                    x: 59,
                    y: 4.334,
                    fill: '#525a63',
                    'text-anchor': 'middle',
                  },
                  children: ['Cadre trop petit pour ce graphique'],
                },
              ],
            },
          },
        },
        {
          id: 'map-1',
          rect: {
            x: 15,
            y: 185.625,
            width: 118,
            height: 45.1875,
          },
          rotation: 0,
          alt: null,
          content: {
            kind: 'drawing',
            caption: [],
            drawingRect: {
              x: 0,
              y: 0,
              width: 118,
              height: 45.1875,
            },
            drawing: {
              tag: 'svg',
              attributes: {
                viewBox: '0 0 118 45.1875',
              },
              children: [
                {
                  tag: 'rect',
                  attributes: {
                    x: 0,
                    y: 0,
                    width: 118,
                    height: 45.1875,
                    fill: '#f3f5f7',
                  },
                  children: [],
                },
                {
                  tag: 'text',
                  attributes: {
                    x: 59,
                    y: 22.59375,
                    fill: '#000000',
                    'text-anchor': 'middle',
                    'font-family': "'Source Sans 3'",
                    'font-size': 3.880555555555555,
                  },
                  children: ['carte'],
                },
              ],
            },
          },
        },
        {
          id: 'table-1',
          rect: {
            x: 15,
            y: 236.8125,
            width: 118,
            height: 28.125,
          },
          rotation: 0,
          alt: null,
          content: {
            kind: 'drawing',
            caption: [],
            drawingRect: {
              x: 0,
              y: 0,
              width: 118,
              height: 28.125,
            },
            drawing: {
              tag: 'svg',
              attributes: {
                viewBox: '0 0 118 28.125',
              },
              children: [
                {
                  tag: 'rect',
                  attributes: {
                    x: 0,
                    y: 0,
                    width: 118,
                    height: 28.125,
                    fill: '#f3f5f7',
                  },
                  children: [],
                },
                {
                  tag: 'text',
                  attributes: {
                    x: 59,
                    y: 14.0625,
                    fill: '#000000',
                    'text-anchor': 'middle',
                    'font-family': "'Source Sans 3'",
                    'font-size': 3.880555555555555,
                  },
                  children: ['tableau'],
                },
              ],
            },
          },
        },
        {
          id: 'image-1',
          rect: {
            x: 139,
            y: 100.3125,
            width: 56,
            height: 113.4375,
          },
          rotation: 0,
          alt: null,
          content: {
            kind: 'drawing',
            caption: [],
            drawingRect: {
              x: 0,
              y: 0,
              width: 56,
              height: 113.4375,
            },
            drawing: {
              tag: 'svg',
              attributes: {
                viewBox: '0 0 56 113.4375',
              },
              children: [
                {
                  tag: 'rect',
                  attributes: {
                    x: 0,
                    y: 0,
                    width: 56,
                    height: 113.4375,
                    fill: '#f3f5f7',
                  },
                  children: [],
                },
                {
                  tag: 'text',
                  attributes: {
                    x: 28,
                    y: 56.71875,
                    fill: '#000000',
                    'text-anchor': 'middle',
                    'font-family': "'Source Sans 3'",
                    'font-size': 3.880555555555555,
                  },
                  children: ['image'],
                },
              ],
            },
          },
        },
        {
          id: 'shape-1',
          rect: {
            x: 139,
            y: 219.75,
            width: 25,
            height: 45.1875,
          },
          rotation: 0,
          alt: null,
          content: {
            kind: 'shape',
            shape: 'rectangle',
            fill: '#1f5a96',
          },
        },
        {
          id: 'shape-2',
          rect: {
            x: 170,
            y: 219.75,
            width: 25,
            height: 45.1875,
          },
          rotation: 0,
          alt: null,
          content: {
            kind: 'shape',
            shape: 'line',
            fill: '#c3cad1',
          },
        },
        {
          id: 'pictogram-1',
          rect: {
            x: 0,
            y: 0,
            width: 10,
            height: 10,
          },
          rotation: -90,
          alt: null,
          content: {
            kind: 'drawing',
            caption: [],
            drawingRect: {
              x: 0,
              y: 0,
              width: 10,
              height: 10,
            },
            drawing: {
              tag: 'svg',
              attributes: {
                viewBox: '0 0 10 10',
              },
              children: [
                {
                  tag: 'rect',
                  attributes: {
                    x: 0,
                    y: 0,
                    width: 10,
                    height: 10,
                    fill: '#f3f5f7',
                  },
                  children: [],
                },
                {
                  tag: 'text',
                  attributes: {
                    x: 5,
                    y: 5,
                    fill: '#000000',
                    'text-anchor': 'middle',
                    'font-family': "'Source Sans 3'",
                    'font-size': 3.880555555555555,
                  },
                  children: ['pictogramme'],
                },
              ],
            },
          },
        },
      ],
    },
  ],
  files: [],
  metadata: {
    author: 'Zoé Exemple',
    date: '2026-01-15T09:00:00.000Z',
    revision: 1,
  },
};
