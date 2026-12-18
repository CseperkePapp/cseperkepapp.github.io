/*!
 * FlipShelf — a 3D bookshelf of PDFs. Spines face you, books wobble when hovered,
 * and the chosen one jumps off the shelf, spins to face you and opens as a Flipbook.
 * Needs flipbook.js loaded first. MIT licence.
 *
 *   FlipShelf.create(element, { books: [{ pdf: 'a.pdf', title: 'Spring catalogue' }, ...] });
 *
 * Spine titles use font (any CSS font-family, e.g. '"Playfair Display", serif') and fontWeight
 * (default 700). Both can also be set per book. The font must already be loaded on the page.
 *
 * Or with no script of your own:
 *   <div data-flipshelf='[{"pdf":"a.pdf","title":"Spring"},{"pdf":"b.pdf","title":"Summer"}]'
 *        data-font='Georgia, serif' data-font-weight="400"></div>
 */
(function (global) {
  'use strict';
  var FB = global.Flipbook;

  var CSS = [
    '.fs{position:relative}',
    '.fs-row{display:flex;align-items:flex-end;justify-content:safe center;padding:80px 32px 0;',
    'perspective:1500px;perspective-origin:50% 20%;overflow-x:auto;overflow-y:hidden;scrollbar-width:thin}',
    '.fs-group{display:flex;align-items:flex-end;flex:none;padding:0 30px;margin:0 auto}',
    '.fs-slot{all:unset;position:relative;flex:none;cursor:pointer;transform-style:preserve-3d;transform-origin:50% 100%;margin:0 -1px;',
    'transition:transform .6s cubic-bezier(.3,1.7,.5,1),margin .55s cubic-bezier(.3,1.6,.5,1)}',
    '.fs.fs-loose .fs-slot{margin:0 var(--cm)}',
    '.fs.fs-loose .fs-box{transform:rotateY(83deg)}',
    /* bookends: brass L-shaped stops that hug the row, and spring outward while browsing */
    '.fs-end{flex:none;position:relative;width:14px;height:var(--eh);z-index:2;transform-origin:50% 100%;',
    'transition:transform .65s cubic-bezier(.3,1.9,.5,1)}',
    /* metal: brushed micro-lines over a rounded-bar gradient, bevelled edges, and a light sweep when the shelf loosens */
    '.fs-end::before{content:"";position:absolute;inset:0;border-radius:9px 9px 1px 1px;',
    'background:repeating-linear-gradient(0deg,rgba(255,255,255,.035) 0 1px,rgba(0,0,0,0) 1px 3px,rgba(0,0,0,.03) 3px 4px),',
    'linear-gradient(90deg,var(--m1),var(--m3) 28%,var(--m5) 44%,var(--m4) 52%,var(--m2) 72%,var(--m1));',
    'box-shadow:0 8px 16px rgba(0,0,0,.5),inset 1.5px 0 0 rgba(255,255,255,.35),inset -2px 0 0 rgba(0,0,0,.35),inset 0 2px 0 rgba(255,255,255,.5)}',
    '.fs-end::after{content:"";position:absolute;bottom:0;width:48px;height:5px;border-radius:2px 2px 1px 1px;',
    'background:repeating-linear-gradient(90deg,rgba(255,255,255,.08) 0 1px,rgba(0,0,0,.06) 1px 2px),linear-gradient(var(--m5),var(--m3) 40%,var(--m1));',
    'box-shadow:0 3px 5px rgba(0,0,0,.5)}',
    '.fs-shine{position:absolute;inset:0;border-radius:9px 9px 1px 1px;pointer-events:none;',
    'background:linear-gradient(170deg,rgba(255,255,255,0) 35%,rgba(255,255,255,.75) 47%,rgba(255,255,255,0) 58%) no-repeat;',
    'background-size:100% 300%;background-position:0 -120%;mix-blend-mode:overlay}',
    '.fs.fs-loose .fs-shine{animation:fs-shine 1.2s cubic-bezier(.3,.6,.3,1) 1}',
    '@keyframes fs-shine{from{background-position:0 -120%}to{background-position:0 220%}}',
    '.fs-end-l::after{left:4px}.fs-end-r::after{right:4px}',
    '.fs-end-l{margin-right:2px}.fs-end-r{margin-left:2px}',
    '.fs.fs-loose .fs-end-l{transform:translateX(-22px) rotateZ(-5deg)}',
    '.fs.fs-loose .fs-end-r{transform:translateX(22px) rotateZ(5deg)}',
    '.fs-slot[data-lean=l]{transform:rotateZ(-3deg)}.fs-slot[data-lean=r]{transform:rotateZ(3deg)}',
    '.fs-slot[data-lean=L]{transform:rotateZ(-7deg)}.fs-slot[data-lean=R]{transform:rotateZ(7deg)}',
    '.fs-slot[data-gone]{visibility:hidden}',
    '.fs-slot:focus-visible{outline:2px solid currentColor;outline-offset:6px;border-radius:4px}',
    '.fs-wob{position:absolute;inset:0;transform-style:preserve-3d;transform-origin:50% 100%}',
    '.fs-slot:hover .fs-wob,.fs-slot:focus-visible .fs-wob{animation:fs-wob 1.9s ease-in-out infinite}',
    '@keyframes fs-wob{0%,100%{transform:none}25%{transform:rotateZ(-1.4deg) rotateY(5deg)}75%{transform:rotateZ(1.4deg) rotateY(-5deg)}}',
    '.fs-box{position:absolute;bottom:0;width:var(--w);height:var(--h);transform-style:preserve-3d;',
    'transform:rotateY(90deg);transition:transform .6s cubic-bezier(.3,1.9,.45,1)}',
    '.fs-slot:hover .fs-box,.fs-slot:focus-visible .fs-box{transform:translateY(-22px) translateZ(80px) rotateY(62deg)}',
    '.fs-box>*{position:absolute;-webkit-backface-visibility:hidden;backface-visibility:hidden}',
    '.fs-cover{inset:0;transform:translateZ(calc(var(--d)/2));background:#fff;overflow:hidden;border-radius:0 3px 3px 0}',
    '.fs-cover img{width:100%;height:100%;display:block;object-fit:cover}',
    '.fs-cover::after{content:"";position:absolute;inset:0;background:linear-gradient(100deg,rgba(0,0,0,.28),rgba(0,0,0,0) 8%,rgba(255,255,255,.18) 40%,rgba(255,255,255,0) 60%)}',
    '.fs-back{inset:0;transform:rotateY(180deg) translateZ(calc(var(--d)/2));background:var(--c);border-radius:3px 0 0 3px}',
    '.fs-spine,.fs-edge{top:0;height:var(--h);width:var(--d);left:calc((var(--w) - var(--d))/2)}',
    '.fs-spine{transform:rotateY(-90deg) translateZ(calc(var(--w)/2));color:var(--t);border-radius:3px;',
    'background:linear-gradient(90deg,rgba(0,0,0,.35),rgba(255,255,255,.16) 30%,rgba(255,255,255,.02) 60%,rgba(0,0,0,.35)),var(--c);',
    'display:flex;align-items:center;justify-content:space-between;flex-direction:column;padding:12px 0;box-sizing:border-box}',
    '.fs-spine b{writing-mode:vertical-rl;font:var(--fs-weight,700) clamp(9px,calc(var(--d)*.4),17px)/1 var(--fs-font,system-ui,sans-serif);letter-spacing:.02em;',
    'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-height:calc(var(--h) - 60px)}',
    '.fs-spine i{font:600 10px/1 system-ui,sans-serif;font-style:normal;opacity:.75;white-space:nowrap}',
    '.fs-spine::before,.fs-spine::after{content:"";position:absolute;left:0;right:0;height:2px;background:var(--t);opacity:.35}',
    '.fs-spine::before{top:8px}.fs-spine::after{bottom:8px}',
    '.fs-edge{transform:rotateY(90deg) translateZ(calc(var(--w)/2));background:repeating-linear-gradient(90deg,#f6f2e8 0 1px,#d9d3c4 1px 2px)}',
    '.fs-top,.fs-bot{left:0;width:var(--w);height:var(--d);top:calc((var(--h) - var(--d))/2);background:repeating-linear-gradient(0deg,#f6f2e8 0 1px,#d9d3c4 1px 2px)}',
    '.fs-top{transform:rotateX(90deg) translateZ(calc(var(--h)/2))}.fs-bot{transform:rotateX(-90deg) translateZ(calc(var(--h)/2))}',
    /* wooden shelf: a top surface the books stand on, and a front edge, both from a generated grain texture */
    '.fs-row{position:relative;z-index:1}',
    '.fs-plank{position:relative;margin:-9px 8px 0}',
    '.fs-plank-top{height:16px;border-radius:3px 3px 0 0;',
    'background:linear-gradient(rgba(0,0,0,.55),rgba(0,0,0,.12) 55%,rgba(255,255,255,.08)),var(--wood) 0 30%/auto 260% repeat-x}',
    '.fs-plank-front{height:26px;border-radius:0 0 4px 4px;',
    'background:linear-gradient(rgba(255,255,255,.32),rgba(255,255,255,.05) 2px,rgba(0,0,0,0) 45%,rgba(0,0,0,.4)),var(--wood) 0 0/auto 100% repeat-x;',
    'box-shadow:0 26px 36px -16px rgba(0,0,0,.8),0 2px 3px rgba(0,0,0,.4)}',
    '.fs-stage{position:fixed;inset:0;z-index:2147483000;perspective:1400px;pointer-events:none;visibility:hidden}',
    '.fs-stage.on{visibility:visible;pointer-events:auto}',
    '.fs-backdrop{position:absolute;inset:0;background:radial-gradient(ellipse at 50% 42%,rgba(46,48,52,.97),rgba(10,10,12,.985) 75%);opacity:0;transition:opacity .55s}',
    '.fs-stage.dim .fs-backdrop{opacity:1}',
    '.fs-stage .fs-viewer{position:absolute;inset:56px 0 0;opacity:0;color:#ddd}',
    '.fs-stage .fs-viewer.show{opacity:1}',
    '.fs-close{all:unset;position:absolute;top:10px;right:14px;height:40px;padding:0 16px;border-radius:999px;cursor:pointer;',
    'color:#fff;background:rgba(255,255,255,.12);font:600 14px/40px system-ui,sans-serif;opacity:0;transition:opacity .4s}',
    '.fs-close:hover{background:rgba(255,255,255,.22)}.fs-close:focus-visible{outline:2px solid #fff}',
    '.fs-stage.dim .fs-close{opacity:1}',
    '.fs-title{position:absolute;top:0;left:20px;right:140px;height:56px;display:flex;align-items:center;color:#fff;',
    'font:600 16px/1.2 var(--fs-font,system-ui,sans-serif);opacity:0;transition:opacity .4s;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.fs-stage.dim .fs-title{opacity:.85}',
    '.fs-flyer{position:absolute;transform-style:preserve-3d;transition:none!important}',
    '.fs-loading{width:40px;height:160px;border-radius:3px;background:rgba(255,255,255,.08);animation:fs-pulse 1s ease-in-out infinite alternate}',
    '@keyframes fs-pulse{to{opacity:.4}}',
    '@media (prefers-reduced-motion:reduce){.fs-slot:hover .fs-wob,.fs-slot:focus-visible .fs-wob{animation:none}.fs-box,.fs-slot,.fs-end{transition:none}}'
  ].join('');

  function mk(tag, cls, parent) { var e = document.createElement(tag); if (cls) e.className = cls; if (parent) parent.appendChild(e); return e; }
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  var reduced = function () { return global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches; };

  function toCanvas(img) {
    if (img instanceof HTMLCanvasElement) return img;
    var c = document.createElement('canvas');
    c.width = img.naturalWidth || img.width; c.height = img.naturalHeight || img.height;
    c.getContext('2d').drawImage(img, 0, 0);
    return c;
  }
  function average(canvas) {
    var c = document.createElement('canvas'); c.width = c.height = 6;
    var x = c.getContext('2d'); x.drawImage(canvas, 0, 0, 6, 6);
    var d = x.getImageData(0, 0, 6, 6).data, r = 0, g = 0, b = 0, n = d.length / 4;
    for (var i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    r = r / n * 0.8; g = g / n * 0.8; b = b / n * 0.8;   // a little deeper than the cover
    return { css: 'rgb(' + (r | 0) + ',' + (g | 0) + ',' + (b | 0) + ')', light: 0.299 * r + 0.587 * g + 0.114 * b > 150 };
  }

  var MATERIALS = {
    walnut: { wood: ['#5b3a22', '#2f1c0f', '#8a5f3b'], metal: ['#5e4519', '#a47f3a', '#c9a456', '#e6c77d', '#fff0c4'] },
    oak: { wood: ['#b88752', '#7d5530', '#dcb27c'], metal: ['#4b5259', '#8a939c', '#b9c1c8', '#dde3e8', '#ffffff'] },
    ebony: { wood: ['#2b2220', '#110c0a', '#4d3b33'], metal: ['#5a2a16', '#a2553a', '#cf7c58', '#eba584', '#ffe0cc'] }
  };

  // Seamless wood-grain strip drawn on a canvas (cached per palette)
  var woodCache = {};
  function woodTexture(c) {
    var key = c.join();
    if (woodCache[key]) return woodCache[key];
    var W = 900, H = 90, cv = document.createElement('canvas'), x = cv.getContext('2d');
    cv.width = W; cv.height = H;
    var seed = 7; function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
    x.fillStyle = c[0]; x.fillRect(0, 0, W, H);
    // broad colour bands
    for (var b = 0; b < 7; b++) {
      var y0 = rnd() * H, g = x.createLinearGradient(0, y0 - 14, 0, y0 + 14);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.5, rnd() > 0.5 ? c[1] + '88' : c[2] + '77'); g.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = g; x.fillRect(0, y0 - 14, W, 28);
    }
    // fine grain lines: sums of sines with whole periods across the width, so the strip tiles seamlessly
    for (var i = 0; i < 95; i++) {
      var yb = rnd() * H, k1 = 1 + (rnd() * 3 | 0), k2 = 3 + (rnd() * 5 | 0), a1 = 1 + rnd() * 4, a2 = rnd() * 1.4, p1 = rnd() * 6.28, p2 = rnd() * 6.28;
      x.beginPath();
      for (var px = 0; px <= W; px += 6) {
        var t = px / W * 6.2832, yy = yb + a1 * Math.sin(k1 * t + p1) + a2 * Math.sin(k2 * t + p2);
        if (px) x.lineTo(px, yy); else x.moveTo(px, yy);
      }
      x.strokeStyle = (rnd() > 0.3 ? c[1] : c[2]) + (rnd() > 0.5 ? 'aa' : '55');
      x.lineWidth = 0.6 + rnd() * 1.6;
      x.stroke();
    }
    // a couple of knots (drawn twice across the seam)
    for (var kn = 0; kn < 2; kn++) {
      var kx = 150 + rnd() * 600, ky = 20 + rnd() * 50;
      for (var dx = -W; dx <= W; dx += W) for (var r = 9; r > 0; r -= 1.5) {
        x.beginPath(); x.ellipse(kx + dx, ky, r * 2.6, r * 0.8, 0, 0, 6.2832);
        x.strokeStyle = c[1] + (r < 3 ? 'cc' : '55'); x.lineWidth = r < 3 ? 2 : 1; x.stroke();
      }
    }
    return (woodCache[key] = cv.toDataURL('image/jpeg', 0.85));
  }

  function FlipShelf(el, opts) {
    this.el = el;
    this.opts = Object.assign({ bookHeight: 240, flipbook: {}, books: [] }, opts || {});
    // spine thickness in px at bookHeight 240: min..max over minPages..maxPages (log scale)
    this.opts.spine = Object.assign({ min: 15, max: 78, minPages: 4, maxPages: 400, curve: 0.9 }, this.opts.spine || {});
    this.books = [];
    this.busy = false;
    var self = this;
    if (!document.getElementById('fs-css')) { var st = mk('style'); st.id = 'fs-css'; st.textContent = CSS; document.head.appendChild(st); }
    el.classList.add('fs');
    this.row = mk('div', 'fs-row', el);
    this.group = mk('div', 'fs-group', this.row);
    this.group.style.setProperty('--eh', Math.round(this.opts.bookHeight * 0.62) + 'px');
    var endL = mk('div', 'fs-end fs-end-l', this.group);
    this.endR = mk('div', 'fs-end fs-end-r', this.group);
    [endL, this.endR].forEach(function (e) { e.setAttribute('aria-hidden', 'true'); mk('span', 'fs-shine', e); });
    var plank = mk('div', 'fs-plank', el);
    mk('div', 'fs-plank-top', plank); mk('div', 'fs-plank-front', plank);
    this.setMaterial(this.opts.material || 'walnut');
    this.setFont(this.opts.font, this.opts.fontWeight);
    this.row.addEventListener('pointerenter', function () { el.classList.add('fs-loose'); });
    this.row.addEventListener('pointerleave', function () { if (!self.open) el.classList.remove('fs-loose'); });
    this._key = function (e) { if (e.key === 'Escape' && self.open) self.close(); };
    document.addEventListener('keydown', this._key);
    this.opts.books.forEach(function (b) { self.add(b); });
  }

  FlipShelf.prototype = {
    // 'walnut' (with brass), 'oak' (with steel), 'ebony' (with copper), or { wood: [base, dark, light], metal: [5 stops dark..bright] }
    setMaterial: function (m) {
      var p = typeof m === 'string' ? MATERIALS[m] || MATERIALS.walnut : m;
      this.el.style.setProperty('--wood', 'url(' + woodTexture(p.wood) + ')');
      for (var i = 0; i < 5; i++) this.el.style.setProperty('--m' + (i + 1), p.metal[i]);
      this.material = m;
    },

    // shelf-wide spine font: any CSS font-family string and weight; null keeps the default (system-ui, 700)
    setFont: function (family, weight) {
      var set = function (el, k, v) { if (v != null && v !== '') el.style.setProperty(k, String(v)); else el.style.removeProperty(k); };
      set(this.el, '--fs-font', family); set(this.el, '--fs-weight', weight);
    },

    add: function (b) {
      var self = this, book = { opts: b, title: b.title || (typeof b.pdf === 'string' ? decodeURIComponent(b.pdf.split('/').pop().replace(/\.pdf$/i, '')) : 'Untitled') };
      this.books.push(book);
      var slot = book.slot = mk('button', 'fs-slot');
      this.group.insertBefore(slot, this.endR);
      slot.type = 'button';
      slot.setAttribute('aria-label', 'Open ' + book.title);
      slot.style.width = '40px'; slot.style.height = (this.opts.bookHeight + 8) + 'px';
      var ph = mk('div', 'fs-loading', slot); ph.style.height = this.opts.bookHeight + 'px';
      var srcP = b.source ? Promise.resolve(b.source)
        : b.pdf ? FB.pdfSource(b.pdf, { pdfjsBase: this.opts.flipbook.pdfjsBase })
        : b.images ? FB.imageSource(b.images) : Promise.reject(new Error('No pdf'));
      book.ready = srcP.then(function (src) {
        book.src = src;
        return src.render(0, 420);
      }).then(function (img) {
        var c = toCanvas(img), col = average(c);
        book.cover = c.toDataURL('image/jpeg', 0.86);
        slot.removeChild(ph);
        self._build(book, col);
      }).catch(function (err) {
        ph.style.background = 'rgba(255,80,80,.25)';
        slot.title = 'Could not open ' + book.title;
        console.warn('FlipShelf:', err);
      });
      slot.addEventListener('click', function () { if (book.box) self.openBook(book); });
      slot.addEventListener('pointerenter', function () { self._lean(book, 'hover'); });
      slot.addEventListener('pointerleave', function () { self._lean(book, null); });
      slot.addEventListener('focus', function () { if (slot.matches(':focus-visible')) { self._lean(book, 'hover'); self.el.classList.add('fs-loose'); } });
      slot.addEventListener('blur', function () { self._lean(book, null); if (!self.open && !self.row.matches(':hover')) self.el.classList.remove('fs-loose'); });
      return book.ready;
    },

    _build: function (book, col) {
      var H = this.opts.bookHeight, W = H * (book.src.aspect || 0.7071);
      // Spine thickness symbolises size: log scale of page count, clamped both ways, so a
      // 4-page leaflet still reads as a book and a 400-page tome doesn't swallow the shelf.
      var sp0 = this.opts.spine, k = H / 240;
      var t = clamp(Math.log(book.src.count / sp0.minPages) / Math.log(sp0.maxPages / sp0.minPages), 0, 1);
      var D = (sp0.min + (sp0.max - sp0.min) * Math.pow(t, sp0.curve)) * k;
      book.dims = { w: W, h: H, d: D };
      var slot = book.slot;
      slot.style.width = Math.round(D) + 'px';
      slot.style.setProperty('--cm', Math.round(W * 0.06 + 3) + 'px');
      var wob = mk('div', 'fs-wob', slot);
      var box = book.box = mk('div', 'fs-box', wob);
      box.style.cssText = '--w:' + W + 'px;--h:' + H + 'px;--d:' + D + 'px;--c:' + col.css + ';--t:' + (col.light ? '#141414' : '#fbf8f1') +
        ';left:' + ((parseFloat(slot.style.width) - W) / 2) + 'px';
      var cover = mk('div', 'fs-cover', box), img = mk('img', '', cover);
      img.src = book.cover; img.alt = '';
      mk('div', 'fs-back', box);
      var sp = mk('div', 'fs-spine', box);
      mk('i', '', sp);
      var tb = mk('b', '', sp);
      tb.textContent = book.title;
      if (book.opts.font) tb.style.setProperty('--fs-font', book.opts.font);
      if (book.opts.fontWeight != null) tb.style.setProperty('--fs-weight', String(book.opts.fontWeight));
      mk('i', '', sp).textContent = D >= 24 ? book.src.count + ' p' : D >= 17 ? String(book.src.count) : '';
      mk('div', 'fs-edge', box); mk('div', 'fs-top', box); mk('div', 'fs-bot', box);
    },

    // neighbours lean away from a hovered book, and into the gap of an open one
    _lean: function (book, mode) {
      if (this.open && mode !== 'gap' && mode !== 'clear') return;
      var i = this.books.indexOf(book), prev = this.books[i - 1], next = this.books[i + 1];
      var a = mode === 'gap' ? ['R', 'L'] : mode === 'hover' ? ['l', 'r'] : [null, null];
      [[prev, a[0]], [next, a[1]]].forEach(function (p) {
        if (!p[0]) return;
        if (p[1]) p[0].slot.setAttribute('data-lean', p[1]); else p[0].slot.removeAttribute('data-lean');
      });
    },

    _stage: function () {
      if (this.stage) return this.stage;
      var self = this, st = this.stage = mk('div', 'fs-stage', document.body);
      st.setAttribute('role', 'dialog');
      st.setAttribute('aria-modal', 'true');
      st.addEventListener('keydown', function (e) {   // keep Tab inside the open book
        if (e.key !== 'Tab') return;
        var f = [].filter.call(st.querySelectorAll('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])'),
          function (n) { return !n.disabled && n.offsetParent !== null; });
        if (!f.length) return;
        var a = f[0], z = f[f.length - 1];
        if (e.shiftKey && document.activeElement === a) { z.focus(); e.preventDefault(); }
        else if (!e.shiftKey && document.activeElement === z) { a.focus(); e.preventDefault(); }
      });
      mk('div', 'fs-backdrop', st);
      this.titleEl = mk('div', 'fs-title', st);
      this.viewerEl = mk('div', 'fs-viewer', st);
      var close = this.closeBtn = mk('button', 'fs-close', st);
      close.type = 'button'; close.textContent = 'Back to shelf';
      close.addEventListener('click', function () { self.close(); });
      this.viewer = FB.create(this.viewerEl, Object.assign({ tilt: 0.14 }, this.opts.flipbook, { entrance: 'none' }));
      return st;
    },

    // the over-the-top flight: off the shelf, up and round, and down onto the cover's spot
    _frames: function (book, target) {
      var r = book.slot.getBoundingClientRect(), d = book.dims;
      var cx = r.left + r.width / 2, cy = r.bottom - d.h / 2;
      var tx = target.x + target.w / 2 - cx, ty = target.y + target.h / 2 - cy, s = target.h / d.h;
      var mx = tx * 0.55, my = Math.min(ty, 0) * 0.6 - 150;
      return {
        left: cx - d.w / 2, top: cy - d.h / 2,
        frames: [
          { transform: 'translate3d(0,-22px,80px) rotateY(62deg)', offset: 0 },
          { transform: 'translate3d(0,-40px,220px) rotateY(84deg) rotateZ(-5deg)', offset: 0.16, easing: 'cubic-bezier(.2,.7,.3,1)' },
          { transform: 'translate3d(' + mx + 'px,' + my + 'px,340px) rotateY(-30deg) rotateZ(9deg) scale(' + s * 0.75 + ')', offset: 0.46, easing: 'cubic-bezier(.4,0,.2,1)' },
          { transform: 'translate3d(' + tx + 'px,' + ty + 'px,60px) rotateY(12deg) rotateZ(-3deg) scale(' + s * 1.1 + ')', offset: 0.7, easing: 'cubic-bezier(.3,0,.3,1)' },
          { transform: 'translate3d(' + tx + 'px,' + ty + 'px,0) rotateY(-5deg) rotateZ(1deg) scale(' + s * 0.96 + ')', offset: 0.86 },
          { transform: 'translate3d(' + tx + 'px,' + ty + 'px,0) rotateY(0deg) rotateZ(0deg) scale(' + s + ')', offset: 1 }
        ]
      };
    },

    openBook: function (book) {
      if (this.busy || this.open) return;
      this.busy = true;
      var self = this, st = this._stage(), quick = reduced();
      this.el.classList.add('fs-loose');
      st.classList.add('on');
      this.titleEl.textContent = book.title;
      this.titleEl.style.setProperty('--fs-font', book.opts.font || this.el.style.getPropertyValue('--fs-font') || 'system-ui,sans-serif');
      st.setAttribute('aria-label', book.title);
      this.viewerEl.classList.remove('show');
      return this.viewer.load({ source: book.src, page: 0 }).then(function () {
        self.open = book;
        var target = self.viewer.pageRect(0) || { x: innerWidth / 2 - 150, y: innerHeight / 2 - 200, w: 300, h: 400 };
        var f = self._frames(book, target);
        var flyer = self.flyer = book.box.cloneNode(true);
        flyer.classList.add('fs-flyer');
        flyer.style.left = f.left + 'px'; flyer.style.top = f.top + 'px';
        st.appendChild(flyer);
        book.slot.setAttribute('data-gone', '');
        self._lean(book, 'clear');
        self._lean(book, 'gap');
        requestAnimationFrame(function () { st.classList.add('dim'); });
        var anim = flyer.animate(f.frames, { duration: quick ? 1 : 1350, fill: 'forwards' });
        self._anim = anim;
        return anim.finished;
      }).then(function () {
        self.viewerEl.classList.add('show');
        self.flyer.remove();
        if (!quick) self.viewerEl.animate([{ transform: 'scale(1.045)' }, { transform: 'scale(.99)' }, { transform: 'none' }],
          { duration: 420, easing: 'cubic-bezier(.3,1.6,.5,1)' });
        self.viewerEl.focus();
        return wait(quick ? 0 : 160);
      }).then(function () {
        self.viewer.next();           // the cover swings open
        self.busy = false;
      }).catch(function (e) { self.busy = false; console.warn(e); });
    },

    close: function () {
      var book = this.open;
      if (!book || this.busy) return;
      this.busy = true;
      var self = this, v = this.viewer, st = this.stage, quick = reduced();
      var settle = function () {     // wait for any page turn to finish (max ~3 s)
        return new Promise(function (res) {
          var t0 = Date.now();
          (function poll() { if (!v.flip || Date.now() - t0 > 3000) res(); else setTimeout(poll, 50); })();
        });
      };
      if (v.flip) v._commit(true);
      var closing = Promise.resolve();
      if (v.spread > 0 && !quick) {   // shut the book first, with one real page turn
        if (v.spread > 1) v.goTo(1);
        v.prev();
        closing = wait(60).then(settle);
      } else v.goTo(0);
      return closing.then(function () {
        if (v.flip) v._commit(true);
        var target = v.pageRect(0) || { x: innerWidth / 2 - 150, y: innerHeight / 2 - 200, w: 300, h: 400 };
        var f = self._frames(book, target);
        var flyer = book.box.cloneNode(true);
        flyer.classList.add('fs-flyer');
        flyer.style.left = f.left + 'px'; flyer.style.top = f.top + 'px';
        st.appendChild(flyer);
        self.viewerEl.classList.remove('show');
        st.classList.remove('dim');
        var anim = flyer.animate(f.frames, { duration: quick ? 1 : 1150, fill: 'forwards', direction: 'reverse' });
        return anim.finished.then(function () { return flyer; });
      }).then(function (flyer) {
        book.slot.removeAttribute('data-gone');
        flyer.remove();
        st.classList.remove('on');
        self._lean(book, 'clear');
        self.open = null;
        if (!self.row.matches(':hover')) self.el.classList.remove('fs-loose');
        book.slot.focus({ preventScroll: true });
      }).catch(function (e) {
        console.warn(e);
        book.slot.removeAttribute('data-gone');
        st.classList.remove('on', 'dim');
        self.open = null;
      }).then(function () { self.busy = false; });
    },

    destroy: function () {
      document.removeEventListener('keydown', this._key);
      if (this.viewer) this.viewer.destroy();
      if (this.stage) this.stage.remove();
      this.el.innerHTML = '';
    }
  };

  FlipShelf.create = function (el, opts) { return new FlipShelf(typeof el === 'string' ? document.querySelector(el) : el, opts); };

  function auto() {
    var nodes = document.querySelectorAll('[data-flipshelf]:not(.fs)');
    for (var i = 0; i < nodes.length; i++) {
      var books = [];
      try { books = JSON.parse(nodes[i].getAttribute('data-flipshelf')); } catch (e) { console.warn('FlipShelf: data-flipshelf is not valid JSON'); }
      FlipShelf.create(nodes[i], { books: books, bookHeight: +nodes[i].getAttribute('data-book-height') || 240, material: nodes[i].getAttribute('data-material') || 'walnut',
        font: nodes[i].getAttribute('data-font'), fontWeight: nodes[i].getAttribute('data-font-weight') });
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', auto); else setTimeout(auto, 0);

  global.FlipShelf = FlipShelf;
})(window);
