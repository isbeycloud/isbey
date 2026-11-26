/*! @tradik/xslt-processor and @tradik/xslt3, BSD-3-Clause. https://github.com/spagu/XSLT-Processor */
import { XSLTProcessor } from '@tradik/xslt-processor';
import { DOMParser } from '@xmldom/xmldom';

self.onmessage = async ({ data }: MessageEvent<{ xml: string; xslt: string }>) => {
  try {
    const parser = new DOMParser();
    const source = parser.parseFromString(data.xml.replace(/^\uFEFF/, ''), 'application/xml');
    const stylesheet = parser.parseFromString(data.xslt.replace(/^\uFEFF/, ''), 'application/xml');
    const engine = new XSLTProcessor({ xsltVersion: 'auto' });
    if (Number(stylesheet.documentElement?.getAttribute('version')) >= 2) await XSLTProcessor.preload();
    // Synchronous import works on the supplied trees without fetching stylesheet resources.
    engine.importStylesheet(stylesheet as unknown as Document);
    self.postMessage(engine.transformToString(source as unknown as Document) || '');
  } catch {
    self.postMessage('');
  }
};
