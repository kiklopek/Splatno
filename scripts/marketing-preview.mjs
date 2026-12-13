// Isolated static preview. No application routes, auth, APIs, cron or database.
import { cpSync, writeFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
if (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'preview') {
  throw new Error('This branch only supports previews.');
}
process.env.NEXT_PUBLIC_SPLATNO_PREVIEW = "1";
const dir = 'marketing-preview';
for (const path of [
  'tsconfig.json', 'postcss.config.js', 'src/app/layout.tsx', 'src/app/(landing)',
  'src/app/globals.css', 'src/app/minimal.css', 'src/app/styles',
  'src/components/landing', 'src/components/close-icon.tsx', 'src/components/control-icons.css',
  'src/components/chevron-down.tsx', 'src/components/modal.tsx', 'src/lib/plans.ts', 'src/lib/seo.ts',
  'src/i18n/dictionaries', 'src/i18n/format.ts', 'src/i18n/locales.ts',
  'src/i18n/language-switcher.tsx', 'src/i18n/language-switcher.module.css', 'src/i18n/client.tsx',
  'public/landing', 'public/videos', 'public/fonts', 'public/favicon.ico', 'public/icon.png', 'public/apple-icon.png'
]) cpSync(path, dir + '/' + path, { recursive:true, filter: file => !file.endsWith('.test.ts') });
const page = dir + '/src/components/landing/landing-page.tsx';
writeFileSync(page, readFileSync(page, 'utf8').replace('= "/register";', '= "https://www.splatno.com/register";').replace('= "/login";', '= "https://www.splatno.com/login";'));
writeFileSync(dir+'/next.config.mjs', 'export default { output:"export", images:{unoptimized:true}, trailingSlash:true };');
execFileSync(process.execPath, ['node_modules/next/dist/bin/next', 'build', dir, '--webpack'], {stdio:'inherit'});
