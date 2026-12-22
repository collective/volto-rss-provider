import config from '@plone/volto/registry';
import { isInternalURL } from '@plone/volto/helpers/Url/Url';

import applyConfig from './index';

vi.mock('./components/RSSFeedView', () => ({ default: () => null }));

describe('links to a feed', () => {
  beforeAll(() => {
    config.set('blocks', { initialBlocks: {} });
    config.set('views', { contentTypesViews: {}, layoutViewsNamesMapping: {} });
    config.set('settings', {
      ...config.settings,
      publicURL: 'https://www.example.org',
      apiPath: 'https://www.example.org',
      expressMiddleware: [],
      externalRoutes: [],
    });
    applyConfig(config);
  });

  it.each([
    '/rss.xml',
    '/en/news/rss.xml',
    'https://www.example.org/en/news/rss.xml',
  ])('%s is not handled by the router', (url) => {
    expect(isInternalURL(url)).toBe(false);
  });

  it.each(['/en/news', '/en/rss.xml/page', '/en/news-rss.xml'])(
    '%s is still internal',
    (url) => {
      expect(isInternalURL(url)).toBe(true);
    },
  );
});
