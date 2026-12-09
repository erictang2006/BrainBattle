import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PrivacyPolicy, validPolicyDate } from '../src/legal/privacy';
import { SupportContent, validSupportEmail } from '../src/legal/support';
import { defaultSupportEmail, privacyOperator } from '../src/legal/policy-details';
import { TermsContent } from '../src/legal/terms';

const draft = process.argv.includes('--draft');
const supportEmail = validSupportEmail(process.env.BRAIN_SUPPORT_EMAIL ?? defaultSupportEmail);
const effectiveDate = process.env.BRAIN_PRIVACY_EFFECTIVE_DATE?.trim();
const operator = process.env.BRAIN_PRIVACY_OPERATOR?.trim() ?? privacyOperator;

if (!draft && (!supportEmail || !validPolicyDate(effectiveDate) || !operator)) {
  throw new Error('Set BRAIN_PRIVACY_EFFECTIVE_DATE to the actual publication date (YYYY-MM-DD) and use valid contact settings before publishing. Use --draft for local previews.');
}

const links = [
  { path: '/privacy', label: 'Privacy Policy' },
  { path: '/support', label: 'Support and Contact' },
  { path: '/terms', label: 'Terms of Use' },
];

function Landing() {
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="hero-copy">
        <h1 id="hero-title">Great minds.<br />Friendly rivals.</h1>
        <p>Challenge friends to quick games of memory, reaction speed, and attention. Practice solo or invite up to seven friends to play on iPhone.</p>
        <a className="button" href="/support">Get support</a>
      </div>
      <div className="illustration" aria-hidden="true">
        <div className="tile memory">{Array.from({ length: 9 }, (_, index) => <span key={index} />)}</div>
        <div className="tile reaction"><span /></div>
        <div className="tile cubes"><span /><span /><span /></div>
      </div>
    </section>
  );
}

function Page({ title, path, children }: { title: string; path: string; children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        {draft && <meta name="robots" content="noindex, nofollow" />}
        <title>{path === '/' ? title : `${title} | Brain Battle`}</title>
        <link rel="icon" type="image/svg+xml" href="/icon.svg" />
        <link rel="stylesheet" href="/site.css" />
      </head>
      <body>
        <a className="skip" href="#content">Skip to content</a>
        <header className="site-header">
          <a className="brand" href="/" aria-current={path === '/' ? 'page' : undefined}>Brain <span>Battle</span></a>
          <nav aria-label="Site">
            {links.map(link => <a key={link.path} href={link.path} aria-current={path === link.path ? 'page' : undefined}>{link.label}</a>)}
          </nav>
        </header>
        <main id="content" tabIndex={-1}>
          {draft && <p className="draft">Draft preview · pending publication approval</p>}
          {path === '/' ? children : <article className="legal">{children}</article>}
        </main>
      </body>
    </html>
  );
}

const pages = [
  { path: '/', file: 'index.html', title: 'Brain Battle', content: <Landing /> },
  { path: '/privacy', file: 'privacy.html', title: 'Privacy Policy', content: <PrivacyPolicy effectiveDate={effectiveDate} operator={operator} standalone /> },
  { path: '/support', file: 'support.html', title: 'Support and Contact', content: <SupportContent supportEmail={supportEmail ?? undefined} /> },
  { path: '/terms', file: 'terms.html', title: 'Terms of Use and Community Guidelines', content: <TermsContent /> },
];

const output = new URL('./dist/', import.meta.url);
await mkdir(output, { recursive: true });
for (const { path, file, title, content } of pages) {
  await writeFile(new URL(file, output), '<!doctype html>\n' + renderToStaticMarkup(<Page title={title} path={path}>{content}</Page>) + '\n');
}
await copyFile(new URL('./site.css', import.meta.url), new URL('site.css', output));
await copyFile(new URL('../src/app/icon.svg', import.meta.url), new URL('icon.svg', output));
console.log(`Built ${draft ? 'draft' : 'static'} pages in ${fileURLToPath(output)}`);
