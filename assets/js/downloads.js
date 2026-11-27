(function (window, document) {
  'use strict';

  async function download(url, filename = 'document.pdf') {
    const target = new URL(url, window.location.origin);
    if (target.origin !== window.location.origin || !/^\/api\/(blogs|documents)\/\d+\/download$/.test(target.pathname)) {
      throw new Error('The download link is invalid. Please try again.');
    }
    const response = await fetch(target.href, { credentials: 'same-origin' });
    if (!response.ok) throw new Error('The PDF could not be downloaded. Please try again.');
    if (!/^application\/pdf(?:;|$)/i.test(response.headers.get('content-type') || '')) {
      throw new Error('The server did not return a PDF. Please try again.');
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length < 5 || String.fromCharCode(...bytes.subarray(0, 5)) !== '%PDF-') {
      throw new Error('The PDF could not be prepared. Please try again.');
    }
    const objectUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = String(filename).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\.pdf$/i, '') + '.pdf';
    document.body.appendChild(anchor);
    try { anchor.click(); }
    finally {
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
    }
  }

  window.SiteDownloads = { download };
})(window, document);
