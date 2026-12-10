# Blog (Cloudflare Pages)

This is a static export of `blog.hasit.in`, built directly from the WordPress
WXR export at `data/wordpress-export.xml`. It has no runtime, database, or
dependency on the monorepo Worker and can be deployed as a separate Cloudflare
Pages project.

## Build and preview

From this directory:

```sh
npm run build
npx wrangler pages dev dist
```

Build output is `apps/blog/dist`. This is an independent Cloudflare Pages
project; it does not use or deploy the root monorepo Worker. To connect the
repository to the Pages project, set:

- **Root directory:** `apps/blog`
- **Build command:** `npm run build`
- **Build output directory:** `dist`

The Pages project is `blog-hasit-in`, with production URL
https://blog-hasit-in.pages.dev. `apps/blog/wrangler.toml` configures the Pages
build output for deployments run from this directory. The root `wrangler.toml`
belongs to the monorepo Worker and must not be used for this project's deploy.

`blog.hasit.in` is the production hostname for this Pages project and currently
serves the static blog. For DNS or custom-domain changes, verify the Pages
custom-domain status and the `blog` DNS record in Cloudflare. Do not point the
hostname at the monorepo Worker or the retired WordPress origin.

The home page is intentionally paginated (10 posts per page) rather than
rendering every post excerpt in one long page. Older/newer links use static
routes under `/page/2/`, `/page/3/`, etc.

For a manual deployment from this directory:

```sh
npm run build
npx wrangler pages deploy dist --project-name blog-hasit-in --branch main --config wrangler.toml
```

Always run the command from `apps/blog`, so this Pages-specific config is used
instead of the monorepo Worker config.

## Backup/media note

The WXR export contains published posts and pages, but the accompanying
`wp-content/uploads` folder in the provided file backup is empty. Image URLs
inside post content therefore still point at the old WordPress VPS. To make the
migration fully independent, obtain/copy the original media files into this
project and rewrite those URLs before retiring the VPS. Do not copy WordPress
core, plugin/theme caches, configuration, or database credentials into Pages.
