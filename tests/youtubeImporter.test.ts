import http, { type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  buildYouTubeTimestampUrl,
  canonicalYouTubeWatchUrl,
  formatTimestamp,
  isYouTubeUrl,
  parseTimestampToSeconds,
  parseYouTubeVideoId,
  sanitizeVideoTimestampSec,
} from '../src/shared/youtube.js';
import { buildCfeTable } from '../src/shared/cfe.js';
import { formatCfeTableHtml, formatCfeTableMarkdown } from '../src/shared/export.js';
import {
  buildRecipeIngredientsFromLines,
  importRecipeFromUrl,
  parseRecipeFromHtml,
  type PinnedHttpRequest,
  type PublicDnsLookup,
} from '../src/server/urlImporter.js';
import {
  extractAssignedJsonObject,
  extractChaptersFromDescription,
  isAllowedYouTubeCaptionUrl,
  parseYouTubeCaptions,
  parseYouTubeRecipeFromHtml,
} from '../src/server/youtubeImporter.js';
import { SEED_INGREDIENTS } from '../src/server/seedData.js';
import { MiseDb } from '../src/server/db.js';
import { createApp } from '../src/server/app.js';

function buildYouTubeWatchHtml(options: {
  title: string;
  author?: string;
  description: string;
  lengthSeconds?: number;
  thumbnailUrl?: string;
  captionTracks?: Array<{ baseUrl: string; languageCode: string; kind?: string }>;
  chapters?: Array<{ title: string; startMs: number }>;
}): string {
  const playerResponse = {
    videoDetails: {
      videoId: 'dQw4w9WgXcQ',
      title: options.title,
      author: options.author ?? 'Weeknight Kitchen',
      shortDescription: options.description,
      lengthSeconds: String(options.lengthSeconds ?? 420),
      thumbnail: {
        thumbnails: options.thumbnailUrl
          ? [{ url: options.thumbnailUrl, width: 1280, height: 720 }]
          : [],
      },
    },
    ...(options.captionTracks
      ? {
          captions: {
            playerCaptionsTracklistRenderer: {
              captionTracks: options.captionTracks,
            },
          },
        }
      : {}),
  };

  const initialData = options.chapters
    ? {
        playerOverlays: {
          playerOverlayRenderer: {
            decoratedPlayerBarRenderer: {
              decoratedPlayerBarRenderer: {
                playerBar: {
                  multiMarkersPlayerBarRenderer: {
                    markersMap: [
                      {
                        key: 'DESCRIPTION_CHAPTERS',
                        value: {
                          chapters: options.chapters.map((ch) => ({
                            chapterRenderer: {
                              title: { simpleText: ch.title },
                              timeRangeStartMillis: ch.startMs,
                            },
                          })),
                        },
                      },
                    ],
                  },
                },
              },
            },
          },
        },
      }
    : {};

  return `<!doctype html>
<html>
<head>
  <title>${options.title} - YouTube</title>
  <meta property="og:title" content="${options.title}" />
</head>
<body>
  <script>var ytInitialPlayerResponse = ${JSON.stringify(playerResponse)};</script>
  <script>var ytInitialData = ${JSON.stringify(initialData)};</script>
</body>
</html>`;
}

function createLoopbackMockTransport(serverPort: number): {
  requestedUrls: string[];
  requestHttp: PinnedHttpRequest;
} {
  const requestedUrls: string[] = [];

  const requestHttp: PinnedHttpRequest = (options, callback) => {
    const hostname = String(options.hostname ?? '');
    const path = String(options.path ?? '/');
    requestedUrls.push(`${hostname}${path}`);

    return http.request(
      {
        ...options,
        port: serverPort,
        lookup: (_host, opts, cb) => {
          if (opts?.all) {
            cb(null, [{ address: '127.0.0.1', family: 4 }]);
            return;
          }
          cb(null, '127.0.0.1', 4);
        },
      },
      callback
    );
  };

  return { requestedUrls, requestHttp };
}

describe('shared YouTube URL & timestamp helpers', () => {
  it('parses watch, short, shorts, embed, and live YouTube URLs and rejects invalid or lookalike URLs', () => {
    expect(parseYouTubeVideoId('https://www.youtube.com/watch?v=abcDEF123_-')).toBe('abcDEF123_-');
    expect(parseYouTubeVideoId('https://m.youtube.com/watch?v=abcDEF123_-&t=95s')).toBe('abcDEF123_-');
    expect(parseYouTubeVideoId('https://youtu.be/abcDEF123_-?t=30')).toBe('abcDEF123_-');
    expect(parseYouTubeVideoId('https://www.youtube.com/shorts/abcDEF123_-')).toBe('abcDEF123_-');
    expect(parseYouTubeVideoId('https://www.youtube.com/embed/abcDEF123_-')).toBe('abcDEF123_-');
    expect(parseYouTubeVideoId('https://www.youtube.com/live/abcDEF123_-')).toBe('abcDEF123_-');
    expect(isYouTubeUrl('https://youtu.be/abcDEF123_-')).toBe(true);

    expect(parseYouTubeVideoId('https://evil-youtube.com/watch?v=abcDEF123_-')).toBeNull();
    expect(parseYouTubeVideoId('https://youtube.com.example.com/watch?v=abcDEF123_-')).toBeNull();
    expect(parseYouTubeVideoId('https://www.youtube.com/watch?v=too-short')).toBeNull();
    expect(parseYouTubeVideoId('javascript:alert(1)')).toBeNull();
    expect(parseYouTubeVideoId('http://127.0.0.1/watch?v=abcDEF123_-')).toBeNull();
    expect(isYouTubeUrl('https://example.com/pasta')).toBe(false);
  });

  it('builds safe canonical YouTube timestamp URLs and formats/parses mm:ss and h:mm:ss', () => {
    expect(canonicalYouTubeWatchUrl('abcDEF123_-')).toBe(
      'https://www.youtube.com/watch?v=abcDEF123_-'
    );
    expect(buildYouTubeTimestampUrl('https://youtu.be/abcDEF123_-', 85)).toBe(
      'https://www.youtube.com/watch?v=abcDEF123_-&t=85s'
    );
    expect(buildYouTubeTimestampUrl('https://www.youtube.com/shorts/abcDEF123_-', 0)).toBe(
      'https://www.youtube.com/watch?v=abcDEF123_-&t=0s'
    );
    expect(buildYouTubeTimestampUrl('https://example.com/recipe', 45)).toBeNull();
    expect(buildYouTubeTimestampUrl('https://youtu.be/abcDEF123_-', -5)).toBeNull();
    expect(buildYouTubeTimestampUrl('https://youtu.be/abcDEF123_-', Number.NaN)).toBeNull();

    expect(formatTimestamp(0)).toBe('0:00');
    expect(formatTimestamp(85)).toBe('1:25');
    expect(formatTimestamp(3665)).toBe('1:01:05');

    expect(parseTimestampToSeconds('0:45')).toBe(45);
    expect(parseTimestampToSeconds('12:30')).toBe(750);
    expect(parseTimestampToSeconds('1:05:10')).toBe(3910);
    expect(parseTimestampToSeconds('1:75')).toBeNull();
    expect(parseTimestampToSeconds('1:65:00')).toBeNull();
    expect(parseTimestampToSeconds('invalid')).toBeNull();
    expect(sanitizeVideoTimestampSec(120.9)).toBe(120);
    expect(sanitizeVideoTimestampSec(-1)).toBeUndefined();
    expect(sanitizeVideoTimestampSec(100000)).toBeUndefined();
  });
});

describe('youtubeImporter fixture parsing', () => {
  it('parses structured YouTube description with ingredients, steps, chapters, and propagates timestamps to CFE table and exports', () => {
    const html = buildYouTubeWatchHtml({
      title: '15-Minute Garlic Butter Pasta',
      author: 'Chef Test Kitchen',
      lengthSeconds: 480,
      thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg',
      description: [
        'Fast weeknight garlic butter spaghetti.',
        'Serves: 4',
        'Prep time: 5 mins',
        'Cook time: 15 mins',
        '',
        'Ingredients:',
        '- 400g spaghetti',
        '- 4 cloves garlic, finely sliced',
        '- 2 tbsp olive oil',
        '- 60g parmesan, grated',
        '',
        'Chapters:',
        '0:00 Intro',
        '0:45 Boil the spaghetti',
        '2:15 Saute garlic in olive oil',
        '4:30 Toss pasta with parmesan and serve',
        '7:10 Outro',
      ].join('\n'),
      chapters: [
        { title: 'Intro', startMs: 0 },
        { title: 'Boil the spaghetti', startMs: 45_000 },
        { title: 'Saute garlic in olive oil', startMs: 135_000 },
        { title: 'Toss pasta with parmesan and serve', startMs: 270_000 },
        { title: 'Outro', startMs: 430_000 },
      ],
    });

    const parsed = parseYouTubeRecipeFromHtml(
      html,
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      SEED_INGREDIENTS,
      buildRecipeIngredientsFromLines
    );

    expect(parsed.sourceType).toBe('youtube');
    expect(parsed.isPartialDraft).toBe(false);
    expect(parsed.importNotice).toContain('3 clickable step timestamp links');
    expect(parsed.recipe.title).toBe('15-Minute Garlic Butter Pasta');
    expect(parsed.recipe.inspiredBy).toBe('Chef Test Kitchen');
    expect(parsed.recipe.sourceUrl).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(parsed.recipe.servings).toBe(4);
    expect(parsed.recipe.prepMin).toBe(5);
    expect(parsed.recipe.cookMin).toBe(15);
    expect(parsed.recipe.ingredients).toHaveLength(4);
    expect(parsed.recipe.ingredients.map((i) => i.ingredientId)).toEqual([
      'spaghetti',
      'garlic',
      'olive-oil',
      'parmesan',
    ]);
    expect(parsed.recipe.steps).toHaveLength(3);
    expect(parsed.recipe.steps.map((s) => s.videoTimestampSec)).toEqual([45, 135, 270]);

    const cfe = buildCfeTable(parsed.recipe, 4);
    expect(cfe.rows).toHaveLength(4);
    const cellTimestamps = cfe.rows
      .flatMap((row) => Object.values(row.cells))
      .filter((cell) => cell.kind === 'step' && cell.videoTimestampSec !== undefined)
      .map((cell) => cell.videoTimestampSec);
    expect(Array.from(new Set(cellTimestamps)).sort((a, b) => a! - b!)).toEqual([45, 135, 270]);

    const exportedHtml = formatCfeTableHtml(parsed.recipe, 4, {
      safeSourceUrl: parsed.recipe.sourceUrl,
    });
    expect(exportedHtml).toContain('href="https://www.youtube.com/watch?v=dQw4w9WgXcQ&amp;t=45s"');
    expect(exportedHtml).toContain('href="https://www.youtube.com/watch?v=dQw4w9WgXcQ&amp;t=135s"');
    expect(exportedHtml).toContain('rel="noopener noreferrer"');

    const exportedMd = formatCfeTableMarkdown(parsed.recipe, 4);
    expect(exportedMd).toContain('[0:45](https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=45s)');
  });

  it('falls back cleanly with a clear notice and editable draft when a YouTube video has sparse metadata', () => {
    const html = buildYouTubeWatchHtml({
      title: 'My Secret Sunday Stew',
      author: 'Home Cook Vlog',
      description: 'Hope you enjoy this cosy recipe! Subscribe for weekly videos.\nhttps://example.com/merch',
    });

    const parsed = parseYouTubeRecipeFromHtml(
      html,
      'https://youtu.be/dQw4w9WgXcQ',
      SEED_INGREDIENTS,
      buildRecipeIngredientsFromLines
    );

    expect(parsed.isPartialDraft).toBe(true);
    expect(parsed.importNotice).toContain("didn't include structured ingredients or chapters");
    expect(parsed.recipe.title).toBe('My Secret Sunday Stew');
    expect(parsed.recipe.inspiredBy).toBe('Home Cook Vlog');
    expect(parsed.recipe.sourceUrl).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(parsed.recipe.ingredients).toEqual([]);
    expect(parsed.recipe.steps).toHaveLength(1);
    expect(parsed.recipe.steps[0]?.videoTimestampSec).toBe(0);

    const viaParseHtml = parseRecipeFromHtml(
      html,
      'https://youtu.be/dQw4w9WgXcQ',
      SEED_INGREDIENTS
    );
    expect(viaParseHtml.recipe.title).toBe('My Secret Sunday Stew');
    expect(viaParseHtml.recipe.steps).toHaveLength(1);
  });

  it('extracts balanced JSON objects containing escaped quotes and braces, and parses XML & JSON3 captions', () => {
    const html = `<script>var ytInitialPlayerResponse = {"videoDetails":{"title":"Garlic \\"Crispy\\" {Best} Pasta","shortDescription":"Line 1"}}; var other = 1;</script>`;
    const extracted = extractAssignedJsonObject(html, 'ytInitialPlayerResponse');
    expect((extracted?.videoDetails as { title?: string })?.title).toBe(
      'Garlic "Crispy" {Best} Pasta'
    );

    const xmlV1 = `<transcript><text start="12.4" dur="3.0">Boil 300g spaghetti &amp; reserve water</text><text start="65.8" dur="4.0">Saut&#233; garlic</text></transcript>`;
    expect(parseYouTubeCaptions(xmlV1)).toEqual([
      { startSec: 12, text: 'Boil 300g spaghetti & reserve water' },
      { startSec: 65, text: 'Sauté garlic' },
    ]);

    const xmlV3 = `<timedtext><body><p t="45000" d="4000"><s>Heat olive oil</s></p></body></timedtext>`;
    expect(parseYouTubeCaptions(xmlV3)).toEqual([{ startSec: 45, text: 'Heat olive oil' }]);

    const json3 = JSON.stringify({
      events: [{ tStartMs: 90_000, segs: [{ utf8: 'Simmer sauce ' }, { utf8: 'for 10 minutes' }] }],
    });
    expect(parseYouTubeCaptions(json3)).toEqual([
      { startSec: 90, text: 'Simmer sauce for 10 minutes' },
    ]);

    expect(extractChaptersFromDescription('0:00 Intro\n1:30 - Sear chicken\nSauce 3:45')).toEqual([
      { title: 'Intro', startSec: 0 },
      { title: 'Sear chicken', startSec: 90 },
      { title: 'Sauce', startSec: 225 },
    ]);
  });

  it('enforces strict caption URL origin, port, and timedtext path allowlist', () => {
    expect(
      isAllowedYouTubeCaptionUrl(
        'https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=en',
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
      )
    ).toBe(true);
    expect(
      isAllowedYouTubeCaptionUrl(
        'https://www.youtube.com:8443/api/timedtext?v=dQw4w9WgXcQ&lang=en',
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
      )
    ).toBe(false);
    expect(
      isAllowedYouTubeCaptionUrl(
        'https://www.youtube.com/account',
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
      )
    ).toBe(false);
    expect(
      isAllowedYouTubeCaptionUrl(
        'https://evil.example.com/api/timedtext',
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
      )
    ).toBe(false);
    expect(
      isAllowedYouTubeCaptionUrl(
        'http://127.0.0.1:8080/api/timedtext',
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
      )
    ).toBe(false);
    expect(
      isAllowedYouTubeCaptionUrl(
        'http://www.youtube.com/api/timedtext',
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
      )
    ).toBe(false);
  });
});

describe('importRecipeFromUrl YouTube SSRF-safe HTTP & API flows', () => {
  let upstream: Server;
  let upstreamPort: number;
  let activeHandler: (req: http.IncomingMessage, res: http.ServerResponse) => void = (_req, res) => {
    res.writeHead(404);
    res.end();
  };

  beforeAll(async () => {
    upstream = http.createServer((req, res) => activeHandler(req, res));
    await new Promise<void>((resolve) => {
      upstream.listen(0, '127.0.0.1', () => {
        upstreamPort = (upstream.address() as AddressInfo).port;
        resolve();
      });
    });
  });

  afterEach(() => {
    activeHandler = (_req, res) => {
      res.writeHead(404);
      res.end();
    };
  });

  afterAll(async () => {
    upstream.closeAllConnections();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  });

  it('enriches chapter steps with public captions and refuses off-origin or private caption URLs', async () => {
    activeHandler = (req, res) => {
      if (req.url === '/watch?v=dQw4w9WgXcQ') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(
          buildYouTubeWatchHtml({
            title: 'Crispy Skillet Chicken',
            author: 'Skillet Lab',
            description: 'Ingredients:\n500g chicken breast\n2 tbsp olive oil\n3 cloves garlic',
            thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
            chapters: [
              { title: 'Prep Chicken', startMs: 15_000 },
              { title: 'Sear in Skillet', startMs: 75_000 },
            ],
            captionTracks: [
              {
                baseUrl: `http://www.youtube.com:${upstreamPort}/api/timedtext?v=dQw4w9WgXcQ&lang=en`,
                languageCode: 'en',
              },
            ],
          })
        );
        return;
      }
      if (req.url === '/api/timedtext?v=dQw4w9WgXcQ&lang=en') {
        res.writeHead(200, { 'Content-Type': 'application/xml' });
        res.end(
          '<transcript><text start="18.0" dur="4.0">Pat chicken breast dry and mince the garlic.</text><text start="80.0" dur="5.0">Sear chicken in olive oil for 8 minutes until golden.</text></transcript>'
        );
        return;
      }
      if (req.url === '/shorts/abcDEF123_-') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(
          buildYouTubeWatchHtml({
            title: 'Untrusted Caption Test',
            description: 'Ingredients:\n200g spaghetti',
            thumbnailUrl: 'https://127.0.0.1.nip.io/evil.jpg',
            captionTracks: [
              {
                baseUrl: 'http://127.0.0.1:9999/internal-secret',
                languageCode: 'en',
              },
            ],
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    };

    const lookupDns: PublicDnsLookup = async (hostname) => {
      if (hostname === '127.0.0.1.nip.io') {
        return [{ address: '127.0.0.1', family: 4 }];
      }
      return [{ address: '198.51.100.42', family: 4 }];
    };

    const transport = createLoopbackMockTransport(upstreamPort);
    const result = await importRecipeFromUrl(
      `http://www.youtube.com:${upstreamPort}/watch?v=dQw4w9WgXcQ`,
      SEED_INGREDIENTS,
      { lookupDns, requestHttp: transport.requestHttp }
    );

    expect(result.sourceType).toBe('youtube');
    expect(result.isPartialDraft).toBe(false);
    expect(result.recipe.imageUrl).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
    expect(result.recipe.steps).toHaveLength(2);
    expect(result.recipe.steps[0]?.instruction).toContain('Pat chicken breast dry');
    expect(result.recipe.steps[0]?.videoTimestampSec).toBe(15);
    expect(result.recipe.steps[1]?.instruction).toContain('Sear chicken in olive oil for 8 minutes');
    expect(result.recipe.steps[1]?.durationMin).toBe(8);
    expect(result.recipe.steps[1]?.videoTimestampSec).toBe(75);
    expect(transport.requestedUrls).toEqual([
      'www.youtube.com/watch?v=dQw4w9WgXcQ',
      'www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=en',
    ]);

    const blockedCaptionTransport = createLoopbackMockTransport(upstreamPort);
    const shortRes = await importRecipeFromUrl(
      `http://www.youtube.com:${upstreamPort}/shorts/abcDEF123_-`,
      SEED_INGREDIENTS,
      { lookupDns, requestHttp: blockedCaptionTransport.requestHttp }
    );
    expect(shortRes.recipe.sourceUrl).toBe('https://www.youtube.com/watch?v=abcDEF123_-');
    expect(shortRes.isPartialDraft).toBe(true);
    expect(shortRes.recipe.imageUrl).toBe('https://i.ytimg.com/vi/abcDEF123_-/hqdefault.jpg');
    expect(blockedCaptionTransport.requestedUrls).toEqual(['www.youtube.com/shorts/abcDEF123_-']);
  });

  it('supports draft-only YouTube import on POST /api/recipes/import without mutating DB and prevents overwriting existing recipes on POST /api/recipes', async () => {
    activeHandler = (req, res) => {
      if (req.url === '/watch?v=dQw4w9WgXcQ') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(
          buildYouTubeWatchHtml({
            title: 'Draft Tomato Soup',
            description:
              'Ingredients:\n400g chopped tomatoes\n1 onion\n2 tbsp yuzu kosho\n200g fresh mussels\n\nChapters:\n0:30 Sweat onions\n2:00 Simmer tomatoes',
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    };

    const lookupDns: PublicDnsLookup = async () => [{ address: '203.0.113.15', family: 4 }];
    const transport = createLoopbackMockTransport(upstreamPort);

    const db = new MiseDb(':memory:');
    const app = createApp(db, { lookupDns, requestHttp: transport.requestHttp });
    let apiServer!: Server;
    await new Promise<void>((resolve) => {
      apiServer = app.listen(0, '127.0.0.1', () => resolve());
    });
    const apiPort = (apiServer.address() as AddressInfo).port;

    try {
      const initialRecipes = db.getRecipes();
      const initialCount = initialRecipes.length;
      const existingRecipe = initialRecipes[0]!;

      const draftRes = await fetch(`http://127.0.0.1:${apiPort}/api/recipes/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: `http://www.youtube.com:${upstreamPort}/watch?v=dQw4w9WgXcQ`,
          draft: true,
        }),
      });
      expect(draftRes.status).toBe(200);
      const draftPayload = (await draftRes.json()) as {
        recipe: {
          id: string;
          title: string;
          sourceUrl?: string;
          ingredients: Array<{ id: string; ingredientId: string; name: string; quantity: number; unit: string; orderIndex: number }>;
          steps: Array<{ videoTimestampSec?: number }>;
        };
        sourceType: string;
        importNotice?: string;
      };
      expect(draftPayload.sourceType).toBe('youtube');
      expect(draftPayload.recipe.title).toBe('Draft Tomato Soup');
      expect(draftPayload.recipe.steps.map((s) => s.videoTimestampSec)).toEqual([30, 120]);
      expect(db.getRecipes()).toHaveLength(initialCount);

      const novelYuzuKosho = draftPayload.recipe.ingredients.find((i) =>
        i.name.toLowerCase().includes('yuzu kosho')
      );
      const novelMussels = draftPayload.recipe.ingredients.find((i) =>
        i.name.toLowerCase().includes('mussel')
      );
      expect(novelYuzuKosho?.ingredientId).toMatch(/^custom-/);
      expect(novelMussels?.ingredientId).toMatch(/^custom-/);
      expect(db.getIngredient(novelYuzuKosho!.ingredientId)).toBeNull();
      expect(db.getIngredient(novelMussels!.ingredientId)).toBeNull();

      const overwriteRes = await fetch(`http://127.0.0.1:${apiPort}/api/recipes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: existingRecipe.id,
          title: 'Attempted Overwrite',
        }),
      });
      expect(overwriteRes.status).toBe(409);
      expect(db.getRecipe(existingRecipe.id)?.title).toBe(existingRecipe.title);

      const saveRes = await fetch(`http://127.0.0.1:${apiPort}/api/recipes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Edited Draft Tomato Soup',
          sourceUrl: draftPayload.recipe.sourceUrl,
          ingredients: draftPayload.recipe.ingredients,
          autoCreateCustomIngredients: true,
          steps: [
            {
              id: 'step-1',
              stageIndex: 0,
              stageLabel: 'Sweat',
              instruction: 'Sweat onions in oil.',
              ingredientIds: [],
              videoTimestampSec: 30,
            },
            {
              id: 'step-2',
              stageIndex: 1,
              stageLabel: 'Invalid TS',
              instruction: 'Simmer.',
              ingredientIds: [],
              videoTimestampSec: -10,
            },
          ],
        }),
      });
      expect(saveRes.status).toBe(201);
      const saved = (await saveRes.json()) as {
        id: string;
        steps: Array<{ videoTimestampSec?: number }>;
      };
      expect(saved.steps[0]?.videoTimestampSec).toBe(30);
      expect(saved.steps[1]?.videoTimestampSec).toBeUndefined();
      expect(db.getRecipes()).toHaveLength(initialCount + 1);
      expect(db.getIngredient(novelYuzuKosho!.ingredientId)?.name).toBe('yuzu kosho');
      expect(db.getIngredient(novelMussels!.ingredientId)?.allergens).toContain('shellfish');
    } finally {
      await new Promise<void>((resolve) => apiServer.close(() => resolve()));
      db.close();
    }
  });
});
