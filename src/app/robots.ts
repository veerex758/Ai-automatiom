import type { MetadataRoute } from 'next';
import { getCommerceSiteUrl } from '@/lib/site-url';

/**
 * API routes and auth callbacks are non-page endpoints and are excluded.
 * Private HTML pages publish noindex metadata, so crawlers must be able to
 * fetch the page to discover the noindex directive. Robots is not access control.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: ['/','/s/','/discover','/p/'],
      disallow: ['/api/','/auth/','/go/']
    },
    sitemap: getCommerceSiteUrl() + '/sitemap.xml'
  };
}
