/* Home Ground Facility app: reading a band's QR code (app v161).

   Joe, 29 November 2026: "Scanning bands in the app works only some of the time on iPhone, while
   the iPhone's own Camera app reads the same bands every time." iPhone Safari and Chrome have no
   BarcodeDetector, so the app fell back on jsQR, reading whole 640 x 480 frames once each. A band
   is thermal print, often curved round a leg, with almost no white border round the code.

   This reads with ZXing (zxing-cpp compiled to WebAssembly, zxing/), bundled here and never
   fetched from a CDN, in up to three passes:
     1. the picture as it is, ZXing trying harder, inverted and rotated;
     2. the same picture with its contrast stretched, for faded or dim thermal print;
     3. a fixed-threshold read of the stretched picture, for print so grey the first two miss it;
     4. for a photo only, jsQR (qr.js, already part of the app), which finds a code tilted away
        from the camera that ZXing misses (tests/qrbench.js, new bands tilted away: 0 of 4 with
        ZXing, 4 of 4 with this pass). Not on live frames: there it cost about 150 ms a frame
        and read nothing more.
   If ZXing cannot load (no WebAssembly, or the file never arrived), jsQR (qr.js) is used instead,
   trying normal and inverted.

   HGScanDecode.frame(source, crop)   one frame from the camera: the centre square only, which is
                                      what the guide box on screen shows. Resolves to text or ''.
   HGScanDecode.still(fileOrCanvas)   a photo, at full resolution, the whole picture.
   HGScanDecode.ready()               loads the reader; resolves to 'zxing' or 'jsqr'.        */
(function () {
  const BASE = (document.currentScript && document.currentScript.src) ? document.currentScript.src.replace(/[^/]*$/, '') : '';
  let loading = null, engine = '';
  const script = src => new Promise((ok, no) => {
    const s = document.createElement('script'); s.src = src; s.onload = ok;
    s.onerror = () => no(new Error('could not load ' + src)); document.head.appendChild(s);
  });
  function ready() {
    if (loading) return loading;
    loading = (async () => {
      try {
        if (!window.ZXingWASM) await script(BASE + 'zxing/zxing-reader.js');
        await window.ZXingWASM.prepareZXingModule({
          // The .wasm beside it, on this site: never the CDN the library would otherwise use.
          overrides: { locateFile: (path) => BASE + 'zxing/' + path },
          fireImmediately: true });
        engine = 'zxing';
      } catch (e) {
        if (!window.jsQR) await script(BASE + 'qr.js');
        engine = 'jsqr';
      }
      return engine;
    })();
    return loading;
  }
  const OPTS = { formats: ['QRCode'], maxNumberOfSymbols: 1, tryHarder: true, tryInvert: true, tryRotate: true, tryDownscale: true };
  /* Stretch the brightness so the darkest 2% is black and the lightest 2% white: faded thermal
     print, dim light and a grey band all come out as black on white. */
  function stretch(img) {
    const d = img.data, n = d.length / 4, hist = new Uint32Array(256);
    const lum = new Uint8ClampedArray(n);
    for (let i = 0, j = 0; j < n; i += 4, j++) { const y = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8; lum[j] = y; hist[y]++; }
    let lo = 0, hi = 255, acc = 0;
    for (; lo < 255 && (acc += hist[lo]) < n * 0.02; lo++);
    acc = 0; for (; hi > 0 && (acc += hist[hi]) < n * 0.02; hi--);
    const out = new ImageData(img.width, img.height), o = out.data, span = Math.max(1, hi - lo);
    for (let i = 0, j = 0; j < n; i += 4, j++) { const v = Math.max(0, Math.min(255, ((lum[j] - lo) * 255) / span)); o[i] = o[i + 1] = o[i + 2] = v; o[i + 3] = 255; }
    return out;
  }
  async function zx(img, extra) {
    const r = await window.ZXingWASM.readBarcodes(img, extra ? Object.assign({}, OPTS, extra) : OPTS);
    const hit = r && r.filter(x => x.isValid && x.text)[0];
    return hit ? hit.text : '';
  }
  function jq(img, inv) {
    const r = window.jsQR(img.data, img.width, img.height, { inversionAttempts: inv || 'attemptBoth' });
    return r ? String(r.data) : '';
  }
  let jqLoading = null;
  const loadJq = () => window.jsQR ? Promise.resolve() : (jqLoading = jqLoading || script(BASE + 'qr.js').catch(() => { jqLoading = null; }));
  /* Up to three passes (four for a photo); the first that reads wins. `how` says which, for the tests. */
  async function read(img, photo) {
    await ready();
    if (engine !== 'zxing') { const t = jq(img) || jq(stretch(img)); return { text: t, how: t ? 'jsqr' : '' }; }
    let t = await zx(img); if (t) return { text: t, how: 'zxing' };
    const s = stretch(img);
    t = await zx(s); if (t) return { text: t, how: 'zxing, contrast stretched' };
    t = await zx(s, { binarizer: 'FixedThreshold' }); if (t) return { text: t, how: 'zxing, fixed threshold' };
    if (photo) { await loadJq(); if (window.jsQR) { t = jq(img, 'dontInvert'); if (t) return { text: t, how: 'jsqr' }; } }   // ZXing has tried inverted already
    return { text: '', how: '' };
  }
  let cv = null, cx = null;
  const ctx2d = (w, h) => { if (!cv) { cv = document.createElement('canvas'); cx = cv.getContext('2d', { willReadFrequently: true }); }
    if (cv.width !== w) cv.width = w; if (cv.height !== h) cv.height = h; return cx; };
  /* The centre square of a frame: `crop` is its side as a share of the frame's shorter side. */
  function centre(src, w, h, crop) {
    const side = Math.round(Math.min(w, h) * (crop || 0.7)), sx = Math.round((w - side) / 2), sy = Math.round((h - side) / 2);
    const c = ctx2d(side, side); c.drawImage(src, sx, sy, side, side, 0, 0, side, side);
    return c.getImageData(0, 0, side, side);
  }
  async function frame(src, crop) {
    const w = src.videoWidth || src.naturalWidth || src.width, h = src.videoHeight || src.naturalHeight || src.height;
    if (!w || !h) return { text: '', how: '' };
    return read(centre(src, w, h, crop));
  }
  /* A photo is made no bigger than 2400 dots on its long side first. A 12-megapixel iPhone
     picture read three ways took seconds; at 2400 a band's code 5 in. away is still over 300
     dots across, plenty for ZXing. */
  const STILL_MAX = 2400;
  async function still(input) {
    let src = input;
    if (input instanceof Blob) src = await createImageBitmap(input, { imageOrientation: 'from-image' });
    const k = Math.min(1, STILL_MAX / Math.max(src.width, src.height)), w = Math.round(src.width * k), h = Math.round(src.height * k), c = ctx2d(w, h);
    c.imageSmoothingQuality = 'high'; c.drawImage(src, 0, 0, w, h); const r = await read(c.getImageData(0, 0, w, h), true);
    if (src !== input && src.close) src.close();
    return r;
  }
  window.HGScanDecode = { ready, frame, still, engine: () => engine, _stretch: stretch, _read: read };
})();
