import puppeteer, { type Browser } from 'puppeteer-core';
import { envNogy } from '../../../platform/env/nogy-env.js';

const CHROMIUM_CANDIDATES = [
  process.env.PUPPETEER_EXECUTABLE_PATH,
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
].filter((value): value is string => Boolean(value));

function resolveChromiumExecutablePath(): string | undefined {
  for (const candidate of CHROMIUM_CANDIDATES) {
    return candidate;
  }
  return undefined;
}

export class PdfGeneratorService {
  private browser?: Browser;

  private async getBrowser(): Promise<Browser> {
    if (this.browser?.connected) {
      return this.browser;
    }

    const executablePath = resolveChromiumExecutablePath();
    if (!executablePath) {
      throw new Error('Chromium executable not found. Set PUPPETEER_EXECUTABLE_PATH.');
    }

    this.browser = await puppeteer.launch({
      headless: true,
      executablePath,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
    return this.browser;
  }

  async generateFromHtml(html: string): Promise<Buffer> {
    const browser = await this.getBrowser();
    const page = await browser.newPage();
    try {
      // NGDEV-470: the export page may not run scripts or make any network request.
      await page.setJavaScriptEnabled(false);
      await page.setRequestInterception(true);
      page.on('request', (request) => {
        const url = request.url();
        if (url.startsWith('data:') || url === 'about:blank') {
          void request.continue();
        } else {
          if (envNogy(process.env, 'PDF_DEBUG') === '1') console.log(`[pdf] blocked request: ${url}`);
          void request.abort('blockedbyclient');
        }
      });
      await page.setContent(html, { waitUntil: 'load', timeout: 15_000 });
      const pdf = await page.pdf({
        format: 'A4',
        printBackground: true,
        displayHeaderFooter: true,
        headerTemplate: '<div></div>',
        footerTemplate:
          '<div style="font-size:9px;width:100%;text-align:center;color:#667085;padding-top:4px;">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>',
        margin: { top: '20mm', right: '15mm', bottom: '25mm', left: '15mm' },
      });
      return Buffer.from(pdf);
    } finally {
      await page.close();
    }
  }

  async shutdown(): Promise<void> {
    await this.browser?.close();
    this.browser = undefined;
  }
}

export const pdfGeneratorService = new PdfGeneratorService();
