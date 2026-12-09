import { bindings, defineConfig, triggers } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'resumesite',
    compatibilityDate: '2026-11-01',
    compatibilityFlags: ['nodejs_compat'],
    entrypoint: 'worker/index.ts',
    observability: {
      enabled: true,
    },
    assets: {
      notFoundHandling: '404-page',
      runWorkerFirst: ['/api/*', '/css/*', '/js/*', '/_astro/*', '/_astro2/*'],
    },
    // Primary trigger for the daily blog draft (worker/cron/blog-dispatch.ts).
    // Keep in sync with wrangler.jsonc's `triggers.crons` (the config
    // Workers Builds' dashboard deploy still reads) and the backup cron in
    // .github/workflows/generate-blog-post.yml.
    triggers: [
      triggers.scheduled({
        schedule: '23 7 * * *',
      }),
    ],
    env: {
      DB: bindings.d1({
        name: 'contact-submissions',
        id: '7d630334-b908-4819-bd9f-2ec6ff05c4e8',
      }),
      ASSETS: bindings.assets(),
    },
  },
});
