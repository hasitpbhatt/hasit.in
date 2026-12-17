import { Hono } from 'hono';
import { cors } from 'hono/cors';

import { trx } from '../../../lib/db/trx-queries';
import { getTrxAuthorPage, renderTrxAuthorPageContent } from '../../../lib/trx-author-pages';
import { renderUserPage } from '../../../lib/trx-page-template';
import { resolveTrxOrigin } from '../../../lib/trx-host';
import { trxPageCanonical } from '../../../lib/trx-seo';
import type { Env } from '../../../env';

export const userPageRoutes = new Hono<{ Bindings: Env }>();

userPageRoutes.use('*', cors({
  origin: ['https://trx.hasit.in', 'https://trx2.hasit.in'],
  credentials: true,
}));

// GET /p/:slug - Render custom page
userPageRoutes.get('/:slug', async (c) => {
  const slug = c.req.param('slug');
  const origin = resolveTrxOrigin(c.req.raw);

  const page = await trx.pages.getByUrlName(c.env.DB, slug);

  if (page) {
    // The page body is admin-authored HTML and is served raw on purpose.
    const html = renderUserPage({
      title: String(page.name ?? ''),
      content: String(page.html ?? ''),
      canonical: trxPageCanonical(origin, slug),
    });

    return c.html(html);
  }

  const authorPage = getTrxAuthorPage(slug);
  if (!authorPage) return c.notFound();

  const html = renderUserPage({
    title: authorPage.title,
    content: renderTrxAuthorPageContent(authorPage),
    description: authorPage.sections[0]?.summary ?? '',
    canonical: trxPageCanonical(origin, slug),
  });

  return c.html(html);
});
