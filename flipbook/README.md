# Flipbook + bookshelf

**Live demos:** [flipbook](https://cseperkepapp.github.io/flipbook/) · [bookshelf](https://cseperkepapp.github.io/flipbook/shelf.html)

A self-hosted, issuu-style 3D PDF page flipper (WebGL) and a playful 3D bookshelf for PDF collections.

Files: `flipbook.js` (the engine, ~38 KB, MIT), `embed.html` (full-window viewer for iframes), `index.html` (flipbook demo with "open a PDF"), `shelf.html` (bookshelf demo).

## Put it on your site
1. Upload `flipbook.js`, `embed.html` and your PDF to your own hosting (e.g. `/flipbook/`).
2. Either iframe it:
   `<iframe src="/flipbook/embed.html?pdf=/files/catalogue.pdf&page=1" style="width:100%;height:640px;border:0" allowfullscreen></iframe>`
3. Or mount it directly:
   `<div data-flipbook-pdf="/files/catalogue.pdf" style="height:640px;background:#1a1b1d"></div><script src="/flipbook/flipbook.js"></script>`

The PDF must be on the same domain as the page, or served with CORS headers.

## Newspaper intro (optional)
Add `data-flipbook-entrance="spin"` to the div, `&entrance=spin` to the embed URL, or `entrance: 'spin'` in JS. The book spins in like an old-film headline (three turns, zoom overshoot, sepia + flickering vignette fading to colour) when it scrolls into view. `book.playEntrance()` replays it. Visitors with reduced motion turned on get the static version.
WordPress: `flipbook/wordpress/elementor-flipbook-widget-spin.html` is the intro version; `elementor-flipbook-widget.html` stays static.

## Bookshelf (collection of PDFs)
`shelf.js` (load after `flipbook.js`) shows a row of PDFs with spines facing you; hover sways a book, picking one flies it off the shelf and opens it as a flipbook.
```html
<div data-flipshelf='[{"pdf":"/files/a.pdf","title":"Spring"},{"pdf":"/files/b.pdf","title":"Summer"}]' data-book-height="240"></div>
```
JS: `FlipShelf.create(el, { books: [...], bookHeight: 240, spine: { min: 15, max: 78, minPages: 4, maxPages: 400, curve: 0.9 }, flipbook: { /* Flipbook options */ } })`. Spine thickness = log scale of page count, clamped at both ends (px at bookHeight 240; scales with height)., `shelf.add({pdf, title})`.
Materials: `data-material="walnut|oak|ebony"` or `material:` option / `shelf.setMaterial()` (walnut+brass, oak+steel, ebony+copper, or `{wood:[base,dark,light], metal:[5 stops]}`); wood grain is generated on a canvas, no image files.

Spine font: `data-font="Georgia, serif"` + `data-font-weight="400"`, or `font:` / `fontWeight:` options, `shelf.setFont(family, weight)`, and per book `{"font": ..., "fontWeight": ...}` to override. Any CSS font-family; the page must already load the font. Default: system-ui, 700.
WordPress: `flipbook/wordpress/elementor-flipbook-shelf-widget.html`. Demo: `flipbook/shelf.html`.

## JavaScript API
```js
const book = Flipbook.create('#el', { pdf: url_or_ArrayBuffer, cover: true, tilt: 0.2, curl: 1.25, ui: true, page: 0 });
book.next(); book.prev(); book.goTo(4); book.toggleFullscreen();
book.on('change', e => console.log(e.pages));
book.load({ pdf: otherUrl });
```
Options: `cover` (first page alone), `tilt` (camera angle, radians), `curl` (bend strength), `duration` (turn speed), `peek` (corner lift on hover), `pdfjsBase` (self-host PDF.js 3.11.174 instead of cdnjs), `images: [urls]` instead of `pdf`.

## How it works
PDF.js renders each page to a canvas at screen resolution; those become WebGL textures. The turning page is a 48x24 mesh bent on the CPU each frame (angle grows along the page, extra lead at the grabbed corner), lit by one light, with gutter shading and a cast shadow on the page beneath. Only nearby pages are rendered and kept in memory.

## Not in v1
Single-page mode for phones in portrait, zoom/pan, thumbnails, links inside the PDF, search, sound.
