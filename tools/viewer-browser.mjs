// Optional development utilities. Serve only the files present in the Pages layout.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const root = new URL('../',import.meta.url);
export const origin = 'https://viewer.invalid/crate-yard/';

export async function launchViewer(args) {
  const [module, executable] = args.filter(arg => !arg.startsWith('--'));
  const {chromium} = await import(module ? pathToFileURL(resolve(module)) : 'playwright');
  return chromium.launch({headless:true,executablePath:executable,
    args:args.includes('--single-process') ? ['--single-process','--disable-gpu','--no-zygote'] : []});
}

export function servePages(page, intercept) {
  return page.route('**/*',async route => {
    const req = route.request();
    if (req.method() !== 'GET') return route.abort();
    const url = new URL(req.url());
    if (await intercept(route,url)) return;
    if (!url.href.startsWith(origin)) return route.abort();
    const path = url.pathname.slice(new URL(origin).pathname.length) || 'index.html';
    if (!/^(?:index\.html|src\/[\w-]+\.(?:js|css|jpg|svg)|thumbs\/(?:slot-)?k\d{3}\.svg|puzzles\/index\.json)$/.test(path)) return route.abort();
    return route.fulfill({path:new URL(path,root).pathname});
  });
}
