import express from 'express';
import http from 'http';

import config from '@plone/volto/registry';
import superagent from 'superagent';

import { getQueryStringResults } from '@plone/volto/actions/querystringsearch/querystringsearch';

import makeMiddlewares from './express-middleware';

const supportsOffset =
  getQueryStringResults('', { query: [], offset: 1 }, undefined, 1).request.data
    .b_start === 1;

// Volto 19 runs the add-on tests with Vitest: the mocked module needs a
// `default` export for `import superagent from 'superagent'`.
vi.mock('superagent', () => {
  const makeRequest = ({ body, error } = {}) => {
    const promise = error ? Promise.reject(error) : Promise.resolve({ body });
    const request = {
      sent: undefined,
      headers: {},
      accept: () => request,
      send: (payload) => {
        request.sent = payload;
        return request;
      },
      set: (key, value) => {
        request.headers[key] = value;
        return request;
      },
      then: (resolve, reject) => promise.then(resolve, reject),
      catch: (reject) => promise.catch(reject),
    };
    return request;
  };

  const superagent = { get: vi.fn(), post: vi.fn(), makeRequest };
  return { default: superagent, ...superagent };
});

const PUBLIC_URL = 'https://www.example.org';
const INTERNAL_API_PATH = 'http://backend:8080';
const API_PATH = 'http://localhost:3000';

// The middleware only runs on the server, where expandToBackendURL uses the
// internal API path. The Volto 19 test setup runs as the client
// (`__SERVER__ = false`), so switch it for this file.
let serverGlobals;
beforeAll(() => {
  serverGlobals = { client: global.__CLIENT__, server: global.__SERVER__ };
  global.__CLIENT__ = false;
  global.__SERVER__ = true;
});
afterAll(() => {
  global.__CLIENT__ = serverGlobals.client;
  global.__SERVER__ = serverGlobals.server;
});

const listing = (overrides = {}) => ({
  '@type': 'listing',
  querystring: {
    query: [
      {
        i: 'portal_type',
        o: 'plone.app.querystring.operation.selection.any',
        v: ['News Item'],
      },
    ],
    sort_on: 'effective',
    sort_order: 'descending',
    b_size: '3',
  },
  ...overrides,
});

const content = (overrides = {}) => ({
  '@type': 'Document',
  title: 'Newsroom',
  description: 'The latest news',
  effective: '2022-06-14T09:14:00+00:00',
  language: { title: 'English', token: 'en' },
  blocks: { title: { '@type': 'title' }, listing: listing() },
  blocks_layout: { items: ['title', 'listing'] },
  ...overrides,
});

const item = (overrides = {}) => ({
  title: 'First item',
  description: 'First description',
  getURL: `${PUBLIC_URL}/en/newsroom/news/first`,
  UID: 'uid-first',
  effective: '2026-11-02T10:00:00+00:00',
  Subject: ['Health'],
  listCreators: ['editor'],
  ...overrides,
});

let server;
let base;

const get = (path, headers = {}) =>
  new Promise((resolve, reject) => {
    http
      .get(`${base}${path}`, { headers }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            type: res.headers['content-type'],
            body,
          });
        });
      })
      .on('error', reject);
  });

const mockGet = (payload) => {
  superagent.get.mockImplementation(() => superagent.makeRequest(payload));
};

const mockPost = (payload) => {
  superagent.post.mockImplementation(() => superagent.makeRequest(payload));
};

beforeAll(async () => {
  config.settings = {
    ...config.settings,
    publicURL: PUBLIC_URL,
    apiPath: API_PATH,
    internalApiPath: INTERNAL_API_PATH,
    defaultPageSize: 25,
  };

  const app = express();
  app.use((req, res, next) => {
    req.universalCookies = { get: () => req.headers['x-auth-token'] };
    next();
  });
  app.use(makeMiddlewares());

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(() => new Promise((resolve) => server.close(resolve)));

beforeEach(() => {
  vi.resetAllMocks();
  config.settings.internalApiPath = INTERNAL_API_PATH;
});

describe('rss middleware', () => {
  it('serves the feed of the listing block from the API', async () => {
    mockGet({ body: content() });
    mockPost({ body: { items: [item()] } });

    const response = await get('/en/newsroom/rss.xml');

    expect(response.status).toBe(200);
    expect(response.type).toContain('application/rss+xml');
    expect(response.body).toContain('<![CDATA[Newsroom]]>');
    expect(response.body).toContain('<![CDATA[First item]]>');
    expect(response.body).toContain(
      `<link>${PUBLIC_URL}/en/newsroom/news/first</link>`,
    );
    expect(response.body).toContain(
      `<atom:link href="${PUBLIC_URL}/en/newsroom/rss.xml" rel="self"`,
    );
  });

  it('reads the parent content and the search from the API path', async () => {
    mockGet({ body: content() });
    mockPost({ body: { items: [item()] } });

    await get('/en/newsroom/rss.xml');

    expect(superagent.get.mock.calls[0][0]).toBe(
      `${INTERNAL_API_PATH}/++api++/en/newsroom`,
    );
    expect(superagent.post.mock.calls[0][0]).toBe(
      `${INTERNAL_API_PATH}/++api++/en/newsroom/@querystring-search`,
    );
  });

  it('forwards the auth token of the request', async () => {
    mockGet({ body: content() });
    mockPost({ body: { items: [item()] } });

    await get('/en/newsroom/rss.xml', { 'x-auth-token': 'secret' });

    expect(superagent.get.mock.results[0].value.headers).toEqual({
      Authorization: 'Bearer secret',
    });
    expect(superagent.post.mock.results[0].value.headers).toEqual({
      Authorization: 'Bearer secret',
    });
  });

  it('forwards the query of the listing block', async () => {
    mockGet({ body: content() });
    mockPost({ body: { items: [item()] } });

    await get('/en/newsroom/rss.xml');

    const sent = superagent.post.mock.results[0].value.sent;
    expect(sent.query).toEqual([
      {
        i: 'portal_type',
        o: 'plone.app.querystring.operation.selection.any',
        v: ['News Item'],
      },
    ]);
    expect(sent.b_size).toBe('3');
    expect(sent.metadata_fields).toBe('_all');
    expect(sent.b_start).toBe(0);
  });

  const getSearch = async (querystring) => {
    const block = listing();
    mockGet({
      body: content({
        blocks: {
          listing: {
            ...block,
            querystring: { ...block.querystring, ...querystring },
          },
        },
        blocks_layout: { items: ['listing'] },
      }),
    });
    mockPost({ body: { items: [item()] } });

    const response = await get('/en/newsroom/rss.xml');

    expect(response.status).toBe(200);
    return superagent.post.mock.results[0].value.sent;
  };

  it('reads a boolean sort order as the listing block does', async () => {
    expect((await getSearch({ sort_order: true })).sort_order).toBe(
      'descending',
    );
  });

  it('sorts by newest first when the listing block has no sort index', async () => {
    const sent = await getSearch({
      sort_on: undefined,
      sort_order: 'ascending',
    });

    expect(sent.sort_on).toBe('effective');
    expect(sent.sort_order).toBe('descending');
  });

  it('keeps the sort index of the listing block', async () => {
    const sent = await getSearch({
      sort_on: 'sortable_title',
      sort_order: 'ascending',
    });

    expect(sent.sort_on).toBe('sortable_title');
    expect(sent.sort_order).toBe('ascending');
  });

  // Volto 18 does not support `offset` in the listing block
  it.skipIf(!supportsOffset)(
    'skips the items that the listing block skips',
    async () => {
      const sent = await getSearch({ offset: 2, limit: 3 });

      expect(sent.b_start).toBe(2);
      expect(sent.limit).toBe(5);
    },
  );

  it('applies the depth of the listing block to the path', async () => {
    const sent = await getSearch({
      query: [
        {
          i: 'path',
          o: 'plone.app.querystring.operation.string.absolutePath',
          v: '/en/newsroom',
        },
      ],
      depth: 1,
    });

    expect(sent.query[0].v).toBe('/en/newsroom::1');
    expect(sent.depth).toBeUndefined();
  });

  it('searches with GET when the site is configured to do so', async () => {
    config.settings.querystringSearchGet = true;
    superagent.get
      .mockImplementationOnce(() => superagent.makeRequest({ body: content() }))
      .mockImplementationOnce(() =>
        superagent.makeRequest({ body: { items: [item()] } }),
      );

    const response = await get('/en/newsroom/rss.xml');
    config.settings.querystringSearchGet = false;

    expect(response.status).toBe(200);
    expect(response.body).toContain('<![CDATA[First item]]>');
    expect(superagent.get.mock.calls[1][0]).toContain(
      `${INTERNAL_API_PATH}/++api++/en/newsroom/@querystring-search?query=`,
    );
    expect(superagent.post).not.toHaveBeenCalled();
  });

  describe('images', () => {
    const image = (overrides = {}) => ({
      filename: 'photo.png',
      'content-type': 'image/png',
      size: 1234,
      download: '@@images/image-1600-abc.png',
      width: 1600,
      height: 900,
      scales: {
        preview: {
          download: '@@images/image-400-def.jpeg',
          width: 400,
          height: 225,
        },
      },
      ...overrides,
    });

    const getEnclosure = async (overrides) => {
      mockGet({ body: content() });
      mockPost({
        body: { items: [item(overrides), item({ title: 'Second item' })] },
      });

      const response = await get('/en/newsroom/rss.xml');

      expect(response.status).toBe(200);
      expect(response.body).toContain('<![CDATA[Second item]]>');
      return response.body.match(/<enclosure[^>]*>/)?.[0];
    };

    it('uses the preview scale', async () => {
      const enclosure = await getEnclosure({
        image_field: 'image',
        image_scales: { image: [image()] },
      });

      expect(enclosure).toContain(
        `url="${PUBLIC_URL}/en/newsroom/news/first/@@images/image-400-def.jpeg"`,
      );
      expect(enclosure).toContain('type="image/jpeg"');
    });

    it('uses the original when the image has no preview scale', async () => {
      const enclosure = await getEnclosure({
        image_field: 'image',
        image_scales: { image: [image({ scales: {} })] },
      });

      expect(enclosure).toContain(
        `url="${PUBLIC_URL}/en/newsroom/news/first/@@images/image-1600-abc.png"`,
      );
      expect(enclosure).toContain('type="image/png"');
      expect(enclosure).toContain('length="1234"');
    });

    it('uses the path of a linked image', async () => {
      const enclosure = await getEnclosure({
        image_field: 'preview_image_link',
        image_scales: {
          preview_image_link: [image({ base_path: '/en/images/photo' })],
        },
      });

      expect(enclosure).toContain(
        `url="${PUBLIC_URL}/en/images/photo/@@images/image-400-def.jpeg"`,
      );
    });

    it.each([
      ['has no scales data', { image_field: 'image', image_scales: null }],
      [
        'has an empty image',
        { image_field: 'image', image_scales: { image: [] } },
      ],
      [
        'has nothing to download',
        { image_field: 'image', image_scales: { image: [{ scales: null }] } },
      ],
    ])('serves the item without an image when it %s', async (_, overrides) => {
      expect(await getEnclosure(overrides)).toBeUndefined();
    });
  });

  it('answers 404 when the content has no listing block', async () => {
    mockGet({
      body: content({
        blocks: { title: { '@type': 'title' } },
        blocks_layout: { items: ['title'] },
      }),
    });

    const response = await get('/rss.xml');

    expect(response.status).toBe(404);
    expect(JSON.parse(response.body).error).toBe('Not Found');
    expect(superagent.post).not.toHaveBeenCalled();
  });

  it('answers 404 when the listing block has no query', async () => {
    mockGet({
      body: content({
        blocks: { listing: { '@type': 'listing', querystring: {} } },
        blocks_layout: { items: ['listing'] },
      }),
    });

    const response = await get('/en/rss.xml');

    expect(response.status).toBe(404);
    expect(superagent.post).not.toHaveBeenCalled();
  });

  it('answers 404 when the API answers with HTML instead of JSON', async () => {
    mockGet({ body: '<!doctype html><html></html>' });

    const response = await get('/en/rss.xml');

    expect(response.status).toBe(404);
    expect(superagent.post).not.toHaveBeenCalled();
  });

  it('answers 404 when the parent content does not exist', async () => {
    mockGet({ error: { response: { status: 404 } } });

    const response = await get('/en/highlights/rss.xml');

    expect(response.status).toBe(404);
  });

  it('answers 401 when the API refuses the request', async () => {
    mockGet({ error: { response: { status: 401 } } });

    const response = await get('/en/private/rss.xml');

    expect(response.status).toBe(401);
    expect(JSON.parse(response.body).error).toBe('Unauthorized');
  });

  it('answers 500 for any other API error', async () => {
    mockGet({ error: { response: { status: 400 } } });

    const response = await get('/en/broken/rss.xml');

    expect(response.status).toBe(500);
    expect(JSON.parse(response.body).error).toBe('Internal Server Error');
  });

  it('uses the listing block from the layout, not an orphan block', async () => {
    mockGet({
      body: content({
        blocks: {
          orphan: listing({ querystring: { query: [{ i: 'UID', v: ['x'] }] } }),
          listing: listing({
            querystring: {
              query: [{ i: 'portal_type', v: ['News Item'] }],
              b_size: '9',
            },
          }),
        },
        blocks_layout: { items: ['listing'] },
      }),
    });
    mockPost({ body: { items: [item()] } });

    const response = await get('/en/rss.xml');

    expect(response.status).toBe(200);
    expect(superagent.post.mock.results[0].value.sent.b_size).toBe('9');
  });

  it('finds a listing block nested in a container block', async () => {
    mockGet({
      body: content({
        blocks: {
          group: {
            '@type': 'group',
            blocks: { listing: listing() },
            blocks_layout: { items: ['listing'] },
          },
        },
        blocks_layout: { items: ['group'] },
      }),
    });
    mockPost({ body: { items: [item()] } });

    const response = await get('/en/rss.xml');

    expect(response.status).toBe(200);
    expect(superagent.post).toHaveBeenCalled();
  });

  it('serves a feed for items without description and a content without title', async () => {
    mockGet({ body: content({ title: undefined }) });
    mockPost({
      body: {
        items: [
          item({ description: undefined, Subject: undefined }),
          item({ title: undefined, getURL: undefined }),
        ],
      },
    });

    const response = await get('/en/newsroom/rss.xml');

    expect(response.status).toBe(200);
    expect(response.body).toContain('<![CDATA[Untitled RSS Feed]]>');
  });

  it('leaves out the authors by default', async () => {
    mockGet({ body: content() });
    mockPost({ body: { items: [item()] } });

    const response = await get('/en/newsroom/rss.xml');

    expect(response.status).toBe(200);
    expect(response.body).not.toContain('dc:creator>');
    expect(response.body).not.toContain('editor');
  });

  it('shows the authors when the site is configured to do so', async () => {
    config.settings.rssFeed = { showAuthors: true };
    mockGet({ body: content() });
    mockPost({
      body: {
        items: [
          item({ listCreators: ['Jane Doe', 'John Doe'] }),
          item({ title: 'No creators', listCreators: undefined }),
        ],
      },
    });

    const response = await get('/en/newsroom/rss.xml');
    config.settings.rssFeed = undefined;

    expect(response.status).toBe(200);
    expect(response.body).toContain(
      '<dc:creator><![CDATA[Jane Doe, John Doe]]></dc:creator>',
    );
    expect(response.body.match(/<dc:creator>/g)).toHaveLength(1);
  });

  it('leaves out the date of a content that has no publication date', async () => {
    mockGet({ body: content({ effective: null }) });
    mockPost({ body: { items: [] } });

    const response = await get('/en/newsroom/rss.xml');

    expect(response.status).toBe(200);
    expect(response.body).not.toContain('<pubDate>');
  });

  it('falls back to the app API path when there is no internal one', async () => {
    config.settings.internalApiPath = undefined;
    mockGet({ body: content() });
    mockPost({ body: { items: [item()] } });

    await get('/en/newsroom/rss.xml');

    expect(superagent.get.mock.calls[0][0]).toBe(
      `${API_PATH}/++api++/en/newsroom`,
    );
  });
});
