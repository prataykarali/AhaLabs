import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv, type HtmlTagDescriptor} from 'vite';

function publicPageTags(value: string | undefined): HtmlTagDescriptor[] {
  const configured = value?.trim();
  if (!configured || configured === 'MY_APP_URL') {
    return [{tag: 'meta', attrs: {name: 'twitter:card', content: 'summary'}}];
  }

  const url = URL.parse(configured);
  if (!url || url.protocol !== 'https:' || url.href !== `${url.origin}/`) {
    throw new Error('APP_URL must be the public HTTPS origin, without a path, query, credentials, or fragment.');
  }

  const image = new URL('/ahaboard-social.jpg', url).href;
  const alt = 'Owlet Studio: an interactive AI whiteboard showing a computer vision quiz.';
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': `${url.href}#website`,
        name: 'Owlet Studio',
        url: url.href,
        description:
          'Interactive AI whiteboard tutor with step-by-step diagrams, checkpoint quizzes, separate student scratchpad, guided project roadmaps, college syllabus tools, and VS Code MCP bridge.',
      },
      {
        '@type': 'WebApplication',
        '@id': `${url.href}#app`,
        name: 'Owlet Studio',
        url: url.href,
        applicationCategory: 'EducationalApplication',
        operatingSystem: 'Any (Web Browser)',
        isAccessibleForFree: true,
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD',
        },
        screenshot: image,
        featureList: [
          'Interactive whiteboard sample usable without an account (/?demo=whiteboard)',
          'Checkpoint MCQ quizzes with step-below remediation',
          'Separate student scratchpad overlay',
          'Guided project and Course x Project roadmaps with daily pacing',
          'College syllabus, topic research, ICS calendar, and Moodle import connectors',
          'VS Code MCP bridge with 6 JSON-RPC tools and Elephant-Goldfish security checks',
        ],
      },
    ],
  };

  return [
    {tag: 'link', attrs: {rel: 'canonical', href: url.href}},
    {tag: 'meta', attrs: {property: 'og:url', content: url.href}},
    {tag: 'meta', attrs: {property: 'og:image', content: image}},
    {tag: 'meta', attrs: {property: 'og:image:type', content: 'image/jpeg'}},
    {tag: 'meta', attrs: {property: 'og:image:width', content: '1200'}},
    {tag: 'meta', attrs: {property: 'og:image:height', content: '630'}},
    {tag: 'meta', attrs: {property: 'og:image:alt', content: alt}},
    {tag: 'meta', attrs: {name: 'twitter:card', content: 'summary_large_image'}},
    {tag: 'meta', attrs: {name: 'twitter:image', content: image}},
    {tag: 'meta', attrs: {name: 'twitter:image:alt', content: alt}},
    {
      tag: 'script',
      attrs: {type: 'application/ld+json'},
      children: JSON.stringify(jsonLd),
    },
  ];
}

export default defineConfig(({command, mode}) => {
  const tags = publicPageTags(command === 'build' ? loadEnv(mode, process.cwd(), 'APP_URL').APP_URL : undefined);
  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'ahaboard-public-page-tags',
        transformIndexHtml: () => tags,
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': import.meta.dirname,
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
