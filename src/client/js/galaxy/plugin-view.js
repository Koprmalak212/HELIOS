import { h, s } from '../dom.js';
import { tr } from '../../../shared/i18n.js';

/* What a plugin shows. It runs without a page and only describes elements, as trees of { i, t, a, s, e, c }: an id, a tag,
   attributes, styles, the events it listens to and what is inside. Here they become real elements, and only those on
   the lists below. A tree can hold anything, also things that the runtime never sends, so nothing in it is trusted. */

const MOST_NODES = 5000; // of the plugin itself: what is on the page already does not count
const LONGEST_PAGE = 20_000;
const MOST_DEEP = 100;
const MOST_TEXT = 500_000;
const words = (text) => new Set(text.split(/\s+/));

const HTML = words(`div span p h1 h2 h3 h4 h5 h6 ul ol li dl dt dd table thead tbody tfoot tr th td caption strong b em i u s del ins mark small
  sub sup code pre kbd samp blockquote hr br a button input select option optgroup textarea label fieldset legend details summary progress meter
  section article header footer nav aside figure figcaption time abbr img`);
// Their names without capitals, as a plugin's elements have them.
const SVG = Object.fromEntries([...words('svg g path circle ellipse rect line polyline polygon text tspan defs linearGradient radialGradient stop title desc marker clipPath')].map((tag) => [tag.toLowerCase(), tag]));
const NEVER = words('script style link meta base iframe frame object embed template noscript');
const INPUTS = words('text search number range checkbox radio date time datetime-local month week color email url tel button');
const EVENTS = ['click', 'dblclick', 'input', 'change', 'keydown', 'keyup'];
const OWN_EVENTS = ['focus', 'blur', 'mouseenter', 'mouseleave']; // only of the element itself

const PLAIN = /^(?:class|title|role|lang|dir|alt|placeholder|min|max|step|rows|cols|maxlength|colspan|rowspan|start|datetime|label|low|high|optimum|data-(?!sun$)[\w-]+|aria-[a-z]+)$/;
const DRAWN = /^(?:d|x|y|x1|x2|y1|y2|cx|cy|r|rx|ry|fx|fy|dx|dy|points|transform|fill|stroke|opacity|offset|pathlength|orient|fill-(?:opacity|rule)|clip-(?:path|rule)|stop-(?:color|opacity)|stroke-(?:width|opacity|linecap|linejoin|dasharray|dashoffset|miterlimit)|font-(?:size|family|weight|style)|text-anchor|dominant-baseline|marker-(?:start|mid|end)|viewbox|preserveaspectratio|gradientunits|gradienttransform|markerwidth|markerheight|markerunits|refx|refy|clippathunits)$/;
const CAPITALS = { viewbox: 'viewBox', preserveaspectratio: 'preserveAspectRatio', gradientunits: 'gradientUnits', gradienttransform: 'gradientTransform', markerwidth: 'markerWidth', markerheight: 'markerHeight', markerunits: 'markerUnits', refx: 'refX', refy: 'refY', clippathunits: 'clipPathUnits', pathlength: 'pathLength' };
const NAMES = /^(?:id|for|name|aria-(?:labelledby|describedby|controls|activedescendant|owns))$/;
const SWITCHES = { checked: 'checked', disabled: 'disabled', selected: 'selected', multiple: 'multiple', readonly: 'readOnly', hidden: 'hidden', open: 'open' };

const STYLES = /^(?:--[\w-]+|(?:background-|border-|outline-)?color|background|opacity|visibility|display|position|top|right|bottom|left|inset|z-index|float|clear|order|gap|row-gap|column-gap|cursor|transform|transform-origin|transition|aspect-ratio|object-fit|vertical-align|list-style(?:-type)?|box-shadow|box-sizing|content-visibility|columns|column-count|white-space|word-(?:break|spacing)|overflow(?:-[a-z]+)?|line-height|letter-spacing|accent-color|fill|stroke|stroke-width|(?:min-|max-)?(?:width|height)|(?:border|outline|margin|padding|font|text|flex|grid|align|justify|place)(?:-[a-z-]+)?)$/;
const isStyle = (name, value) => STYLES.test(name) && value.length < 400 && !/url\s*\(|image-set|image\s*\(|\\|[@;{}]/i.test(value) && (name !== 'position' || /^(?:static|relative|absolute)$/.test(value.trim()));
const IMAGE = /^data:image\/(?:png|jpeg|gif|webp|avif|svg\+xml)[;,]/i;

/** The elements of a page as a tree for a plugin, and which element each `r` in it is. What HELIOS drew itself is closed. Null for a page that is too long. */
export function readPage(page) {
  if (page.getElementsByTagName('*').length > LONGEST_PAGE) return null;
  const refs = [];
  const read = (node) => {
    const a = {};
    for (const { name, value } of node.attributes) if (/^(?:class|title|href|alt|lang|start|data-[\w-]+)$/.test(name)) a[name] = value;
    const isClosed = node !== page && node.matches('.drawn, .embed, .plugin-box, svg');
    const about = { node, isClosed, attrs: a };
    const tree = { t: node.localName, r: refs.push(about) - 1, a };
    tree.c = isClosed ? [] : [...node.childNodes].flatMap((one) => (one.nodeType === 3 ? [one.data] : one.nodeType === 1 ? [read(one)] : []));
    return tree;
  };
  return { tree: read(page), refs };
}

/**
 * Shows the trees of one plugin in `root`. `send(id, type, about)` tells it what happened, `markdown(text)` gives the
 * nodes of a note, openStar(target) and openSite(address) follow its links. With `refs` from readPage(), `root` is a
 * page that HELIOS made, which the plugin only changes.
 */
export function pluginView(root, { prefix, send, markdown, openStar, openSite, refs = null }) {
  let nodes = new Map(); // id → element
  const abouts = new WeakMap(); // element → { id, tag, attrs, styles, events, sent }
  const ending = new AbortController();
  const named = (value) => value.split(/\s+/).filter(Boolean).map((name) => `${prefix}${name}`).join(' ');

  function follow(node, href) {
    if (/^(?:https?:\/\/|mailto:)/i.test(href)) openSite(href);
    else openStar(node.dataset.href ?? href);
  }

  function setAttribute(node, tag, name, value) {
    const isGone = value === null;
    if (name === 'href' && tag === 'a') {
      // Not a real link: with an address in it, one click could carry what the plugin read to another site, unasked.
      node.removeAttribute('href');
      abouts.get(node).href = value;
      if (isGone) return;
      node.setAttribute('role', 'link');
      node.tabIndex = 0;
      if (/^https?:/i.test(value) && !node.title) node.title = value;
    } else if (SWITCHES[name]) {
      if (SWITCHES[name] in node) node[SWITCHES[name]] = !isGone;
    } else if (name === 'value') {
      // Of a field it is set after the children, in fill().
      if (tag === 'option' || tag === 'li') node.setAttribute('value', value ?? '');
    } else if (name === 'type') {
      if (tag === 'input') node.type = INPUTS.has(value) ? value : 'text';
    } else if (name === 'src') {
      if (tag === 'img' && (isGone || IMAGE.test(value))) node.setAttribute('src', value ?? '');
    } else if (name === 'tabindex') {
      if (value === '0' || value === '-1') node.tabIndex = Number(value);
    } else if (name === 'width' || name === 'height' || PLAIN.test(name) || DRAWN.test(name) || NAMES.test(name)) {
      const as = CAPITALS[name] ?? name;
      // A button looks like the other buttons of HELIOS.
      const isButton = tag === 'button' && name === 'class';
      if (isGone && !isButton) return node.removeAttribute(as);
      let what = isButton ? `button ${value ?? ''}`.trim() : NAMES.test(name) ? named(value) : value;
      if (DRAWN.test(name) && /url\s*\(/i.test(what)) {
        const [, own] = /^\s*url\(\s*["']?#([\w-]+)["']?\s*\)\s*$/i.exec(what) ?? [];
        if (!own) return undefined;
        what = `url(#${prefix}${own})`;
      }
      node.setAttribute(as, what);
    }
    return undefined;
  }

  /** "color: red; width: 2em" as a list, for a style that was given as an attribute. */
  const stylesOf = ({ a, s: styles }) => {
    const all = Object.entries(styles ?? {});
    for (const rule of String(a?.style ?? '').split(';')) {
      const at = rule.indexOf(':');
      if (at > 0) all.push([rule.slice(0, at).trim().toLowerCase(), rule.slice(at + 1).trim()]);
    }
    return new Map(all.map(([name, value]) => [name, String(value)]).filter(([name, value]) => isStyle(name, value.replace(/\s*!important$/, ''))));
  };

  function fill(node, tree) {
    const about = abouts.get(node);
    const { tag } = about;
    const next = new Map(Object.entries(tree.a ?? {}).slice(0, 80).map(([name, value]) => [name.toLowerCase(), String(value)]));
    for (const name of about.attrs.keys()) if (!next.has(name)) setAttribute(node, tag, name, null);
    for (const [name, value] of next) if (about.attrs.get(name) !== value) setAttribute(node, tag, name, value);
    about.attrs = next;
    const styles = stylesOf(tree);
    for (const name of about.styles.keys()) if (!styles.has(name)) node.style.removeProperty(name);
    for (const [name, value] of styles) if (about.styles.get(name) !== value) node.style.setProperty(name, value.replace(/\s*!important$/, ''), /!important$/.test(value) ? 'important' : '');
    about.styles = styles;
    about.events = new Set(Array.isArray(tree.e) ? tree.e : []);
    if (typeof tree.m === 'string') {
      if (about.markdown !== tree.m) {
        node.classList.add('plugin-markdown');
        node.replaceChildren(...markdown(tree.m));
        // The same holds for a link in text that the plugin wrote.
        for (const link of node.querySelectorAll('a.external-link')) {
          const href = link.getAttribute('href');
          const made = h('a', { class: 'external-link', role: 'link', tabindex: 0, title: href });
          made.append(...link.childNodes);
          made.addEventListener('click', () => openSite(href));
          made.addEventListener('keydown', (event) => { if (event.key === 'Enter') openSite(href); });
          link.replaceWith(made);
        }
      }
      about.markdown = tree.m;
    } else if (tag !== 'textarea' && tag !== 'input' && !about.isClosed) children(node, Array.isArray(tree.c) ? tree.c : []);
    if (!['input', 'textarea', 'select', 'progress', 'meter'].includes(tag)) return;
    const value = next.get('value') ?? (tag === 'textarea' ? (tree.c ?? []).filter((one) => typeof one === 'string').join('') : null);
    // What somebody typed meanwhile is newer than the answer to an earlier letter.
    if (value === null || value === about.value || (about.sent.includes(value) && node === document.activeElement)) return;
    about.value = value;
    if (node.value !== value) node.value = value;
  }

  let count = 0;
  let size = 0;
  let deep = 0;
  let seen = new Map();
  function build(tree) {
    if (tree === null || typeof tree !== 'object') return null;
    const real = refs?.[tree.r];
    if (!real) count += 1;
    if (count > MOST_NODES || deep > MOST_DEEP) throw new Error(tr`It showed too much at once: at most ${MOST_NODES} elements.`);
    if (real && tree.u) return real.node;
    const tag = String(tree.t).toLowerCase();
    if (NEVER.has(tag)) return null;
    let node = real?.node ?? nodes.get(tree.i);
    if (!node || seen.has(tree.i) || (!real && abouts.get(node).tag !== tag)) {
      node = Object.hasOwn(SVG, tag) ? s(SVG[tag], {}) : h(HTML.has(tag) ? tag : 'div', tag === 'button' ? { type: 'button', class: 'button' } : {});
    }
    if (!abouts.has(node)) abouts.set(node, { tag, attrs: new Map(Object.entries(real?.attrs ?? {})), styles: new Map(), events: new Set(), sent: [], isClosed: real?.isClosed });
    abouts.get(node).id = tree.i;
    seen.set(tree.i, node);
    deep += 1;
    fill(node, tree);
    deep -= 1;
    return node;
  }
  function children(node, list) {
    const made = list.map((one) => {
      if (typeof one !== 'string') return build(one);
      size += one.length;
      if (size > MOST_TEXT) throw new Error(tr`It showed too much text at once.`);
      return one;
    });
    const kept = new Set(made);
    // First out with what went, so that what stays is not moved: that would take the cursor out of a field.
    for (const child of [...node.childNodes]) if (child.nodeType !== 3 && !kept.has(child)) child.remove();
    let at = node.firstChild;
    for (const one of made) {
      if (one === null) continue;
      if (typeof one === 'string') {
        if (at?.nodeType === 3) {
          if (at.data !== one) at.data = one;
          at = at.nextSibling;
        } else node.insertBefore(document.createTextNode(one), at);
        continue;
      }
      while (at?.nodeType === 3) {
        const next = at.nextSibling;
        at.remove();
        at = next;
      }
      if (one === at) at = at.nextSibling;
      else node.insertBefore(one, at);
    }
    while (at) {
      const next = at.nextSibling;
      at.remove();
      at = next;
    }
  }

  /** The element that something happened to, when the plugin knows it or one around it, and whether it wants to hear. */
  function onEvent(event) {
    const isOwn = OWN_EVENTS.includes(event.type);
    let first = null;
    let isWanted = false;
    for (let node = event.target; node; node = node.parentElement) {
      const about = abouts.get(node);
      if (about) {
        first ??= node;
        isWanted ||= about.events.has(event.type);
        if (about.href && (event.type === 'click' || (event.type === 'keydown' && event.key === 'Enter'))) {
          event.preventDefault();
          if (!about.events.has('click')) follow(node, about.href);
          else if (event.type === 'keydown') node.click();
        }
      }
      if (isOwn || node === root) break;
    }
    if (!first) return;
    const isField = first.matches('input, select, textarea');
    const isValue = isField && (event.type === 'input' || event.type === 'change');
    if (!isWanted && !isValue) return;
    const about = abouts.get(first);
    const told = { key: event.key, code: event.code, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, altKey: event.altKey, button: event.button };
    if (isField) {
      told.value = first.value;
      if (first.type === 'checkbox' || first.type === 'radio') told.checked = first.checked;
      if (isValue) about.sent = [...about.sent, first.value].slice(-50);
    }
    send(about.id, event.type, told);
  }
  const { signal } = ending;
  for (const type of EVENTS) root.addEventListener(type, onEvent, { signal });
  for (const type of OWN_EVENTS) root.addEventListener(type, onEvent, { signal, capture: true });

  return {
    draw(tree) {
      [count, size, deep, seen] = [0, 0, 0, new Map()];
      const made = build(tree);
      if (!refs && made && root.firstChild !== made) root.replaceChildren(made);
      nodes = seen;
    },
    focus: (id) => nodes.get(id)?.focus(),
    has: (id) => nodes.has(id),
    stop: () => ending.abort(),
  };
}
