/* Dev-only: executes app.js against a minimal DOM shim and asserts the
   page actually builds — rows, field, bridge, footer, and article rendering. */
import { pathToFileURL } from 'node:url';

const errors = [];
const counts = { fieldPaints: 0, bridgePaints: 0, skyPaints: 0, landPaints: 0 };
const rowButtons = [];

function makeContext(counter) {
  return new Proxy({}, {
    get(target, prop) {
      if (prop === 'canvas') return {};
      return () => {
        if (counter) counter();
        return prop === 'measureText' ? { width: 42 } : undefined;
      };
    },
    set() { return true; }
  });
}

function makeElement(tag = 'div') {
  const el = {
    tagName: tag.toUpperCase(),
    style: new Proxy({}, { get: (t, p) => (p === 'setProperty' ? () => {} : ''), set: () => true }),
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    children: [],
    childElementCount: 0,
    innerHTML: '',
    textContent: '',
    title: '',
    hidden: false,
    width: 0,
    height: 0,
    scrollTop: 0,
    _listeners: {},
    append(...nodes) { for (const n of nodes) { el.children.push(n); el.childElementCount += 1; } },
    appendChild(node) { el.append(node); return node; },
    setAttribute() {}, removeAttribute() {}, getAttribute: () => null,
    addEventListener(type, fn) { el._listeners[type] = fn; },
    removeEventListener() {},
    getBoundingClientRect: () => ({ width: 1440, height: 860, top: 0, left: 0, right: 1440, bottom: 860 }),
    querySelector: (sel) => elementsBySelector[sel] ?? makeElement(),
    querySelectorAll: () => [],
    closest: (sel) => elementsBySelector[sel] ?? makeElement(),
    focus() {}, remove() {}, showModal() {}, close() {},
    animate: () => ({ finished: Promise.resolve(), cancel() {} }),
    getContext() {
      if (!el._ctx) el._ctx = makeContext(el._counter);
      return el._ctx;
    }
  };
  if (tag === 'button') {
    Object.defineProperty(el, 'className', {
      set(value) { el._className = value; if (value === 'note-row') rowButtons.push(el); },
      get: () => el._className || ''
    });
  }
  return el;
}

function makeCanvas(counter) {
  const el = makeElement('canvas');
  el._counter = counter;
  return el;
}

const elementsBySelector = {
  '.notes-list': makeElement(),
  '.cursor-preview': makeElement(),
  '.cursor-preview__photo': makeElement('img'),
  '.cursor-preview__dither': makeElement('img'),
  '.cursor-preview__chaos': makeCanvas(),
  '.cursor-preview__art': makeElement(),
  '.cursor-preview__caption span': makeElement(),
  '.article-dialog': makeElement('dialog'),
  '.article-shell': makeElement('article'),
  '.article-close': makeElement('button'),
  '.hero-nav': makeElement('nav'),
  '.panel--intro': makeElement('section'),
  '.field': makeCanvas(() => counts.fieldPaints++),
  '.bridge-canvas': makeCanvas(() => counts.bridgePaints++),
  '.footer-sky': makeCanvas(() => counts.skyPaints++),
  '.footer-land-back': makeCanvas(() => counts.landPaints++),
  '.footer-land-front': makeCanvas(() => counts.landPaints++),
  '.bridge-marquee': makeElement(),
  '.bridge-marquee__track': makeElement(),
  '.footer-scene': makeElement(),
  '.dither-bridge': makeElement()
};

globalThis.document = {
  querySelector: (sel) => elementsBySelector[sel] ?? null,
  querySelectorAll: (sel) => (sel === '.note-row' ? rowButtons : []),
  createElement: (tag) => (tag === 'canvas' ? makeCanvas(null) : makeElement(tag)),
  body: makeElement('body'),
  documentElement: makeElement('html'),
  addEventListener() {}
};

globalThis.window = globalThis;
globalThis.matchMedia = () => ({ matches: true, addEventListener() {} }); // reduced-motion: init paints immediately
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};
globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
window.scrollY = 0;
window.innerHeight = 900;
window.devicePixelRatio = 1;
window.addEventListener = () => {};
window.Lenis = undefined;

process.on('unhandledRejection', (reason) => {
  errors.push(reason instanceof Error ? reason : new Error(String(reason)));
  console.log('UNHANDLED REJECTION:', reason?.message || reason);
});

try {
  await import(pathToFileURL(process.cwd() + '/app.js'));
  console.log('1. module loaded without runtime error', '✓');
} catch (error) {
  errors.push(error);
  console.log('1. module load FAILED:', error.message, '✗');
}

const ok = (cond, label) => { console.log(`${label} ${cond ? '✓' : '✗'}`); return cond; };
let pass = true;
pass = ok(rowButtons.length === 7, `2. rows built (7) — got ${rowButtons.length}`) && pass;
pass = ok(counts.fieldPaints > 0, `3. hero field painted — ${counts.fieldPaints} paints`) && pass;
pass = ok(counts.bridgePaints > 0, `4. bridge painted — ${counts.bridgePaints} paints`) && pass;
pass = ok(counts.skyPaints > 0, `5. footer sky painted — ${counts.skyPaints} paints`) && pass;
pass = ok(counts.landPaints > 0, `6. footer land painted — ${counts.landPaints} paints`) && pass;
pass = ok((elementsBySelector['.bridge-marquee__track'].innerHTML || '').includes('Make it'), '7. marquee phrases built') && pass;

/* Open every story through the real click handler. */
const expectedTitles = ['FAWE-BIM', 'La voix des élèves', 'Gwadloup Alert', 'iProf, rethought', 'Colorflow', 'Built worlds', 'Riptide'];
for (let i = 0; i < rowButtons.length; i += 1) {
  try {
    const click = rowButtons[i]._listeners.click;
    if (!click) { pass = ok(false, `8.${i} click handler missing`); continue; }
    const result = click({ clientX: 10, clientY: 10 });
    if (result?.then) await result;
    await new Promise((resolve) => setTimeout(resolve, 15));
    const html = elementsBySelector['.article-shell'].innerHTML || '';
    pass = ok(html.includes('article-cover') && html.includes(expectedTitles[i]), `8.${i + 1} article renders — ${expectedTitles[i]}`) && pass;
  } catch (error) {
    errors.push(error);
    pass = ok(false, `8.${i + 1} article render threw: ${error.message}`) && pass;
  }
}

console.log(errors.length ? `RESULT: FAIL (${errors.length} errors)` : (pass ? 'RESULT: PASS' : 'RESULT: FAIL'));
process.exitCode = errors.length || !pass ? 1 : 0;
