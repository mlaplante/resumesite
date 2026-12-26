# Michael LaPlante - Personal Portfolio & Resume Website

[![Deploy Status](https://github.com/mlaplante/resumesite/actions/workflows/purge-cloudflare-cache.yml/badge.svg?branch=master)](https://github.com/mlaplante/resumesite/actions/workflows/purge-cloudflare-cache.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/mlaplante/resumesite/badge)](https://scorecard.dev/viewer/?uri=github.com/mlaplante/resumesite)

A modern, fully Astro-powered personal portfolio and security consulting website for Michael LaPlante. The entire site (portfolio + blog) is built as a single Astro 7 project, served from Cloudflare Workers with a D1-backed contact form, Turnstile bot challenge, and ForwardEmail delivery. Blog drafts are AI-assisted via Anthropic Claude / Google Gemini / GitHub Models, gated behind human review.

**Live Site:** [michaellaplante.com](https://michaellaplante.com)

## Features

- **Unified Astro Build**: Entire site (portfolio + blog) built as a single Astro 7 project
- **Cloudflare Workers Runtime**: Static assets + a Worker that handles `/api/contact` (D1 storage, Turnstile, ForwardEmail)
- **Responsive Design**: Works seamlessly across desktop, tablet, and mobile
- **Blog with Taxonomy**: Category, tag, and multi-part **series** pages, RSS + JSON feeds, related posts, per-post author bio, desktop + mobile tables of contents, in-page reading progress
- **Dark Mode with Manual Toggle**: A site-wide toggle (blog nav + portfolio) backed by `public/js/theme.js` — explicit choice persists in `localStorage`, otherwise the OS preference is followed live; code blocks switch to the Shiki dark theme
- **Full-Archive Blog Search**: Client-side search over a build-time JSON index (`/blog/search.json`) covering every post, not just the current page
- **Hunt Library**: `/hunts` collects every KQL and SPL query from the published posts, with search and filters by language, log source, and topic. It is extracted from the post Markdown at build time (`src/utils/hunts.ts`), so a new post's queries appear with no extra step
- **Printable + Downloadable Résumé**: `/resume` renders a print-optimized résumé, and `/resume.pdf` is a true PDF generated at build time (pdfkit + the site's own Poppins fonts) — both driven by a single shared data module (`src/data/resume.ts`) that also powers the homepage experience/skills/certifications sections, so neither can drift from the site
- **Consulting Services Page**: `/services` lays out the consulting offerings, engagement process, and a `ProfessionalService` structured-data block for the security-consulting side of the business
- **Uses Page**: `/uses` catalogs the hardware, software, and tools used day to day
- **Book-a-Call Scheduling**: Cal.com inline embed on `/services` (handle configured via `CAL_LINK` in `src/config.ts`; set it to `''` to hide all booking UI), with a CSP-compliant external bootstrap script, dark-mode-aware theming, and link-out fallbacks
- **AI-Assisted Drafts**: Anthropic / Gemini / GitHub Models integrations for generating blog post drafts
- **Automated Publishing**: GitHub Actions workflows to draft, promote, and deploy posts
- **Performance Optimized**: Self-hosted assets, immutable cache headers for hashed bundles, CSS-only effects
- **Security Hardened**: CSP, HSTS, X-Frame-Options, and Permissions-Policy headers served via the Cloudflare `_headers` file; RFC 9116 `/.well-known/security.txt`; privacy policy at `/privacy`
- **SEO**: Auto-generated sitemap, canonical URLs, structured data (Person, WebSite, ProfessionalService, BlogPosting, BreadcrumbList), RSS + JSON feeds, llms.txt + llms-full.txt
- **Analytics**: Umami self-hosted analytics + Cloudflare Insights

## Technology Stack

| Layer        | Technologies |
|--------------|--------------|
| **Framework**| Astro 7, HTML5, CSS3, TypeScript |
| **Content**  | Markdown content collections with Zod-validated schemas |
| **Styling**  | Scoped Astro styles, Bootstrap (self-hosted, PurgeCSS-trimmed), Linea & Ionicons |
| **Runtime**  | Cloudflare Workers + D1 (`/api/contact` form backend) |
| **Hosting**  | Cloudflare (static assets + Worker via `cf deploy`) |
| **CDN**      | Cloudflare |
| **Captcha**  | Cloudflare Turnstile |
| **Email**    | ForwardEmail.net API |
| **CI/CD**    | GitHub Actions (blog drafts, publishing, cache purge) |
| **AI**       | Anthropic Claude API / Google Gemini / GitHub Models |
| **Node**     | Node.js 22+ |

## Project Structure

```
resumesite/
├── blog-src/                       # Astro project (entire site)
│   ├── astro.config.mjs            # Astro configuration
│   ├── package.json                # Site dependencies
│   ├── scripts/
│   │   ├── purge-css.mjs           # Post-build PurgeCSS pass on Bootstrap
│   │   └── inline-critical.mjs     # Inlines /css/* + theme.js into each page (CSP hash)
│   ├── public/
│   │   ├── _headers                # Cloudflare response headers (CSP/HSTS/cache)
│   │   ├── css/                    # Portfolio stylesheets
│   │   ├── js/                     # Portfolio JavaScript
│   │   └── fonts/                  # Icon and custom fonts
│   └── src/
│       ├── components/
│       │   ├── AuthorBio.astro     # Per-post author bio card
│       │   ├── BaseHead.astro      # Shared <head> meta/OG/canonical/favicons
│       │   └── NewsletterSignup.astro
│       ├── content/
│       │   ├── posts/              # Published blog posts (Markdown)
│       │   └── drafts/             # Draft posts (not built)
│       ├── content.config.ts       # Content collection schema (Zod)
│       ├── config.ts               # Site/author/feed constants + CAL_LINK booking handle
│       ├── data/
│       │   └── resume.ts           # Single source of truth for résumé + homepage data
│       ├── layouts/
│       │   ├── SiteLayout.astro    # Shared layout for main pages
│       │   └── BlogLayout.astro    # Blog post layout
│       ├── pages/                  # Astro routes
│       ├── styles/blog.css         # Blog-specific styles
│       └── utils/
│           ├── readTime.ts         # Word count / reading time
│           ├── format.ts           # Shared date formatting
│           ├── hunts.ts            # Extracts KQL/SPL queries from post Markdown (/hunts)
│           ├── huntSearch.ts       # Search + filter logic for /hunts
│           ├── posts.ts            # Shared post sorting / querying helpers
│           ├── schema.ts           # JSON-LD helpers (incl. safe </script> escaping)
│           ├── slug.ts             # URL-safe slugify shared with the draft scripts
│           └── resumePdf.ts        # Build-time /resume.pdf renderer (pdfkit)
├── worker/                         # Cloudflare Worker for /api/contact
│   ├── index.ts                    # Router
│   ├── api/contact.ts              # Contact form handler (D1 + Turnstile + ForwardEmail)
│   ├── api/health.ts               # Yes/no check of the form's setup, for uptime monitors
│   └── schema.sql                  # D1 table + indexes
├── scripts/                        # AI blog draft generators
│   ├── lib/blog-post.js            # Shared mode/dedupe/frontmatter logic
│   ├── check-claims.js             # Lists a draft's doubtful claims, looks them up with --fix
│   ├── apply-claims.js             # Applies the corrections and writes the PR comment
│   ├── push-corrections.sh         # Pushes them to the draft's PR, if it is still unpublished
│   ├── dispatch-draft-checks.sh    # Starts CI on a branch pushed by a workflow
│   ├── lib/news.js                 # Security-news RSS/Atom feeds for topic grounding
│   ├── lib/anthropic.js            # Claude client (Opus 5.6 -> Sonnet 5.5)
│   ├── lib/provider-chain.js       # Ordered provider fallback
│   ├── generate-post-chain.js      # Daily workflow: Claude, then Gemini
│   ├── generate-post.js            # Anthropic Claude (manual)
│   ├── generate-post-gemini.js     # Google Gemini
│   ├── generate-post-gh-models.js  # GitHub Models
│   ├── check-hunt-labels.js        # CI: warns about untagged queries in new posts
│   └── backfill-updated.js         # Adds `updated:` frontmatter from git history
├── tests/
│   ├── worker/contact.test.ts      # Contact-handler integration tests (Workers runtime)
│   └── lib/                        # Node unit tests (blog-post lib, resume PDF)
├── githooks/pre-commit             # Optional gitleaks secret scan (git config core.hooksPath githooks)
├── docs/archive/                   # Historical design/plan documents
├── vitest.config.ts                # Two-project test config (worker + lib)
├── wrangler.jsonc                  # Cloudflare Worker config (D1 binding, assets) — kept as a mirror for
│                                    #   Workers Builds' dashboard deploy until that switches to `cf deploy`
├── cloudflare.config.ts            # Same config for the `cf` CLI (`cf dev` / `cf deploy`)
├── wrangler.config.ts              # Wrangler-bundler build settings (assets directory) for `cf`
├── _typos.toml                     # Spell-check exceptions for the typos workflow
├── package.json                    # Root npm scripts (delegates to blog-src/)
└── .github/workflows/
    ├── ci.yml                      # Tests, typecheck, full Astro build
    ├── codeql.yml                  # CodeQL static analysis
    ├── dependabot-auto-merge.yml   # Auto-merge minor/patch dependency PRs
    ├── generate-blog-post.yml      # AI draft generation
    ├── gitleaks.yml                # Secret scanning
    ├── link-check.yml              # Weekly dead-link sweep of blog content
    ├── lint-workflows.yml          # actionlint + zizmor on workflow YAML
    ├── purge-cloudflare-cache.yml  # CDN cache invalidation + live-site deploy check
    └── typos.yml                   # Spell check (config: _typos.toml)
```

## Getting Started

### Prerequisites

- **Node.js 22+** (required for Astro 7)
- Git
- A Cloudflare account with the `cf` CLI configured (for Worker development / deployment)

### Installation

```bash
git clone https://github.com/mlaplante/resumesite.git
cd resumesite
npm install
cd blog-src && npm install && cd ..

# Optional: run the gitleaks secret scan before every commit
git config core.hooksPath githooks
```

### Development

```bash
# Astro dev server (static site only)
npm run dev

# Preview the production build
npm run build && npm run preview

# Worker dev (binds D1; requires .dev.vars with TURNSTILE_SECRET, FE_API_KEY, etc.)
npm run worker:dev

# Type-check the Astro project
npm run typecheck

# Run the full test suite (Worker integration tests + shared-lib unit tests)
npm test
```

The Astro dev server runs at `http://localhost:4321`. The Worker dev server runs the static site + `/api/contact` together.

### Environment Variables

Public site env vars go in `blog-src/.env`; Worker secrets are stored via `wrangler secret put NAME` (or `.dev.vars` locally). See `blog-src/.env.example` for the full list.

| Variable                     | Used by    | Notes                                  |
|------------------------------|------------|----------------------------------------|
| `PUBLIC_TURNSTILE_SITE_KEY`  | Astro      | Public site key for Turnstile widget   |
| `TURNSTILE_SECRET`           | Worker     | Secret key for siteverify              |
| `FE_API_KEY`                 | Worker     | ForwardEmail.net API key               |
| `CONTACT_FROM`               | Worker     | Sender address for outgoing email      |
| `CONTACT_TO`                 | Worker     | Destination inbox for form submissions |

## Blog

The blog lives at [michaellaplante.com/blog](https://michaellaplante.com/blog).

### Commands

| Command                         | Description |
|---------------------------------|-------------|
| `npm run dev`                   | Start Astro dev server with hot reload |
| `npm run build`                 | Build entire site to `dist/` (includes PurgeCSS, CSS/JS minification, critical CSS + theme-script inlining, asset fingerprinting, per-post OG images) |
| `npm run preview`               | Preview the built site locally |
| `npm run typecheck`             | Run `astro check` (site) and `tsc` over `worker/` (Cloudflare Workers types) |
| `npm run lint`                  | ESLint over worker, scripts, tests, and Astro sources |
| `npm test`                      | Run Worker integration tests + shared-lib unit tests |
| `npm run test:watch`            | Run the test suite in watch mode |
| `npm run worker:dev`            | Run Wrangler dev (Worker + assets together) |
| `npm run worker:deploy`         | Deploy the Worker + assets to Cloudflare |
| `npm run blog:draft:git`        | Generate a draft from recent git history (Anthropic) |
| `npm run blog:draft:topic`      | Generate a draft on a given topic (Anthropic) |

### Writing a Post

1. Create a Markdown file in `blog-src/src/content/drafts/` (or use `npm run blog:draft:topic "Your topic"`)
2. Add frontmatter: `title`, `date`, `category`, `tags`, `excerpt` (optionally `updated`, `image`)
3. Review and edit the draft
4. Move to `blog-src/src/content/posts/` when ready
5. Commit and push — Cloudflare deploys and the cache-purge workflow runs automatically

### Categories

- `dev-session` — Development session recaps and technical walkthroughs
- `thought-leadership` — Industry trends, opinions, and insights
- `project-update` — Reserved for git-log-derived posts (auto-categorized by the AI draft pipeline)

### Hunt library

`/hunts` lists every fenced block tagged `kql`, `kusto`, `spl` or `splunk` in a
published post, with the query text unchanged and a link to the heading it sits
under. It is rebuilt with the site, so merging a post adds its queries. The
queries are not run against real logs, and the page says so.

- The draft generator asks the model to tag every query, then tags any it missed
  (`labelQueryFences` in `blog-src/src/utils/hunts.ts`).
- An untagged (or `text`) block still counts when it is clearly KQL or SPL.
- CI adds a warning, never a failure, to a new post with an untagged block that
  looks like a query (`scripts/check-hunt-labels.js`).
- Tag a block `plaintext` to keep it out, for example a pseudo-query.

### Social cards (OG images)

Every blog post automatically gets a unique 1200×630 PNG social card at
`/og/<slug>.png`, rendered at build time by `blog-src/src/pages/og/[slug].png.ts`
using [satori](https://github.com/vercel/satori) + [resvg-js](https://github.com/yisibl/resvg-js).
The card pulls the post title, category, and date from the content collection
and renders against the brand gradient. To override with a hand-made image,
set `image: /path/to/hero.png` in the post's frontmatter — that takes
precedence over the auto-generated card.

Rendered cards are cached in `blog-src/.cache/og/` (gitignored), keyed by the
card template version, the post's title/category/date and the font bytes, so a
rebuild only re-renders posts that changed (cold build ≈17s, warm ≈3s). CI
restores that directory with `actions/cache`. If you change the card layout
in `og/[slug].png.ts`, bump `CARD_VERSION` there so every card re-renders;
`rm -rf blog-src/.cache` also forces a full re-render locally.

### AI draft dedupe

The `auto` mode of `generate-post-chain.js`, `generate-post-gemini.js` and `generate-post-gh-models.js`
uses **embedding cosine similarity** (Gemini `gemini-embedding-001` /
GitHub Models `text-embedding-3-small`) against every existing title +
excerpt to reject near-duplicate topic suggestions like "Zero-Trust with eBPF"
vs "Zero-Trust with Istio". Cosine cutoff is tunable via the
`SEMANTIC_THRESHOLD` env var (default 0.85). The pipeline falls back to
lexical Jaccard if the embedding call fails. Embeddings are cached in
`scripts/.embeddings-cache.json` (git-ignored; persisted across CI runs via
`actions/cache` in `generate-blog-post.yml`) so daily runs only embed the
new candidate. Cache keys are namespaced by embedding model.

Topic picking is **news-grounded** so the picker doesn't keep proposing
evergreen deep dives the blog already covers. `auto` mode fetches the past
week's items from a few security feeds (`scripts/lib/news.js`; override with
`NEWS_FEEDS`, comma-separated, or set it empty to disable). The first 3 of 6
candidates must each be anchored to one of those items. A grounded post gets
the item as source material, plus a deterministic `## Sources` link. The
remaining candidates are evergreen, and each is steered to a different focus
area. If every feed fails, the pipeline uses evergreen candidates only.

The LLM is also required to emit a `TITLE:` directive on the first line
of every draft; `extractTitle` validates that it isn't a file path, code
identifier, or single-word fragment, and retries the call once with stronger
instructions before failing. The extracted title is then cross-checked
against the body's opening heading (which wins when they disagree badly —
the classic failure is the directive latching onto a stray code line), and
a `TAGS:` directive on line 2 populates the frontmatter tags.

Independent of the similarity scoring, an **exact-duplicate guard** refuses
to write any post whose title (case-insensitive) or slug (any date prefix)
matches an existing post, and the content tests fail CI on repeated titles
or slugs — the pipeline once published the same post twice ten days apart.

### Claims check on drafts

After the daily workflow opens a draft PR, two more jobs check it:

1. **`check-claims`** works in at most two rounds. It reads the whole post and
   lists the claims that look doubtful (commands, flags, APIs, queries, versions
   and vendor facts, using the error types the audits in
   `docs/content-accuracy-audit*.md` found), looks each one up on the web, and
   corrects what a source shows is wrong. Then it reads the corrected post again
   and does the same with what that finds. It stops early when a read finds
   nothing new.
2. **`correct-draft`** pushes the corrections as a second commit on the draft's
   PR, starts the PR's checks again, and comments with what changed, why, and
   what is left to settle by hand. Nothing reads the post again after the second
   round's corrections, and the comment says which those are.

A correction goes in only when:

- it cites a page that was opened during the run, and the words it quotes are
  really on that page (compared in code, not by the model);
- a separate review, which sees the page text around the quote, agrees that it
  supports every detail of the new wording;
- the edit is small and stays in the body: no title or frontmatter changes, new
  links, HTML or code fences (`scripts/lib/claims-fix.js`).

Everything else stays unchanged and is listed in the comment, with the suggested
text when there is one. That includes flaws in a post's own script or query that
no page describes. The check can miss errors, so the draft still needs a read.

The two jobs are split on purpose. The first reads untrusted text (the draft and
web pages) with the API key, so it has no write access. The second can push, so
it has no key, runs no model and installs nothing. It leaves the draft alone if
the post is already on `master`, the PR is closed, or the branch has moved.

```bash
node scripts/check-claims.js blog-src/src/content/posts/<post>.md               # one paid request, prints the list
node scripts/check-claims.js blog-src/src/content/posts/<post>.md --fix out.json  # several, writes proposals, edits nothing
```

Reading the post and reviewing the fixes use the generator's model (Opus 5.6,
`scripts/lib/anthropic.js`) at medium effort. Looking claims up and writing the
fixes uses `CLAIMS_FIX_MODEL` (Sonnet 5.6), falling back to Sonnet 5.5. No new
step starts once a draft's check has cost `CLAIMS_BUDGET_USD` (0 only lists the
claims). Both are set in `generate-blog-post.yml`, and each comment ends with
what that draft's check cost. To turn it all off, remove both jobs.

### Backfilling `updated:` on heavily-edited posts

```bash
node scripts/backfill-updated.js          # dry-run report
node scripts/backfill-updated.js --apply  # rewrite frontmatter in place
```

The helper inspects each post's git history, ignores the initial import
commit and pure renames, and adds an `updated: YYYY-MM-DD` line when the
most recent content edit is later than the frontmatter `date:`. This drives
the `dateModified` field in BlogPosting JSON-LD.

## Testing

```bash
npm test          # runs both projects below
```

Two vitest projects:

- **worker** — runs inside the real Cloudflare Workers runtime via
  `@cloudflare/vitest-plugin`, with a Miniflare-backed D1. Covers the
  contact handler end-to-end: origin enforcement, validation, honeypot,
  Turnstile, rate-limit, upstream-failure path, OPTIONS / 405 routing.
- **lib** — plain Node project. Covers the shared blog-post lib (title
  extraction & validation, lexical + semantic dedupe, frontmatter rendering,
  excerpt extraction, embedding cache behaviour, and `pickUniqueTopic`
  retry / fallback semantics) plus the build-time résumé PDF renderer.

## Deployment

The site deploys to **Cloudflare** as a Worker plus static assets:

1. Build emits the static site into `dist/` (configured via `astro.config.mjs`)
2. `cf deploy` uploads the Worker (`worker/index.ts`) and the assets directory together (config in
   `cloudflare.config.ts` / `wrangler.config.ts`; `wrangler.jsonc` is kept in sync as a mirror because
   the Workers Builds dashboard still runs `npx wrangler deploy` on push to `master`)
3. The Worker handles `/api/contact`; everything else is served from the bound `ASSETS` fetcher
4. The `purge-cloudflare-cache.yml` workflow fires on pushes to `master` and verifies the deployed Worker responds — its README badge doubles as a deploy-status badge. It probes the `workers.dev` URL (not the custom domain, whose bot protection 403s CI runners); if your account subdomain differs from the default, set the `DEPLOY_CHECK_HOST` repository variable. If the `CLOUDFLARE_ZONE_ID` / `CLOUDFLARE_API_TOKEN` secrets are configured it also purges the edge cache first; otherwise the purge is skipped and cached content simply expires on its normal TTL

### GitHub Actions Workflows

| Workflow                       | Trigger              | Purpose |
|--------------------------------|----------------------|---------|
| `ci.yml`                       | PRs / push to master | ESLint, Worker + lib tests, Astro typecheck, full build, Lighthouse audit |
| `codeql.yml`                   | PRs / push / weekly  | CodeQL static analysis of the Worker and scripts |
| `dependabot-auto-merge.yml`    | Dependabot PRs       | Flag minor/patch dependency PRs for auto-merge |
| `generate-blog-post.yml`       | Worker cron / daily  | Generate an AI blog draft (Claude, then Gemini) and open a PR for review, correct the claims a source shows are wrong, and list the rest in a comment; merging the PR publishes it. Dispatched daily at 07:23 UTC by the Worker's cron trigger; the GitHub `schedule:` is a backup that skips itself if today's draft exists |
| `gitleaks.yml`                 | PRs / push to master | Secret scanning over the full git history |
| `link-check.yml`               | Weekly / manual      | Dead-link sweep of blog content; files an issue with the report |
| `lint-workflows.yml`           | Workflow changes     | actionlint + zizmor security audit of workflow YAML |
| `purge-cloudflare-cache.yml`   | Post-push to master  | Verify the live site + Worker respond (drives the deploy-status badge); also purges the CDN cache when the Cloudflare secrets are set |
| `sbom.yml`                     | Push to master / manual | CycloneDX SBOMs for both npm roots with signed build-provenance attestations |
| `typos.yml`                    | PRs / push to master | Spell check; exceptions live in `_typos.toml` |

`dependabot-auto-merge.yml` only *flags* a PR — GitHub completes the merge once every required check passes. Enable **Allow auto-merge** in the repository settings and add branch protection on `master` requiring the CI checks, or the merge will happen without waiting for them.

### Custom Domain

DNS for `michaellaplante.com` is managed through Cloudflare.

## Contributing

This is a personal portfolio website. If you find bugs or have suggestions:

1. Open an issue describing the problem or suggestion
2. Fork, branch, and submit a pull request

## License

Copyright LaPlante Web Development 2006-2026. All rights reserved.

## Contact

**Michael LaPlante**

- **Website**: [michaellaplante.com](https://michaellaplante.com)
- **GitHub**: [@mlaplante](https://github.com/mlaplante)
