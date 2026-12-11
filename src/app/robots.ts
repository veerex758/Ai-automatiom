import type { MetadataRoute } from 'next';

/**
 * Robots directives reduce accidental discovery of private route families.
 * They are not access control; authenticated guards and RLS remain mandatory.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: ['/','/s/'],
      disallow: [
        '/api/',
        '/auth/',
        '/dashboard',
        '/orders',
        '/products',
        '/inventory',
        '/customers',
        '/pos',
        '/whatsapp',
        '/stores',
        '/onboarding',
        '/login',
        '/signup',
        '/payments/',
        '/order-status/'
      ]
    }
  };
}
