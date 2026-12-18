/*!
 * Flipbook — a WebGL page-turning viewer for PDFs and images.
 * No dependencies except PDF.js (loaded on demand from cdnjs, or from `pdfjsBase`).
 *
 *   const book = Flipbook.create(element, { pdf: 'magazine.pdf' });
 *   book.next(); book.prev(); book.goTo(5); book.on('change', e => ...);
 *
 * Or with no script of your own:
 *   <div data-flipbook-pdf="magazine.pdf" style="height:640px"></div>
 *   <script src="flipbook.js"><\/script>  (closing tag escaped so this file can be inlined)
 *
 * MIT licence.
 */
(function (global) {
  'use strict';

  var PDFJS_VERSION = '3.11.174';
  var PDFJS_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/' + PDFJS_VERSION + '/';

  /* ------------------------------------------------------------------ */
  /* Page sources: { count, aspect, render(index, widthPx) -> Promise<TexImageSource> } */

  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = res;
      s.onerror = function () { rej(new Error('Could not load ' + src)); };
      document.head.appendChild(s);
    });
  }

  function loadPdfjs(base) {
    var ready = global.pdfjsLib ? Promise.resolve() : loadScript(base + 'pdf.min.js');
    return ready.then(function () {
      var lib = global.pdfjsLib;
      if (!lib) throw new Error('PDF.js did not load');
      if (!lib.GlobalWorkerOptions.workerSrc && !lib.GlobalWorkerOptions.workerPort) {
        lib.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.js';
      }
      return lib;
    });
  }

  function pdfSource(input, opts) {
    return loadPdfjs(opts.pdfjsBase || PDFJS_CDN).then(function (lib) {
      var params = { isEvalSupported: false };
      if (typeof input === 'string' || input instanceof URL) params.url = String(input);
      else params.data = input instanceof ArrayBuffer ? new Uint8Array(input) : input;
      var task = lib.getDocument(params);
      if (opts.onProgress) task.onProgress = function (p) { opts.onProgress(p.loaded, p.total); };
      return task.promise;
    }).then(function (doc) {
      return doc.getPage(1).then(function (first) {
        var v = first.getViewport({ scale: 1 });
        var chain = Promise.resolve();
        return {
          count: doc.numPages,
          aspect: v.width / v.height,
          render: function (i, width) {
            var job = chain.then(function () {
              return doc.getPage(i + 1).then(function (page) {
                var base = page.getViewport({ scale: 1 });
                var vp = page.getViewport({ scale: width / base.width });
                var c = document.createElement('canvas');
                c.width = Math.max(1, Math.round(vp.width));
                c.height = Math.max(1, Math.round(vp.height));
                var ctx = c.getContext('2d');
                ctx.fillStyle = '#fff';
                ctx.fillRect(0, 0, c.width, c.height);
                return page.render({ canvasContext: ctx, viewport: vp }).promise.then(function () { return c; });
              });
            });
            chain = job.catch(function () {});
            return job;
          },
          destroy: function () { doc.destroy(); }
        };
      });
    });
  }

  function imageSource(urls) {
    function load(u) {
      return new Promise(function (res, rej) {
        var im = new Image();
        im.crossOrigin = 'anonymous';
        im.onload = function () { res(im); };
        im.onerror = function () { rej(new Error('Could not load ' + u)); };
        im.src = u;
      });
    }
    return load(urls[0]).then(function (first) {
      return {
        count: urls.length,
        aspect: first.naturalWidth / first.naturalHeight,
        render: function (i) { return i === 0 ? Promise.resolve(first) : load(urls[i]); }
      };
    });
  }

  /* ------------------------------------------------------------------ */
  /* Small matrix helpers (column-major, like WebGL) */

  function perspective(fovy, aspect, near, far) {
    var f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
  }
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function norm(a) { var l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function lookAt(e, c, up) {
    var z = norm(sub(e, c)), x = norm(cross(up, z)), y = cross(z, x);
    return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1]);
  }
  function mul(a, b) {
    var o = new Float32Array(16);
    for (var i = 0; i < 4; i++) for (var j = 0; j < 4; j++) {
      var s = 0;
      for (var k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k];
      o[i * 4 + j] = s;
    }
    return o;
  }
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function smooth(t) { return t * t * (3 - 2 * t); }

  /* ------------------------------------------------------------------ */
  /* Shaders */

  var VS = [
    'attribute vec3 aPos; attribute vec3 aNor; attribute vec2 aUV;',
    'uniform mat4 uMVP; uniform vec3 uOffset;',
    'varying vec2 vUV; varying vec3 vNor; varying vec3 vPos;',
    'void main(){ vUV=aUV; vNor=aNor; vPos=aPos+uOffset; gl_Position=uMVP*vec4(vPos,1.0); }'
  ].join('\n');

  // vUV.x is always "distance from the spine" (0..1); uMirror flips texture sampling for left-hand pages.
  var FS = [
    'precision mediump float;',
    'uniform sampler2D uTex; uniform float uMirror; uniform vec3 uLight; uniform float uFlat;',
    'uniform vec4 uShadow; uniform float uShadowK; uniform float uTint; uniform float uGutter;',
    'uniform float uSpec; uniform vec3 uEye;',
    'varying vec2 vUV; varying vec3 vNor; varying vec3 vPos;',
    'void main(){',
    '  vec2 uv = vec2(uMirror > 0.5 ? 1.0 - vUV.x : vUV.x, vUV.y);',
    '  vec3 col = texture2D(uTex, uv).rgb * uTint;',
    '  vec3 n = normalize(vNor); if (!gl_FrontFacing) n = -n;',
    '  float shade = (0.6 + 0.4 * max(dot(n, uLight), 0.0)) / uFlat;',
    '  float g = 1.0 - uGutter * (0.38 * exp(-vUV.x * 30.0) + 0.08 * exp(-vUV.x * 6.0));',
    '  float edge = mix(uShadow.x, uShadow.y, vUV.y);',
    '  float d = (vPos.x - edge) * uShadow.z;',
    '  float s = d > 0.0 ? 1.0 - uShadow.w * exp(-d * uShadowK) : 1.0;',
    '  vec3 h = normalize(uLight + normalize(uEye - vPos));',
    '  float sp = uSpec * pow(max(dot(n, h), 0.0), 48.0);',
    '  gl_FragColor = vec4(col * shade * g * s + sp, 1.0);',
    '}'
  ].join('\n');

  var SHADOW_VS = [
    'attribute vec3 aPos; uniform mat4 uMVP; uniform vec4 uRect; uniform float uSoft;',
    'varying highp vec2 vP;',
    'void main(){ vec2 p = mix(uRect.xy - uSoft, uRect.zw + uSoft, aPos.xy); vP = p;',
    '  gl_Position = uMVP * vec4(p, -0.004, 1.0); }'
  ].join('\n');
  var SHADOW_FS = [
    'precision mediump float; uniform highp vec4 uRect; uniform highp float uSoft; uniform float uAlpha; varying highp vec2 vP;',
    'void main(){ vec2 c=(uRect.xy+uRect.zw)*0.5; vec2 hs=(uRect.zw-uRect.xy)*0.5;',
    '  vec2 q=abs(vP-c)-hs; float d=length(max(q,0.0))+min(max(q.x,q.y),0.0);',
    '  float a=uAlpha*(1.0-smoothstep(-uSoft*0.3,uSoft,d)); gl_FragColor=vec4(0.0,0.0,0.0,a); }'
  ].join('\n');

  /* ------------------------------------------------------------------ */
  /* UI styles (injected once; override with your own CSS) */

  var CSS = [
    '.fbk{position:relative;overflow:hidden;outline:none;-webkit-user-select:none;user-select:none}',
    '.fbk canvas{position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:pan-y}',
    '.fbk-bar{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);display:flex;align-items:center;gap:4px;',
    'padding:4px;border-radius:999px;background:rgba(20,20,22,.72);color:#fff;font:500 14px/1 system-ui,sans-serif;',
    '-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);box-shadow:0 4px 18px rgba(0,0,0,.25)}',
    '.fbk-bar button{all:unset;cursor:pointer;width:40px;height:40px;border-radius:50%;display:grid;place-items:center}',
    '.fbk-bar button:hover{background:rgba(255,255,255,.14)}',
    '.fbk-bar button:focus-visible{outline:2px solid #fff;outline-offset:-2px}',
    '.fbk-bar button:disabled{opacity:.35;cursor:default;background:none}',
    '.fbk-bar svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}',
    '.fbk-count{min-width:76px;text-align:center;font-variant-numeric:tabular-nums}',
    '.fbk-msg{position:absolute;inset:0;display:grid;place-items:center;text-align:center;padding:24px;',
    'color:inherit;font:15px/1.5 system-ui,sans-serif;pointer-events:none}',
    '.fbk-msg[hidden]{display:none}',
    '.fbk canvas{transition:filter .9s ease}',
    '.fbk.fbk-film canvas{filter:sepia(.75) contrast(1.2) brightness(.92);transition:none}',
    '.fbk.fbk-film::after{content:"";position:absolute;inset:0;pointer-events:none;',
    'background:radial-gradient(ellipse at center,rgba(0,0,0,0) 38%,rgba(0,0,0,.62) 100%);animation:fbk-flicker .11s steps(2) infinite}',
    '@keyframes fbk-flicker{50%{opacity:.78}}'
  ].join('');

  var ICON = {
    prev: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
    next: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
    full: '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>'
  };

  /* ------------------------------------------------------------------ */

  var NU = 48, NV = 24;           // turning-page mesh resolution
  var LIGHT = norm([-0.35, 0.5, 1.0]);

  function Flipbook(el, opts) {
    this.opts = Object.assign({
      cover: true,        // first page shown alone, like a magazine cover
      tilt: 0.2,          // camera tilt in radians (0 = flat top-down)
      curl: 1.25,         // how much the page bends while turning
      ui: true,           // built-in prev / next / fullscreen bar
      keyboard: true,
      peek: true,         // corner lifts when hovered with a mouse
      duration: 0.75,     // rough seconds for a page turn
      maxTexture: 2048,
      stackEdges: false,  // true = draw a hint of the paper stack beside the pages
      entrance: 'none',   // 'spin' = old-film newspaper spin-in when the book scrolls into view
      entranceTime: 1.7,  // seconds
      page: 0             // start page (0-based)
    }, opts || {});
    this.el = el;
    this.handlers = {};
    this.src = null;
    this.W = 0.7071;
    this.spread = 0;
    this.flip = null;
    this.tex = new Map();
    this.dirty = true;
    this._raf = 0;
    this._last = 0;
    this._loop = this._loop.bind(this);
    this._setup();
    if (this.opts.source || this.opts.pdf || this.opts.images) this.load(this.opts);
  }

  Flipbook.prototype = {
    /* ---------- public API ---------- */
    on: function (name, fn) { (this.handlers[name] = this.handlers[name] || []).push(fn); return this; },
    next: function () { this._turn(1); },
    prev: function () { this._turn(-1); },
    goTo: function (page) {
      if (!this.src) { this.opts.page = page; return; }
      this.flip = null;
      this.spread = clamp(Math.floor((page + this._off()) / 2), 0, this._max());
      this._changed();
    },
    get pageCount() { return this.src ? this.src.count : 0; },
    get visiblePages() {
      var l = this._left(this.spread), r = this._right(this.spread), out = [];
      if (this._has(l)) out.push(l);
      if (this._has(r)) out.push(r);
      return out;
    },

    load: function (o) {
      var self = this, id = this._loadId = (this._loadId || 0) + 1;
      if (!this.gl) return Promise.reject(new Error('WebGL is not available'));
      this._msg('Loading…');
      this._clearTextures();
      if (this.src && this.src.destroy && this._ownSrc) this.src.destroy();
      this.src = null;
      this._ownSrc = !o.source;
      var p;
      if (o.source) p = Promise.resolve(o.source);
      else if (o.pdf) p = pdfSource(o.pdf, {
        pdfjsBase: this.opts.pdfjsBase,
        onProgress: function (got, total) {
          if (id === self._loadId) self._msg(total ? 'Loading… ' + Math.round(got / total * 100) + '%' : 'Loading… ' + Math.round(got / 1024) + ' KB');
        }
      });
      else if (o.images) p = imageSource(o.images);
      else p = Promise.reject(new Error('Nothing to show: pass pdf, images or source'));
      var own = this._ownSrc;
      return p.then(function (src) {
        if (id !== self._loadId) {     // a newer load() won; drop this one quietly
          if (own && src && src.destroy) src.destroy();
          return;
        }
        self.src = src;
        self.W = src.aspect || 0.7071;
        self._buildStatic();
        self.flip = null;
        self.spread = clamp(Math.floor(((o.page != null ? o.page : self.opts.page) + self._off()) / 2), 0, self._max());
        self._msg('');
        self._armEntrance();
        self._resize();
        self._changed();
        self._emit('load', { pageCount: src.count });
      }).catch(function (err) {
        if (id !== self._loadId) return;
        self._msg('Could not open this document. ' + (err && err.message ? err.message : ''));
        self._emit('error', err);
        throw err;
      });
    },

    // Screen rectangle (viewport css px) of a page while the book is at rest, or null if not visible.
    pageRect: function (page) {
      if (!this.src || !this.gl) return null;
      var s = this.spread, side = page === this._right(s) ? 1 : page === this._left(s) ? -1 : 0;
      if (!side) return null;
      this._camera(this._center(s));
      var m = this.mvp, W = this.W, r = this.el.getBoundingClientRect();
      var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      [[0, -0.5], [0, 0.5], [side * W, -0.5], [side * W, 0.5]].forEach(function (q) {
        var cx = m[0] * q[0] + m[4] * q[1] + m[12], cy = m[1] * q[0] + m[5] * q[1] + m[13], cw = m[3] * q[0] + m[7] * q[1] + m[15];
        var px = (cx / cw + 1) / 2 * r.width, py = (1 - cy / cw) / 2 * r.height;
        x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
      });
      return { x: r.left + x0, y: r.top + y0, w: x1 - x0, h: y1 - y0 };
    },

    playEntrance: function () {
      this._intro = { wait: true, seen: true, seenAt: performance.now() };
      this._kick();
    },

    _armEntrance: function () {
      var self = this, reduce = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (this.opts.entrance !== 'spin' || reduce) { this._intro = null; return; }
      this._intro = { wait: true, seen: false };
      if (this._io) this._io.disconnect();
      if (!global.IntersectionObserver) { this.playEntrance(); return; }
      this._io = new IntersectionObserver(function (es) {
        if (es[0].isIntersecting && self._intro && !self._intro.seen) {
          self._intro.seen = true; self._intro.seenAt = performance.now();
          self._io.disconnect(); self._kick();
        }
      }, { threshold: 0.35 });
      this._io.observe(this.el);
    },

    destroy: function () {
      this._io && this._io.disconnect();
      cancelAnimationFrame(this._raf);
      this._ro && this._ro.disconnect();
      this._clearTextures();
      this.el.innerHTML = '';
      this.el.classList.remove('fbk');
    },

    /* ---------- page maths ---------- */
    _off: function () { return this.opts.cover ? 1 : 0; },
    _max: function () { return this.src ? Math.floor((this.src.count - 1 + this._off()) / 2) : 0; },
    _left: function (s) { return 2 * s - this._off(); },
    _right: function (s) { return 2 * s + 1 - this._off(); },
    _has: function (p) { return !!this.src && p >= 0 && p < this.src.count; },
    _center: function (s) {
      var l = this._has(this._left(s)), r = this._has(this._right(s));
      return l && r ? 0 : r ? this.W / 2 : l ? -this.W / 2 : 0;
    },

    /* ---------- setup ---------- */
    _setup: function () {
      var self = this, el = this.el;
      if (!document.getElementById('fbk-css')) {
        var st = document.createElement('style');
        st.id = 'fbk-css';
        st.textContent = CSS;
        document.head.appendChild(st);
      }
      el.classList.add('fbk');
      if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
      if (this.opts.keyboard && !el.hasAttribute('tabindex')) el.tabIndex = 0;

      var c = this.canvas = document.createElement('canvas');
      el.appendChild(c);
      this.msgEl = document.createElement('div');
      this.msgEl.className = 'fbk-msg';
      this.msgEl.hidden = true;
      el.appendChild(this.msgEl);

      if (this.opts.ui) {
        var bar = document.createElement('div');
        bar.className = 'fbk-bar';
        bar.innerHTML = '<button type="button" data-a="prev" aria-label="Previous page">' + ICON.prev + '</button>' +
          '<span class="fbk-count" aria-live="polite"></span>' +
          '<button type="button" data-a="next" aria-label="Next page">' + ICON.next + '</button>' +
          '<button type="button" data-a="full" aria-label="Full screen">' + ICON.full + '</button>';
        el.appendChild(bar);
        this.bar = bar;
        bar.addEventListener('click', function (e) {
          var b = e.target.closest('button');
          if (!b) return;
          var a = b.getAttribute('data-a');
          if (a === 'prev') self.prev();
          else if (a === 'next') self.next();
          else if (a === 'full') self.toggleFullscreen();
        });
      }

      var gl = c.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true });
      this.gl2 = !!gl;
      if (!gl) gl = c.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true });
      if (!gl) { this._msg('This browser cannot show 3D pages (WebGL is off).'); return; }
      this.gl = gl;
      this.prog = this._program(VS, FS);
      this.shadowProg = this._program(SHADOW_VS, SHADOW_FS);
      this.aniso = gl.getExtension('EXT_texture_filter_anisotropic');
      this.maxTex = Math.min(this.opts.maxTexture, gl.getParameter(gl.MAX_TEXTURE_SIZE));

      // 1x1 white texture for blank pages and page-edge layers
      this.white = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.white);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));

      this.shadowQuad = this._mesh([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], null, null, [0, 1, 2, 0, 2, 3]);
      this._buildSheet();
      this._buildStatic();

      this._ro = new ResizeObserver(function () { self._resize(); });
      this._ro.observe(el);
      this._bindInput();
      this._resize();
      this._kick();
    },

    _program: function (vs, fs) {
      var gl = this.gl;
      function sh(type, src) {
        var s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        return s;
      }
      var p = gl.createProgram();
      gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
      gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
      gl.bindAttribLocation(p, 0, 'aPos');
      gl.bindAttribLocation(p, 1, 'aNor');
      gl.bindAttribLocation(p, 2, 'aUV');
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      var u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (var i = 0; i < n; i++) {
        var name = gl.getActiveUniform(p, i).name;
        u[name] = gl.getUniformLocation(p, name);
      }
      return { p: p, u: u };
    },

    _mesh: function (pos, nor, uv, idx, dynamic) {
      var gl = this.gl, m = { count: idx.length };
      var usage = dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW;
      m.pos = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, m.pos); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pos), usage);
      if (nor) { m.nor = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, m.nor); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(nor), usage); }
      if (uv) { m.uv = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, m.uv); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uv), gl.STATIC_DRAW); }
      m.idx = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.idx); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
      return m;
    },

    // Grid of (nu x nv) cells. uv.x = distance from spine. side = +1 right page, -1 left page.
    _grid: function (nu, nv, side, dynamic) {
      var pos = [], nor = [], uv = [], idx = [], W = this.W;
      for (var j = 0; j <= nv; j++) for (var i = 0; i <= nu; i++) {
        var u = i / nu, v = j / nv;
        pos.push(side * u * W, v - 0.5, 0);
        nor.push(0, 0, 1);
        uv.push(u, v);
      }
      for (j = 0; j < nv; j++) for (i = 0; i < nu; i++) {
        var a = j * (nu + 1) + i, b = a + 1, c = a + nu + 2, d = a + nu + 1;
        if (side > 0) idx.push(a, b, c, a, c, d); else idx.push(a, c, b, a, d, c);
      }
      var m = this._mesh(pos, nor, uv, idx, dynamic);
      m.posArr = new Float32Array(pos);
      m.norArr = new Float32Array(nor);
      return m;
    },

    _buildStatic: function () {
      if (!this.gl) return;
      this.leftMesh = this._grid(1, 1, -1);
      this.rightMesh = this._grid(1, 1, 1);
      this._buildSheet();
    },
    _buildSheet: function () { if (this.gl) this.sheet = this._grid(NU, NV, 1, true); },

    /* ---------- the page curl ---------- */
    // t: 0 = leaf lies on the right, 1 = on the left. dir: +1 dragged from right, -1 from left.
    _shapeSheet: function (t, dir, grabV) {
      var m = this.sheet, P = m.posArr, N = m.norArr, W = this.W, ds = W / NU;
      var K = this.opts.curl, s = Math.sin(Math.PI * t), lift = 0.0025;
      var zmax = 0;
      for (var j = 0; j <= NV; j++) {
        var v = j / NV, row = j * (NU + 1);
        var corner = Math.sqrt((v - grabV) * (v - grabV) + 0.02) - 0.45;
        var x = 0, z = 0;
        P[row * 3] = 0; P[row * 3 + 1] = v - 0.5; P[row * 3 + 2] = lift;
        for (var i = 1; i <= NU; i++) {
          var u = (i - 0.5) / NU;
          var lead = (u - 0.5) - 0.75 * corner;
          var a = clamp(Math.PI * t + dir * K * s * lead, 0, Math.PI);
          x += ds * Math.cos(a);
          z += ds * Math.sin(a);
          var k = (row + i) * 3;
          P[k] = x; P[k + 1] = v - 0.5; P[k + 2] = z + lift;
          if (i === NU && z > zmax) zmax = z;
        }
      }
      // normals from neighbouring vertices
      for (j = 0; j <= NV; j++) for (i = 0; i <= NU; i++) {
        var c = j * (NU + 1) + i;
        var i0 = i > 0 ? c - 1 : c, i1 = i < NU ? c + 1 : c;
        var j0 = j > 0 ? c - NU - 1 : c, j1 = j < NV ? c + NU + 1 : c;
        var du = [P[i1 * 3] - P[i0 * 3], P[i1 * 3 + 1] - P[i0 * 3 + 1], P[i1 * 3 + 2] - P[i0 * 3 + 2]];
        var dv = [P[j1 * 3] - P[j0 * 3], P[j1 * 3 + 1] - P[j0 * 3 + 1], P[j1 * 3 + 2] - P[j0 * 3 + 2]];
        var n = norm(cross(du, dv));
        N[c * 3] = n[0]; N[c * 3 + 1] = n[1]; N[c * 3 + 2] = n[2];
      }
      var gl = this.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER, m.pos); gl.bufferSubData(gl.ARRAY_BUFFER, 0, P);
      gl.bindBuffer(gl.ARRAY_BUFFER, m.nor); gl.bufferSubData(gl.ARRAY_BUFFER, 0, N);
      var last = NU * 3, top = (NV * (NU + 1) + NU) * 3;
      return { e0: P[last], e1: P[top], zmax: zmax };
    },

    /* ---------- textures ---------- */
    _clearTextures: function () {
      var gl = this.gl;
      this.tex.forEach(function (e) { if (e.t && gl) gl.deleteTexture(e.t); });
      this.tex.clear();
    },

    _want: function (p) {
      if (!this._has(p)) return;
      var e = this.tex.get(p), w = this.texW;
      if (e && (e.pending || e.failed || e.w >= w * 0.8)) return;
      if (!e) { e = { t: null, w: 0 }; this.tex.set(p, e); }
      e.pending = true;
      var self = this, src = this.src;
      src.render(p, w).then(function (img) {
        if (self.src !== src || !self.gl) return;
        var gl = self.gl;
        var t = e.t || gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        if (self.gl2) {
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        } else gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        if (self.aniso) gl.texParameterf(gl.TEXTURE_2D, self.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4);
        e.t = t; e.w = w; e.pending = false;
        self.dirty = true; self._kick();
      }).catch(function () { e.pending = false; e.failed = true; });
    },

    _texFor: function (p) { var e = this.tex.get(p); return e && e.t ? e.t : this.white; },

    _prefetch: function () {
      if (!this.src) return;
      var s = this.flip ? this.flip.base : this.spread;
      var order = [this._left(s), this._right(s), this._left(s + 1), this._right(s + 1),
        this._left(s - 1), this._right(s - 1), this._left(s + 2), this._right(s + 2)];
      for (var i = 0; i < order.length; i++) this._want(order[i]);
      var lo = this._left(s) - 6, hi = this._right(s) + 7, gl = this.gl, tex = this.tex;
      tex.forEach(function (e, p) {
        if ((p < lo || p > hi) && !e.pending) { if (e.t) gl.deleteTexture(e.t); tex.delete(p); }
      });
    },

    /* ---------- layout ---------- */
    _resize: function () {
      if (!this.gl) return;
      var dpr = Math.min(global.devicePixelRatio || 1, 2);
      var w = Math.max(1, Math.round(this.el.clientWidth * dpr)), h = Math.max(1, Math.round(this.el.clientHeight * dpr));
      if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
      this._camera(0);
      var px = this._pagePx * 1.2;
      this.texW = Math.min(this.maxTex, Math.max(256, Math.ceil(px / 256) * 256));
      this._prefetch();
      this.dirty = true;
      this._kick();
    },

    _camera: function (cx) {
      var cw = this.canvas.width, ch = this.canvas.height, A = cw / ch, W = this.W;
      var fov = 0.38, tf = Math.tan(fov / 2);
      var pad = this.opts.ui ? 64 * Math.min(global.devicePixelRatio || 1, 2) / ch : 0;
      var hh = 0.5 * 1.22, hw = W * 1.06;
      var d = Math.max(hh / tf, hw / (tf * A)) / (1 - pad);
      var tilt = this.opts.tilt;
      var cy = -pad * d * tf * 0.9;
      this.eye = [cx, cy - d * Math.sin(tilt), d * Math.cos(tilt)];
      this.target = [cx, cy, 0];
      this.fov = fov; this.aspect = A;
      var proj = perspective(fov, A, d * 0.1, d * 4);
      var view = lookAt(this.eye, this.target, [0, 1, 0]);
      this.mvp = mul(proj, view);
      this._pagePx = ch * (1 / (2 * d * tf)) * W; // page width in device pixels (approx.)
    },

    // screen (css px within element) -> point on the book plane z=0
    _hit: function (sx, sy) {
      var r = this.el.getBoundingClientRect();
      var nx = (sx - r.left) / r.width * 2 - 1, ny = 1 - (sy - r.top) / r.height * 2;
      var f = norm(sub(this.target, this.eye)), rt = norm(cross(f, [0, 1, 0])), up = cross(rt, f);
      var tf = Math.tan(this.fov / 2);
      var d = [f[0] + rt[0] * nx * tf * this.aspect + up[0] * ny * tf,
        f[1] + rt[1] * nx * tf * this.aspect + up[1] * ny * tf,
        f[2] + rt[2] * nx * tf * this.aspect + up[2] * ny * tf];
      var k = -this.eye[2] / d[2];
      return { x: this.eye[0] + d[0] * k, y: this.eye[1] + d[1] * k };
    },

    /* ---------- turning ---------- */
    _turn: function (dir) {
      if (!this.src) return;
      if (this.flip) this._commit(true);
      if (dir > 0 && this.spread < this._max()) this.flip = { base: this.spread, t: 0, target: 1, dir: 1, grabV: 0.12 };
      else if (dir < 0 && this.spread > 0) this.flip = { base: this.spread - 1, t: 1, target: 0, dir: -1, grabV: 0.12 };
      this._prefetch();
      this._kick();
    },

    // finish the current flip immediately (force) or when it has reached its target
    _commit: function (force) {
      var f = this.flip;
      if (!f) return;
      var land = force ? f.target : f.t;
      if (f.peek && !force) land = f.dir > 0 ? 0 : 1;
      this.spread = land >= 0.5 ? f.base + 1 : f.base;
      this.flip = null;
      this._changed();
    },

    _changed: function () {
      this._prefetch();
      this.dirty = true;
      this._kick();
      if (this.bar) {
        var vis = this.visiblePages.map(function (p) { return p + 1; });
        this.bar.querySelector('.fbk-count').textContent = (vis.length ? vis.join('–') : '–') + ' / ' + (this.src ? this.src.count : 0);
        this.bar.querySelector('[data-a=prev]').disabled = this.spread <= 0;
        this.bar.querySelector('[data-a=next]').disabled = this.spread >= this._max();
      }
      this._emit('change', { spread: this.spread, pages: this.visiblePages });
    },

    toggleFullscreen: function () {
      var d = document;
      try {
        if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
        else (this.el.requestFullscreen || this.el.webkitRequestFullscreen).call(this.el);
      } catch (e) { /* not allowed here */ }
    },

    _bindInput: function () {
      var self = this, c = this.canvas, drag = null;
      function onBook(h) { return Math.abs(h.y) <= 0.5 && h.x >= -self.W && h.x <= self.W; }

      c.addEventListener('pointerdown', function (e) {
        if (!self.src || e.button > 0 || self._intro) return;
        var h = self._hit(e.clientX, e.clientY);
        if (!onBook(h)) return;
        var f = self.flip;
        if (f && f.peek) { /* turn the peek into a drag */ }
        else {
          if (f) self._commit(true);
          if (h.x > 0 && self.spread < self._max()) f = { base: self.spread, t: 0, target: 0, dir: 1 };
          else if (h.x < 0 && self.spread > 0) f = { base: self.spread - 1, t: 1, target: 1, dir: -1 };
          else return;
        }
        f.peek = false;
        f.grabV = clamp(h.y + 0.5, 0, 1);
        self.flip = f;
        drag = { x0: f.dir > 0 ? Math.max(h.x, self.W * 0.6) : Math.min(h.x, -self.W * 0.6), sx: e.clientX, sy: e.clientY, moved: false, vt: 0, lt: f.t, ltime: performance.now(), id: e.pointerId };
        f.drag = true;
        try { c.setPointerCapture(e.pointerId); } catch (_) {}
        self._prefetch();
        self._kick();
      });

      c.addEventListener('pointermove', function (e) {
        if (!self.src) return;
        var h = self._hit(e.clientX, e.clientY);
        if (drag && e.pointerId === drag.id) {
          if (Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 6) drag.moved = true;
          var f = self.flip, W = self.W, t;
          if (f.dir > 0) t = clamp((drag.x0 - h.x) / (drag.x0 + W), 0, 1);
          else t = 1 - clamp((h.x - drag.x0) / (W - drag.x0), 0, 1);
          var now = performance.now(), dt = Math.max(1, now - drag.ltime) / 1000;
          drag.vt = 0.7 * drag.vt + 0.3 * (t - drag.lt) / dt;
          drag.lt = t; drag.ltime = now;
          f.t = f.target = t;
          f.grabV = clamp(h.y + 0.5, 0, 1);
          self._kick();
          return;
        }
        // hover: cursor + corner peek
        var on = onBook(h);
        c.style.cursor = on && ((h.x > 0 && self.spread < self._max()) || (h.x < 0 && self.spread > 0)) ? 'pointer' : '';
        if (!self.opts.peek || e.pointerType !== 'mouse') return;
        var W2 = self.W, corner = on && Math.abs(h.x) > W2 * 0.82;
        var f2 = self.flip;
        if (corner && !f2) {
          if (h.x > 0 && self.spread < self._max()) self.flip = { base: self.spread, t: 0, target: 0.06, dir: 1, grabV: clamp(h.y + 0.5, 0, 1), peek: true };
          else if (h.x < 0 && self.spread > 0) self.flip = { base: self.spread - 1, t: 1, target: 0.94, dir: -1, grabV: clamp(h.y + 0.5, 0, 1), peek: true };
          self._kick();
        } else if (f2 && f2.peek) {
          if (corner && Math.sign(h.x) === (f2.dir > 0 ? 1 : -1)) { f2.grabV = clamp(h.y + 0.5, 0, 1); f2.target = f2.dir > 0 ? 0.06 : 0.94; }
          else f2.target = f2.dir > 0 ? 0 : 1;
          self._kick();
        }
      });

      function release(e, cancelled) {
        if (!drag || e.pointerId !== drag.id) return;
        var f = self.flip;
        f.drag = false;
        var done;
        if (!drag.moved && !cancelled) done = true;  // a click / tap turns the page
        else if (cancelled) done = false;
        else if (f.dir > 0) done = f.t > 0.35 || drag.vt > 1.2;
        else done = f.t < 0.65 || drag.vt < -1.2;
        f.target = (f.dir > 0) === done ? 1 : 0;
        drag = null;
        self._kick();
      }
      c.addEventListener('pointerup', function (e) { release(e, false); });
      c.addEventListener('pointercancel', function (e) { release(e, true); });
      c.addEventListener('pointerleave', function (e) {
        var f = self.flip;
        if (!drag && f && f.peek) { f.target = f.dir > 0 ? 0 : 1; self._kick(); }
      });

      if (this.opts.keyboard) this.el.addEventListener('keydown', function (e) {
        var k = e.key;
        if ((k === ' ' || k === 'Enter') && e.target.closest && e.target.closest('button')) return; // let toolbar buttons work
        if (k === 'ArrowRight' || k === 'PageDown' || k === ' ') self.next();
        else if (k === 'ArrowLeft' || k === 'PageUp') self.prev();
        else if (k === 'Home') self.goTo(0);
        else if (k === 'End') self.goTo(self.pageCount - 1);
        else return;
        e.preventDefault();
      });
    },

    _emit: function (name, data) { (this.handlers[name] || []).forEach(function (fn) { fn(data); }); },
    _msg: function (text) { if (this.msgEl) { this.msgEl.textContent = text; this.msgEl.hidden = !text; } },

    /* ---------- frame loop ---------- */
    _kick: function () { if (!this._raf && this.gl) { this._last = performance.now(); this._raf = requestAnimationFrame(this._loop); } },

    _loop: function (now) {
      this._raf = 0;
      var dt = Math.min(0.05, (now - this._last) / 1000);
      this._last = now;
      var f = this.flip, animating = false;
      if (f && !f.drag) {
        var diff = f.target - f.t;
        var speed = 3.2 / this.opts.duration;
        var step = diff * Math.min(1, dt * speed) + Math.sign(diff) * dt * 0.35 / this.opts.duration;
        if (Math.abs(step) >= Math.abs(diff)) f.t = f.target; else f.t += step;
        if (f.t === f.target) {
          if (f.peek && (f.t === 0 || f.t === 1)) { this.flip = null; }
          else if (!f.peek && (f.t === 0 || f.t === 1)) this._commit(false);
        } else animating = true;
      }
      var I = this._intro;
      if (I && I.seen) {
        if (I.wait) {
          var vis = this.visiblePages, ready = vis.length > 0, tex = this.tex;
          vis.forEach(function (p) { var e = tex.get(p); if (!e || !e.t) ready = false; });
          if (ready || now - I.seenAt > 1500) { I.wait = false; I.start = now; this.el.classList.add('fbk-film'); }
        } else if (now - I.start > this.opts.entranceTime * 1000) { this._intro = null; this.el.classList.remove('fbk-film'); }
        animating = true;
        this.dirty = true;
      }
      if (this.flip || this.dirty || animating) { this._draw(now); this.dirty = false; }
      if (animating) this._kick();
    },

    _draw: function (now) {
      var gl = this.gl, P = this.prog, U = P.u, W = this.W;
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (!this.src) return;

      var f = this.flip, base = f ? f.base : this.spread, t = f ? f.t : 0, st = smooth(t);
      var cx = f ? this._center(base) * (1 - st) + this._center(base + 1) * st : this._center(base);
      this._camera(cx);
      var I = this._intro;
      if (I) {
        if (I.wait) return;                       // hidden until it plays
        var p = clamp(((now || performance.now()) - I.start) / (this.opts.entranceTime * 1000), 0, 1);
        var e = 1 - Math.pow(1 - p, 3);           // ease-out spin: three turns, slowing down
        var a = (1 - e) * Math.PI * 6;
        var c1 = 1.9, c3 = c1 + 1, q = p - 1;     // ease-out-back zoom: slight overshoot, then settles
        var sc = 0.04 + 0.96 * (1 + c3 * q * q * q + c1 * q * q);
        var ca = Math.cos(a) * sc, sa = Math.sin(a) * sc;
        this.mvp = mul(this.mvp, new Float32Array([ca, sa, 0, 0, -sa, ca, 0, 0, 0, 0, sc, 0, cx - ca * cx, -sa * cx, 0, 1]));
      }

      var L = f ? this._left(base) : this._left(this.spread);
      var R = f ? this._right(base + 1) : this._right(this.spread);
      var hasL = this._has(L), hasR = this._has(R);

      // soft shadow under the book
      var x0 = hasL || (f && this._has(this._left(base + 1)) && st > 0.5) ? -W : 0;
      var x1 = hasR || (f && this._has(this._right(base)) && st < 0.5) ? W : 0;
      if (f) {
        var lx = this._has(this._left(base)) ? -W : 0, lx1 = this._has(this._left(base + 1)) ? -W : 0;
        var rx = this._has(this._right(base)) ? W : 0, rx1 = this._has(this._right(base + 1)) ? W : 0;
        x0 = lx + (lx1 - lx) * st; x1 = rx + (rx1 - rx) * st;
      }
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.disable(gl.DEPTH_TEST);
      var S = this.shadowProg;
      gl.useProgram(S.p);
      gl.uniformMatrix4fv(S.u.uMVP, false, this.mvp);
      gl.uniform4f(S.u.uRect, x0 + 0.01, -0.5 - 0.025, x1 + 0.01, 0.5 - 0.005);
      gl.uniform1f(S.u.uSoft, 0.09);
      gl.uniform1f(S.u.uAlpha, 0.5);
      this._bind(this.shadowQuad, false);
      gl.drawElements(gl.TRIANGLES, this.shadowQuad.count, gl.UNSIGNED_SHORT, 0);
      gl.disable(gl.BLEND);

      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.useProgram(P.p);
      gl.uniformMatrix4fv(U.uMVP, false, this.mvp);
      gl.uniform3fv(U.uLight, LIGHT);
      gl.uniform1f(U.uFlat, 0.6 + 0.4 * LIGHT[2]);
      gl.uniform3fv(U.uEye, this.eye);
      gl.uniform1i(U.uTex, 0);
      gl.activeTexture(gl.TEXTURE0);

      var shape = f ? this._shapeSheet(t, f.dir, f.grabV) : null;
      var sAmt = f ? 0.38 * Math.min(1, Math.sin(Math.PI * t) * 3) : 0;
      var sK = shape ? 2.2 / (0.06 + shape.zmax) : 1;
      gl.uniform4f(U.uShadow, shape ? shape.e0 : 0, shape ? shape.e1 : 0, 1, 0);
      gl.uniform1f(U.uShadowK, sK);
      gl.uniform1f(U.uSpec, 0);

      // page-edge layers: a hint of the paper stack on each side
      var pagesLeft = hasL ? L + 1 : 0, pagesRight = hasR ? this.src.count - R : 0;
      gl.uniform1f(U.uGutter, 0);
      gl.uniform1f(U.uMirror, 0);
      gl.bindTexture(gl.TEXTURE_2D, this.white);
      gl.uniform4f(U.uShadow, 0, 0, 1, 0);
      if (this.opts.stackEdges) {
        this._layers(this.leftMesh, -1, pagesLeft);
        this._layers(this.rightMesh, 1, pagesRight);
      }

      gl.uniform1f(U.uGutter, 1);
      gl.uniform3f(U.uOffset, 0, 0, 0);
      gl.uniform1f(U.uTint, 1);
      if (hasL) {
        gl.uniform4f(U.uShadow, shape ? shape.e0 : 0, shape ? shape.e1 : 0, -1, shape ? sAmt : 0);
        gl.uniform1f(U.uMirror, 1);
        gl.bindTexture(gl.TEXTURE_2D, this._texFor(L));
        this._bind(this.leftMesh, true);
        gl.drawElements(gl.TRIANGLES, this.leftMesh.count, gl.UNSIGNED_SHORT, 0);
      }
      if (hasR) {
        gl.uniform4f(U.uShadow, shape ? shape.e0 : 0, shape ? shape.e1 : 0, 1, shape ? sAmt : 0);
        gl.uniform1f(U.uMirror, 0);
        gl.bindTexture(gl.TEXTURE_2D, this._texFor(R));
        this._bind(this.rightMesh, true);
        gl.drawElements(gl.TRIANGLES, this.rightMesh.count, gl.UNSIGNED_SHORT, 0);
      }

      if (f) {
        gl.uniform4f(U.uShadow, 0, 0, 1, 0);
        gl.uniform1f(U.uSpec, 0.07);
        gl.uniform1f(U.uGutter, 0.6);
        this._bind(this.sheet, true);
        gl.enable(gl.CULL_FACE);
        gl.cullFace(gl.BACK);
        gl.uniform1f(U.uMirror, 0);
        gl.bindTexture(gl.TEXTURE_2D, this._texFor(this._right(base)));
        gl.drawElements(gl.TRIANGLES, this.sheet.count, gl.UNSIGNED_SHORT, 0);
        gl.cullFace(gl.FRONT);
        gl.uniform1f(U.uMirror, 1);
        gl.bindTexture(gl.TEXTURE_2D, this._texFor(this._left(base + 1)));
        gl.drawElements(gl.TRIANGLES, this.sheet.count, gl.UNSIGNED_SHORT, 0);
        gl.disable(gl.CULL_FACE);
      }
    },

    _layers: function (mesh, side, pages) {
      var gl = this.gl, U = this.prog.u, n = Math.min(6, Math.ceil(pages / 6));
      if (!n) return;
      this._bind(mesh, true);
      for (var k = n; k >= 1; k--) {
        gl.uniform3f(U.uOffset, side * k * 0.0032, -k * 0.0026, -k * 0.0012);
        gl.uniform1f(U.uTint, 0.97 - k * 0.035);
        gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
      }
    },

    _bind: function (m, full) {
      var gl = this.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER, m.pos);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      if (full) {
        gl.bindBuffer(gl.ARRAY_BUFFER, m.nor);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, m.uv);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);
      } else {
        gl.disableVertexAttribArray(1);
        gl.disableVertexAttribArray(2);
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.idx);
    }
  };

  Flipbook.create = function (el, opts) { return new Flipbook(typeof el === 'string' ? document.querySelector(el) : el, opts); };
  Flipbook.pdfSource = pdfSource;
  Flipbook.imageSource = imageSource;
  Flipbook.version = '0.2.0';

  // <div data-flipbook-pdf="file.pdf"> auto-mount
  function auto() {
    var nodes = document.querySelectorAll('[data-flipbook-pdf]:not(.fbk)');
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      Flipbook.create(n, { pdf: n.getAttribute('data-flipbook-pdf'), page: Math.max(0, (+n.getAttribute('data-flipbook-page') || 1) - 1), entrance: n.getAttribute('data-flipbook-entrance') || 'none' });
    }
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', auto); else setTimeout(auto, 0);
  }

  global.Flipbook = Flipbook;
})(typeof window !== 'undefined' ? window : this);
