// Build-time content for the blog and podcast.
//
// Reads Markdown files from content/blog and content/podcast, turns them into
// HTML with `marked`, and exposes them to the app as `virtual:content`.
// Drafts (draft: true) only appear when running `npm run dev`. Posts dated in
// the future are scheduled: they're left out of the build until their date
// (Utah time), and the deploy workflow rebuilds the site every morning.
//
// After `vite build` it also writes a real HTML page for every blog/podcast
// route (GitHub Pages has no rewrites, so /blog/my-post needs its own file),
// plus 404.html and sitemap.xml.
import fs from 'node:fs';
import path from 'node:path';
import { marked } from 'marked';
import { RESOURCES_TITLE, RESOURCES_META_TITLE, RESOURCES_INTRO, downloads, guideSlugs, pdfUrl } from '../src/resources.js';

const SITE_URL = 'https://wheelerfs.com';
const SITE_NAME = 'Wheeler Food Safety';
const VIRTUAL_ID = 'virtual:content';
const RESOLVED_ID = '\0' + VIRTUAL_ID;

function parseFrontmatter(raw) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { data: {}, body: raw };
  const data = {};
  for (const line of match[1].split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
    if (!m) continue;
    let value = m[2].trim();
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    else if (value === 'true' || value === 'false') value = value === 'true';
    data[m[1]] = value;
  }
  return { data, body: match[2] };
}

// Give each table cell a data-label with its column heading, so on phones
// the CSS can show every row as a small card ("Who does it: ...").
function labelTableCells(html) {
  return html.replace(/<table>([\s\S]*?)<\/table>/g, (table) => {
    const labels = [...(table.match(/<thead>[\s\S]*?<\/thead>/)?.[0] ?? '').matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)]
      .map((m) => m[1].replace(/<[^>]+>/g, '').replace(/"/g, '&quot;').trim());
    return table.replace(/<tr>([\s\S]*?)<\/tr>/g, (row) => {
      let i = 0;
      return row.replace(/<td([^>]*)>/g, (_, attrs) => `<td${attrs} data-label="${labels[i++] ?? ''}">`);
    });
  });
}

// Today's date in Utah, as YYYY-MM-DD
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Denver' });

// Links between pages point at the final address (/blog/post/), not the one
// GitHub Pages redirects from (/blog/post), so search engines see one URL per page.
const slashLinks = (html) => html.replace(/href="(\/[\w\-/]*\w)(#[^"]*)?"/g, (_, p, hash = '') => `href="${p}/${hash}"`);

// Blog posts and episodes need a date and are listed newest first. Service
// pages have no date and are listed by their `order` number instead.
function loadCollection(root, dir, includeDrafts, { dated = true } = {}) {
  const full = path.join(root, 'content', dir);
  if (!fs.existsSync(full)) return [];
  return fs
    .readdirSync(full)
    .filter((f) => f.endsWith('.md') && !f.startsWith('_'))
    .map((file) => {
      const { data, body } = parseFrontmatter(fs.readFileSync(path.join(full, file), 'utf8'));
      const slug = file.replace(/\.md$/, '');
      if (!data.title) throw new Error(`content/${dir}/${file} is missing a title`);
      if (dated && !/^\d{4}-\d{2}-\d{2}$/.test(String(data.date ?? '')))
        throw new Error(`content/${dir}/${file} needs a date like 2026-10-15`);
      return {
        slug,
        title: data.title,
        date: data.date || '',
        excerpt: data.excerpt || '',
        draft: data.draft === true,
        audio: data.audio || '',
        embed: data.embed || '',
        seoTitle: data.seoTitle || '',
        icon: data.icon || '',
        price: data.price || '',
        priceNote: data.priceNote || '',
        order: Number(data.order) || 0,
        html: slashLinks(labelTableCells(marked.parse(body))),
      };
    })
    .filter((item) => includeDrafts || (!item.draft && !(dated && item.date > today())))
    .sort((a, b) => (dated ? b.date.localeCompare(a.date) : a.order - b.order));
}

function loadContent(root, includeDrafts) {
  const content = {
    posts: loadCollection(root, 'blog', includeDrafts),
    episodes: loadCollection(root, 'podcast', includeDrafts),
    services: loadCollection(root, 'services', includeDrafts, { dated: false }),
  };
  // A link to a post that isn't published yet (scheduled or draft) shows as plain
  // text until the post goes live, so pages can link ahead without a broken link.
  const live = new Set(content.posts.map((p) => p.slug));
  const unlink = (html) => html.replace(/<a href="\/blog\/([\w-]+)\/(?:#[^"]*)?">([\s\S]*?)<\/a>/g, (m, slug, text) => (live.has(slug) ? m : text));
  for (const list of Object.values(content)) for (const item of list) item.html = unlink(item.html);
  return content;
}

// GitHub Pages serves /blog/post from blog/post/index.html by redirecting to
// /blog/post/, so that's the address search engines should record.
const pageUrl = (route) => SITE_URL + (route === '/' ? '/' : `${route}/`);

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Swap title/description/social tags into the built index.html and put the
// page text inside #root so search engines see it without running JavaScript.
// React replaces the #root contents as soon as the app loads.
function renderPage(template, { route, title, description, body = '', type = 'website', noindex = false, jsonLd }) {
  const url = pageUrl(route);
  const head = [
    ...(noindex ? ['<meta name="robots" content="noindex" />'] : []),
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(description)}" />`,
    `<link rel="canonical" href="${url}" />`,
    `<meta property="og:type" content="${type}" />`,
    `<meta property="og:site_name" content="${SITE_NAME}" />`,
    `<meta property="og:title" content="${escapeHtml(title)}" />`,
    `<meta property="og:description" content="${escapeHtml(description)}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:image" content="${SITE_URL}/wheelerfslogo.png" />`,
    `<meta name="twitter:card" content="summary" />`,
    ...(jsonLd ? [`<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>`] : []),
  ].join('\n    ');
  // Use replacer functions so "$" in the text (like "$650") is inserted as-is;
  // in a replacement string, "$6" or "$2" would be treated as a special pattern.
  return template
    .replace(/<!-- page-meta[\s\S]*?<!-- \/page-meta -->/, () => head)
    .replace(/(<div id="root"[^>]*>)(<\/div>)/, (_, open, close) => open + body + close);
}

const AUTHOR = 'Jordan Wheeler';
// keep in step with AUTHOR_BIO in src/siteInfo.js
const AUTHOR_BIO = 'Jordan Wheeler has served as a food manufacturer’s food safety manager, PCQI, and SQF Practitioner, and has International HACCP Alliance–accredited HACCP and FDA preventive controls (PCQI) training. Jordan validates metal detectors, X-ray systems, and magnets and calibrates temperature and humidity instruments for food manufacturers across Utah, with the whole food safety plan in mind.';

// Other posts to link at the end of each post (src/pages/ContentDetail.jsx shows the same)
const relatedPosts = (posts, post) => posts.filter((p) => p.slug !== post.slug).slice(0, 3);

const relatedHtml = (posts, post) => {
  const items = relatedPosts(posts, post);
  if (!items.length) return '';
  return `<section><h2>More from the blog</h2><ul>${items
    .map((i) => `<li><a href="/blog/${i.slug}/">${escapeHtml(i.title)}</a></li>`)
    .join('')}</ul></section>`;
};

// Article details for Google (headline, dates, author, publisher)
const postJsonLd = (p) => ({
  '@context': 'https://schema.org',
  '@type': 'BlogPosting',
  headline: p.seoTitle || p.title,
  description: p.excerpt,
  datePublished: p.date,
  dateModified: p.date,
  url: pageUrl(`/blog/${p.slug}`),
  mainEntityOfPage: pageUrl(`/blog/${p.slug}`),
  image: `${SITE_URL}/wheelerfslogo.png`,
  author: { '@type': 'Person', name: AUTHOR, url: SITE_URL + '/', jobTitle: 'Owner and technician', description: AUTHOR_BIO,
    worksFor: { '@type': 'Organization', name: SITE_NAME } },
  publisher: { '@type': 'Organization', name: SITE_NAME, url: SITE_URL + '/', logo: { '@type': 'ImageObject', url: `${SITE_URL}/wheelerfslogo.png` } },
});

// FAQPage details from a "Frequently asked questions" section (### question, then the answer paragraph)
function faqJsonLd(html) {
  const section = html.split(/<h2[^>]*>Frequently asked questions<\/h2>/i)[1]?.split(/<h2/)[0];
  if (!section) return undefined;
  const text = (h) => h.replace(/<[^>]+>/g, '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim();
  const qa = [...section.matchAll(/<h3[^>]*>([\s\S]*?)<\/h3>\s*<p>([\s\S]*?)<\/p>/g)]
    .map(([, q, a]) => ({ '@type': 'Question', name: text(q), acceptedAnswer: { '@type': 'Answer', text: text(a) } }));
  return qa.length ? { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: qa } : undefined;
}

const listHtml = (heading, items, base) =>
  `<h1>${escapeHtml(heading)}</h1>` +
  items
    .map((i) => `<article><h2><a href="${base}/${i.slug}/">${escapeHtml(i.title)}</a></h2><p>${escapeHtml(i.excerpt)}</p></article>`)
    .join('');

const resourcesHtml = (posts) =>
  `<h1>${RESOURCES_TITLE}</h1><p>${escapeHtml(RESOURCES_INTRO)}</p><h2>Printable logs</h2>` +
  downloads.map((d) => `<article><h3><a href="${pdfUrl(d)}">${escapeHtml(d.title)} (PDF)</a></h3><p>${escapeHtml(d.description)}</p><p>${escapeHtml(d.pages)}</p><p><a href="/services/${d.service.slug}/">${escapeHtml(d.service.label)}</a></p></article>`).join('') +
  `<h2>Helpful guides</h2><ul>` +
  guideSlugs.map((slug) => posts.find((p) => p.slug === slug)).filter(Boolean)
    .map((p) => `<li><a href="/blog/${p.slug}/">${escapeHtml(p.title)}</a></li>`).join('') +
  `</ul>`;

// Text version of the homepage for search engines. The live page is built by
// React (src/pages/Home.jsx); keep the wording here roughly in step with it.
function homeHtml(services, posts) {
  const serviceItems = services
    .map((s) => `<li><h3><a href="/services/${s.slug}/">${escapeHtml(s.title)}</a></h3><p>${escapeHtml(s.excerpt)}</p>${s.price ? `<p>${escapeHtml(s.price)} ${escapeHtml(s.priceNote)}</p>` : ''}</li>`)
    .join('');
  const postItems = posts
    .slice(0, 5)
    .map((p) => `<li><a href="/blog/${p.slug}/">${escapeHtml(p.title)}</a></li>`)
    .join('');
  return [
    '<main>',
    '<h1>Food Safety Validation Services</h1>',
    '<p>Serving Utah food manufacturers and related industries with metal detector, X-ray system, and magnet validation, temperature mapping, and thermometer and hygrometer calibration.</p>',
    '<section id="services"><h2>Professional Validation &amp; Calibration Services</h2>',
    '<p>Independent, third-party validation that keeps your foreign material and temperature controls audit-ready for FDA, USDA, SQF, and BRCGS.</p>',
    `<ul>${serviceItems}</ul></section>`,
    '<section id="pricing"><h2>Validation &amp; Calibration Pricing</h2>',
    '<p>Mixed equipment on one visit: there is only one first-unit price per visit. The most expensive unit is billed at its first-unit price, and everything else done the same day, including thermometers and hygrometers, at its additional-unit price. Annual service contracts save 5% (2 visits a year), 10% (quarterly), or 20% (monthly).</p></section>',
    '<section id="why-us"><h2>Why Choose Wheeler Food Safety?</h2><ul>',
    '<li>Specialized expertise in metal detectors, X-ray systems, magnets, and temperature mapping</li>',
    '<li>Independent, audit-ready documentation for FDA, USDA, and GFSI schemes</li>',
    '<li>Food safety background: Jordan Wheeler has served as a food manufacturer’s food safety manager, PCQI, and SQF Practitioner, with International HACCP Alliance–accredited HACCP and FDA preventive controls (PCQI) training</li>',
    '<li>Local to Utah, based in Sandy and serving plants from Logan and Ogden to Salt Lake City, Provo, and Spanish Fork, to minimize downtime</li>',
    '</ul></section>',
    postItems ? `<section><h2>From the blog</h2><ul>${postItems}</ul></section>` : '',
    '<section id="contact"><h2>Contact Us</h2>',
    '<p>Wheeler Food Safety, 541 W 9560 S, Sandy, UT 84070. Phone <a href="tel:+13852015609">(385) 201-5609</a>. Email <a href="mailto:info@wheelerfs.com">info@wheelerfs.com</a>.</p>',
    '</section>',
    '</main>',
  ].join('');
}

function prerender(outDir, { posts, episodes, services }) {
  const template = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
  const pages = [
    ...services.map((s) => ({
      route: `/services/${s.slug}`,
      title: `${s.seoTitle || s.title} | ${SITE_NAME}`,
      description: s.excerpt,
      body: `<article><h1>${escapeHtml(s.title)}</h1><p>${escapeHtml(s.excerpt)}</p>${s.html}</article>`,
      jsonLd: faqJsonLd(s.html),
    })),
    {
      route: '/blog',
      title: `Blog | ${SITE_NAME}`,
      description: 'Food safety validation tips and audit prep for Utah food manufacturers, from Wheeler Food Safety.',
      body: listHtml('Blog', posts, '/blog'),
    },
    {
      route: '/resources',
      title: `${RESOURCES_META_TITLE} | ${SITE_NAME}`,
      description: RESOURCES_INTRO,
      body: resourcesHtml(posts),
    },
    ...posts.map((p) => ({
      route: `/blog/${p.slug}`,
      title: `${p.seoTitle || p.title} | ${SITE_NAME}`,
      description: p.excerpt,
      body: `<article><h1>${escapeHtml(p.title)}</h1><p><time datetime="${p.date}">${p.date}</time> · ${AUTHOR}</p>${p.html}<aside><h2>About the author: ${AUTHOR}</h2><p>${escapeHtml(AUTHOR_BIO)}</p></aside>${relatedHtml(posts, p)}</article>`,
      type: 'article',
      lastmod: p.date,
      jsonLd: postJsonLd(p),
    })),
  ];
  if (episodes.length) {
    pages.push(
      {
        route: '/podcast',
        title: `Podcast | ${SITE_NAME}`,
        description: 'Conversations on food safety, equipment validation, and audit readiness.',
        body: listHtml('Podcast', episodes, '/podcast'),
      },
      ...episodes.map((e) => ({
        route: `/podcast/${e.slug}`,
        title: `${e.title} | ${SITE_NAME} Podcast`,
        description: e.excerpt,
        body: `<article><h1>${escapeHtml(e.title)}</h1>${e.html}</article>`,
        type: 'article',
        lastmod: e.date,
      })),
    );
  }

  for (const page of pages) {
    const dir = path.join(outDir, page.route);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), renderPage(template, page));
  }

  // Renamed pages: the old address sends visitors (and search engines) to the new one
  const redirects = { '/services/thermometer-hygrometer-verification': '/services/thermometer-hygrometer-calibration' };
  for (const [from, to] of Object.entries(redirects)) {
    const dir = path.join(outDir, from);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>Moved | ${SITE_NAME}</title><link rel="canonical" href="${pageUrl(to)}"><meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0; url=${to}/"><script>location.replace(${JSON.stringify(to + '/')} + location.search + location.hash)</script>
</head><body><p>This page has moved to <a href="${to}/">${pageUrl(to)}</a>.</p></body></html>\n`);
  }

  // Customer portal and QR verification: real pages so they load with a 200,
  // but kept out of search results and the sitemap.
  const privatePages = [
    { route: '/portal', title: `Customer portal | ${SITE_NAME}`, description: 'Download your validation certificates.', noindex: true },
    { route: '/verify', title: `Verify a certificate | ${SITE_NAME}`, description: 'Confirm a Wheeler Food Safety certificate is genuine.', noindex: true },
  ];
  for (const page of privatePages) {
    const dir = path.join(outDir, page.route);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), renderPage(template, page));
  }

  // Admin page: the certificate generator itself, which switches to its online
  // (Supabase) mode when served from the website. It has its own sign-in screen.
  const adminDir = path.join(outDir, 'admin');
  fs.mkdirSync(adminDir, { recursive: true });
  const generatorDir = path.resolve(outDir, '..', '..', 'tools', 'certificate-generator');
  // the deploy time, shown in Settings and used by the page to notice when a newer version is live
  const build = new Date().toISOString().slice(0, 16).replace('T', ' ');
  fs.writeFileSync(path.join(adminDir, 'index.html'),
    fs.readFileSync(path.join(generatorDir, 'index.html'), 'utf8').replace("const BUILD = '__WFS_BUILD__'", `const BUILD = '${build}'`));
  // offline copy of the admin page, plus the Supabase library served from this site so it can be cached
  fs.copyFileSync(path.join(generatorDir, 'sw.js'), path.join(adminDir, 'sw.js'));
  fs.copyFileSync(path.resolve(outDir, '..', 'node_modules', '@supabase', 'supabase-js', 'dist', 'umd', 'supabase.js'), path.join(adminDir, 'supabase.js'));
  fs.copyFileSync(path.resolve(outDir, '..', 'node_modules', 'jszip', 'dist', 'jszip.min.js'), path.join(adminDir, 'jszip.min.js'));
  fs.copyFileSync(path.resolve(outDir, '..', 'node_modules', 'pdf-lib', 'dist', 'pdf-lib.min.js'), path.join(adminDir, 'pdf-lib.min.js'));

  // Homepage: keep its own title/description, add the page text for search engines
  fs.writeFileSync(
    path.join(outDir, 'index.html'),
    template.replace(/(<div id="root"[^>]*>)(<\/div>)/, (_, open, close) => open + homeHtml(services, posts) + close),
  );

  // GitHub Pages serves 404.html for unknown URLs; the app shows its Not Found page.
  fs.writeFileSync(
    path.join(outDir, '404.html'),
    renderPage(template, { route: '/404', title: `Page not found | ${SITE_NAME}`, description: 'Page not found.' }),
  );

  const urls = [{ route: '/' }, ...pages]
    .map((p) => `  <url><loc>${pageUrl(p.route)}</loc>${p.lastmod ? `<lastmod>${p.lastmod}</lastmod>` : ''}</url>`)
    .join('\n');
  fs.writeFileSync(
    path.join(outDir, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
  );
  fs.writeFileSync(path.join(outDir, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /portal/\nDisallow: /verify/\nDisallow: /admin/\nSitemap: ${SITE_URL}/sitemap.xml\n`);
}

export default function contentPlugin() {
  let config;
  return {
    name: 'wheelerfs-content',
    configResolved(resolved) {
      config = resolved;
    },
    resolveId(id) {
      if (id === VIRTUAL_ID) return RESOLVED_ID;
    },
    load(id) {
      if (id !== RESOLVED_ID) return;
      const content = loadContent(config.root, config.command === 'serve');
      return Object.entries(content)
        .map(([name, items]) => `export const ${name} = ${JSON.stringify(items)};\n`)
        .join('');
    },
    configureServer(server) {
      const dir = path.join(config.root, 'content');
      server.watcher.add(dir);
      const reload = (file) => {
        if (!file.startsWith(dir)) return;
        const mod = server.moduleGraph.getModuleById(RESOLVED_ID);
        if (mod) server.moduleGraph.invalidateModule(mod);
        server.ws.send({ type: 'full-reload' });
      };
      server.watcher.on('add', reload);
      server.watcher.on('change', reload);
      server.watcher.on('unlink', reload);
    },
    closeBundle() {
      if (config.command !== 'build' || config.build.ssr) return;
      prerender(path.resolve(config.root, config.build.outDir), loadContent(config.root, false));
    },
  };
}
