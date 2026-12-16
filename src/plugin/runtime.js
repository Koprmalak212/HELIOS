// What a plugin finds around it. This runs in a worker without any page: the elements here are only a description, which
// HELIOS builds again from what it allows. Everything else is asked of the page over one port, and the page decides. So
// nothing in this file guards anything; it only makes plugins for Obsidian feel at home. See docs/PLUGINS.md.
'use strict';

self.onmessage = ({ data: start, ports: [port] }) => {
  self.onmessage = null;
  const send = (message) => port.postMessage(message);
  const report = (error) => send({ type: 'problem', message: String(error?.message ?? error).slice(0, 500) });
  const safely = async (work) => { try { return await work(); } catch (error) { report(error); return undefined; } };
  const unsupported = (what) => { throw new Error(`${what} does not work in HELIOS.`); };

  let lastId = 0;
  const newId = () => lastId += 1;
  const waiting = new Map();
  const ask = (what, ...args) => new Promise((done, failed) => {
    const id = newId();
    waiting.set(id, { done, failed });
    send({ type: 'ask', id, what, args });
  });

  /* Elements */

  const roots = new Map(); // id → element
  const dirty = new Set();
  const draw = () => {
    for (const root of dirty) if (roots.has(root.rootId)) send({ type: 'draw', root: root.rootId, tree: root.tree() });
    dirty.clear();
  };
  const changed = (element) => {
    let top = element;
    top.isTouched = true;
    while (top.parentNode) {
      top = top.parentNode;
      top.isTouched = true;
    }
    if (top.rootId === undefined) return;
    if (!dirty.size) queueMicrotask(draw);
    dirty.add(top);
  };
  const dashed = (name) => String(name).replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

  class TextNode {
    constructor(text) { Object.assign(this, { text: String(text), parentNode: null, nodeType: 3 }); }
    get textContent() { return this.text; }
    set textContent(text) { this.text = String(text); changed(this); }
    get nodeValue() { return this.text; }
    set nodeValue(text) { this.textContent = text; }
    get data() { return this.text; }
    get parentElement() { return this.parentNode; }
    remove() { this.parentNode?.removeChild(this); }
    replaceWith(...nodes) { putInPlace(this, nodes); }
    cloneNode() { return new TextNode(this.text); }
    tree() { return this.text; }
  }

  /** "div.note > a[href]" and the like: what a plugin looks for in a note. */
  function matcher(selector) {
    const one = (part) => {
      const tests = [];
      const rest = part.replace(/\[([\w-]+)(?:([~^$*]?=)["']?([^"'\]]*)["']?)?\]|([.#])([\w-]+)|^[\w-]+|^\*/g, (found, name, how, value, kind, word) => {
        if (name) {
          tests.push((el) => {
            const has = el.getAttribute(name);
            if (has === null || !how) return has !== null;
            return { '=': () => has === value, '^=': () => has.startsWith(value), '$=': () => has.endsWith(value), '*=': () => has.includes(value), '~=': () => has.split(/\s+/).includes(value) }[how]();
          });
        } else if (kind === '.') tests.push((el) => el.classList.contains(word));
        else if (kind === '#') tests.push((el) => el.id === word);
        else if (found !== '*') tests.push((el) => el.tag === found.toLowerCase());
        return '';
      });
      if (rest) unsupported(`The selector “${selector}”`);
      return (el) => tests.every((test) => test(el));
    };
    const ways = String(selector).split(',').map((way) => {
      const parts = way.trim().replace(/\s*>\s*/g, ' > ').split(/\s+/);
      return parts.flatMap((part, i) => (part === '>' ? [] : [{ test: one(part), isChild: parts[i - 1] === '>' }]));
    });
    const fits = (el, steps, at = steps.length - 1) => {
      if (!steps[at].test(el)) return false;
      if (at === 0) return true;
      for (let up = el.parentNode; up; up = up.parentNode) {
        if (fits(up, steps, at - 1)) return true;
        if (steps[at].isChild) return false;
      }
      return false;
    };
    return (el) => ways.some((steps) => fits(el, steps));
  }

  class El {
    constructor(tag) {
      Object.assign(this, { tag: String(tag).toLowerCase(), attrs: new Map(), styles: new Map(), childNodes: [], parentNode: null, listeners: new Map(), elId: newId(), nodeType: 1, isTouched: false });
    }

    get tagName() { return this.tag.toUpperCase(); }
    get nodeName() { return this.tagName; }
    get ownerDocument() { return self.document; }
    get doc() { return self.document; }
    get win() { return self; }
    get isConnected() {
      let top = this;
      while (top.parentNode) top = top.parentNode;
      return top.rootId !== undefined;
    }

    /* Around it */
    get parentElement() { return this.parentNode; }
    get children() { return this.childNodes.filter((node) => node.nodeType === 1); }
    get childElementCount() { return this.children.length; }
    get firstChild() { return this.childNodes[0] ?? null; }
    get lastChild() { return this.childNodes.at(-1) ?? null; }
    get firstElementChild() { return this.children[0] ?? null; }
    get lastElementChild() { return this.children.at(-1) ?? null; }
    beside(list, step) { return this.parentNode?.[list][this.parentNode[list].indexOf(this) + step] ?? null; }
    get nextSibling() { return this.beside('childNodes', 1); }
    get previousSibling() { return this.beside('childNodes', -1); }
    get nextElementSibling() { return this.beside('children', 1); }
    get previousElementSibling() { return this.beside('children', -1); }
    contains(node) {
      for (let at = node; at; at = at.parentNode) if (at === this) return true;
      return false;
    }
    put(next, nodes) {
      const added = nodes.flatMap((node) => (node?.isFragment ? [...node.childNodes] : [node])).map((node) => (node instanceof El || node instanceof TextNode ? node : new TextNode(node ?? '')));
      for (const node of added) {
        if (node.contains?.(this)) throw new Error('An element cannot be inside itself.');
        node.remove();
      }
      const at = next ? this.childNodes.indexOf(next) : -1;
      this.childNodes.splice(at < 0 ? this.childNodes.length : at, 0, ...added);
      for (const node of added) node.parentNode = this;
      changed(this);
    }
    append(...nodes) { this.put(null, nodes); }
    prepend(...nodes) { this.put(this.firstChild, nodes); }
    appendChild(node) { this.append(node); return node; }
    insertBefore(node, next) { this.put(next, [node]); return node; }
    insertAfter(node, before) { this.put(before?.nextSibling, [node]); return node; }
    removeChild(node) {
      this.childNodes = this.childNodes.filter((one) => one !== node);
      node.parentNode = null;
      changed(this);
      return node;
    }
    remove() { this.parentNode?.removeChild(this); }
    detach() { this.remove(); }
    empty() {
      for (const node of this.childNodes) node.parentNode = null;
      this.childNodes = [];
      changed(this);
    }
    replaceChildren(...nodes) { this.empty(); this.append(...nodes); }
    replaceWith(...nodes) { putInPlace(this, nodes); }
    cloneNode(isDeep) {
      const copy = new El(this.tag);
      copy.attrs = new Map(this.attrs);
      copy.styles = new Map(this.styles);
      if (isDeep) copy.append(...this.childNodes.map((node) => node.cloneNode(true)));
      return copy;
    }

    /* Looking in it */
    all() { return this.children.flatMap((child) => [child, ...child.all()]); }
    matches(selector) { return matcher(selector)(this); }
    querySelectorAll(selector) { return this.all().filter(matcher(selector)); }
    querySelector(selector) { return this.all().find(matcher(selector)) ?? null; }
    findAll(selector) { return this.querySelectorAll(selector); }
    find(selector) { return this.querySelector(selector); }
    closest(selector) {
      const fits = matcher(selector);
      for (let at = this; at; at = at.parentNode) if (fits(at)) return at;
      return null;
    }
    getElementsByTagName(tag) { return this.querySelectorAll(tag); }
    getElementsByClassName(name) { return this.querySelectorAll(`.${name}`); }

    /* Its words */
    get textContent() { return this.childNodes.map((node) => node.textContent).join(''); }
    set textContent(text) {
      this.empty();
      if (text !== null && text !== undefined && text !== '') this.append(String(text));
    }
    get innerText() { return this.textContent; }
    set innerText(text) { this.textContent = text; }
    get innerHTML() { return this.textContent; }
    set innerHTML(html) {
      if (/[<&]/.test(String(html))) unsupported('Setting innerHTML (use createEl() instead)');
      this.textContent = html;
    }
    insertAdjacentHTML() { unsupported('insertAdjacentHTML (use createEl() instead)'); }
    setText(text) {
      if (text?.isFragment) this.replaceChildren(text);
      else this.textContent = text;
    }
    getText() { return this.textContent; }
    appendText(text) { this.append(String(text)); }

    /* What it is */
    getAttribute(name) { return this.attrs.get(String(name).toLowerCase()) ?? null; }
    hasAttribute(name) { return this.attrs.has(String(name).toLowerCase()); }
    setAttribute(name, value) { this.attrs.set(String(name).toLowerCase(), String(value)); changed(this); }
    setAttributeNS(space, name, value) { this.setAttribute(name, value); }
    removeAttribute(name) { this.attrs.delete(String(name).toLowerCase()); changed(this); }
    toggleAttribute(name, isOn = !this.hasAttribute(name)) {
      if (isOn) this.setAttribute(name, '');
      else this.removeAttribute(name);
      return isOn;
    }
    getAttr(name) { return this.getAttribute(name); }
    setAttr(name, value) {
      if (value === null || value === undefined || value === false) this.removeAttribute(name);
      else this.setAttribute(name, value === true ? '' : value);
    }
    setAttrs(all) { for (const [name, value] of Object.entries(all)) this.setAttr(name, value); }
    get className() { return this.getAttribute('class') ?? ''; }
    set className(names) { this.setAttribute('class', names); }
    get classList() {
      const names = () => this.className.split(/\s+/).filter(Boolean);
      const set = (list) => { this.className = [...new Set(list)].join(' '); };
      return {
        add: (...more) => set([...names(), ...more]),
        remove: (...less) => set(names().filter((name) => !less.includes(name))),
        toggle(name, isOn = !names().includes(name)) {
          set(isOn ? [...names(), name] : names().filter((one) => one !== name));
          return isOn;
        },
        contains: (name) => names().includes(name),
        [Symbol.iterator]: () => names()[Symbol.iterator](),
      };
    }
    addClass(...names) { this.classList.add(...names); }
    addClasses(names) { this.classList.add(...names); }
    removeClass(...names) { this.classList.remove(...names); }
    toggleClass(names, isOn) { for (const name of [names].flat()) this.classList.toggle(name, isOn); }
    hasClass(name) { return this.classList.contains(name); }
    get dataset() {
      const at = (name) => `data-${dashed(name)}`;
      return new Proxy({}, {
        get: (_, name) => (typeof name === 'string' ? this.getAttribute(at(name)) ?? undefined : undefined),
        set: (_, name, value) => { this.setAttribute(at(name), value); return true; },
        has: (_, name) => this.hasAttribute(at(name)),
        deleteProperty: (_, name) => { this.removeAttribute(at(name)); return true; },
      });
    }
    get style() {
      const set = (name, value) => {
        if (value === '' || value === null || value === undefined) this.styles.delete(dashed(name));
        else this.styles.set(dashed(name), String(value));
        changed(this);
        return true;
      };
      const calls = { setProperty: set, removeProperty: (name) => set(name, ''), getPropertyValue: (name) => this.styles.get(name) ?? '' };
      return new Proxy({}, {
        get: (_, name) => (typeof name === 'string' ? calls[name] ?? this.styles.get(dashed(name)) ?? '' : undefined),
        set: (_, name, value) => {
          if (name !== 'cssText') return set(name, value);
          this.styles.clear();
          for (const rule of String(value).split(';')) if (rule.includes(':')) set(rule.slice(0, rule.indexOf(':')).trim(), rule.slice(rule.indexOf(':') + 1).trim());
          return true;
        },
      });
    }
    setCssStyles(styles) { Object.assign(this.style, styles); }
    setCssProps(styles) { for (const [name, value] of Object.entries(styles)) this.style.setProperty(name, value); }
    show() { this.hidden = false; this.style.display = ''; }
    hide() { this.style.display = 'none'; }
    toggle(isOn) { if (isOn) this.show(); else this.hide(); }
    isShown() { return this.styles.get('display') !== 'none'; }
    focus() { send({ type: 'focus', el: this.elId }); }
    blur() {}
    scrollIntoView() {}
    getBoundingClientRect() { return { x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
    getContext() { return unsupported('Drawing on a canvas (use createSvg() instead)'); }

    /* What happens in it */
    addEventListener(type, call) {
      if (!call) return;
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(call);
      changed(this);
    }
    removeEventListener(type, call) { this.listeners.get(type)?.delete(call); }
    onClickEvent(call) { this.addEventListener('click', call); }
    on(type, selector, call) {
      this.addEventListener(type, (event) => {
        const target = event.target.closest(selector);
        if (target && this.contains(target)) call.call(target, event, target);
      });
    }
    off() {}
    click() { happen(this, 'click', {}); }

    /* Making more */
    createEl(tag, about, call) {
      const el = new El(tag);
      const props = typeof about === 'string' ? { cls: about } : about ?? {};
      if (props.cls) el.classList.add(...[props.cls].flat().flatMap((names) => String(names).split(/\s+/)).filter(Boolean));
      if (props.text !== undefined) el.setText(props.text);
      for (const name of ['title', 'type', 'value', 'placeholder', 'href']) if (props[name] !== undefined) el[name] = props[name];
      if (props.attr) el.setAttrs(props.attr);
      if (props.prepend) this.prepend(el);
      else this.append(el);
      call?.(el);
      return el;
    }
    createDiv(about, call) { return this.createEl('div', about, call); }
    createSpan(about, call) { return this.createEl('span', about, call); }
    createSvg(tag, about, call) { return this.createEl(tag, about, call); }

    tree() {
      const tree = { i: this.elId, t: this.tag };
      if (this.ref !== undefined) {
        tree.r = this.ref;
        if (!this.isTouched) return { ...tree, u: true };
      }
      if (this.attrs.size) tree.a = Object.fromEntries(this.attrs);
      if (this.styles.size) tree.s = Object.fromEntries(this.styles);
      if (this.listeners.size) tree.e = [...this.listeners.keys()];
      if (this.markdown !== undefined) tree.m = this.markdown;
      tree.c = this.childNodes.map((node) => node.tree());
      return tree;
    }
  }
  function putInPlace(node, nodes) {
    const parent = node.parentNode;
    if (!parent) return;
    const next = node.nextSibling ?? parent.childNodes[parent.childNodes.indexOf(node) + 1] ?? null;
    parent.removeChild(node);
    parent.put(next, nodes);
  }
  for (const name of ['id', 'title', 'type', 'placeholder', 'href', 'src', 'alt', 'name', 'min', 'max', 'step', 'rows', 'role']) {
    Object.defineProperty(El.prototype, name, { get() { return this.getAttribute(name) ?? ''; }, set(value) { this.setAttribute(name, value); } });
  }
  for (const name of ['checked', 'disabled', 'hidden', 'open', 'selected', 'multiple', 'readOnly']) {
    Object.defineProperty(El.prototype, name, { get() { return this.hasAttribute(name); }, set(isOn) { this.toggleAttribute(name, Boolean(isOn)); } });
  }
  Object.defineProperty(El.prototype, 'value', {
    get() {
      const own = this.getAttribute('value');
      if (own !== null) return own;
      if (this.tag === 'option' || this.tag === 'textarea') return this.textContent;
      if (this.tag !== 'select') return '';
      const options = this.querySelectorAll('option');
      return (options.find((one) => one.selected) ?? options[0])?.value ?? '';
    },
    set(value) { this.setAttribute('value', value); },
  });
  for (const type of ['click', 'dblclick', 'input', 'change', 'keydown', 'keyup', 'focus', 'blur', 'submit', 'mouseenter', 'mouseleave']) {
    Object.defineProperty(El.prototype, `on${type}`, {
      get() { return this.own?.get(type) ?? null; },
      set(call) {
        this.own ??= new Map();
        this.removeEventListener(type, this.own.get(type));
        this.own.set(type, call);
        this.addEventListener(type, call);
      },
    });
  }

  /** Calls the listeners, from where it happened upwards. */
  function happen(target, type, about) {
    let isStopped = false;
    const stop = () => { isStopped = true; };
    const event = { ...about, type, target, preventDefault() {}, stopPropagation: stop, stopImmediatePropagation: stop };
    for (let at = target; at && !isStopped; at = at.parentNode) {
      event.currentTarget = at;
      for (const call of [...at.listeners.get(type) ?? []]) safely(() => (typeof call === 'function' ? call.call(at, event) : call.handleEvent(event)));
      if (['mouseenter', 'mouseleave', 'focus', 'blur'].includes(type)) break;
    }
  }

  const fragment = () => Object.assign(new El('div'), { isFragment: true });
  const loose = (tag, about, call) => {
    const el = fragment().createEl(tag, about, call);
    el.remove();
    return el;
  };
  const document = {
    createElement: (tag) => new El(tag), createElementNS: (space, tag) => new El(tag), createTextNode: (text) => new TextNode(text), createDocumentFragment: fragment,
    body: new El('body'), head: new El('head'), documentElement: new El('html'), activeElement: null,
    addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null,
  };
  Object.assign(self, {
    window: self, document, activeDocument: document, activeWindow: self, HTMLElement: El, Element: El, Node: El,
    createEl: loose, createSvg: loose, createDiv: (about, call) => loose('div', about, call), createSpan: (about, call) => loose('span', about, call),
    createFragment(call) {
      const made = fragment();
      call?.(made);
      return made;
    },
  });
  // Obsidian adds these two, and plugins count on them.
  String.prototype.contains ??= String.prototype.includes;
  Array.prototype.contains ??= Array.prototype.includes;

  /* The stars, as files */

  class TAbstractFile {}
  class TFolder extends TAbstractFile {}
  class TFile extends TAbstractFile {
    constructor(star) {
      super();
      this.take(star);
    }
    take({ id, title, path, createdAt, updatedAt, tags, properties }) {
      const folder = path.join('/');
      Object.assign(this, {
        id, name: `${title}.md`, basename: title, extension: 'md', path: `${folder ? `${folder}/` : ''}${title}.md`,
        stat: { ctime: Date.parse(createdAt ?? 0) || 0, mtime: Date.parse(updatedAt ?? 0) || 0, size: 0 },
        about: { tags: tags ?? [], properties: properties ?? {} },
        parent: Object.assign(new TFolder(), { path: folder || '/', name: path.at(-1) ?? '', isRoot: () => !folder }),
      });
    }
  }
  const files = new Map(); // star → file
  let active = null;
  let editing = null; // the Editor of the command that runs

  class Events {
    on(type, call, about) {
      const all = (this.calls ??= new Map());
      if (!all.has(type)) all.set(type, new Set());
      const one = about ? call.bind(about) : call;
      all.get(type).add(one);
      return { off: () => all.get(type).delete(one) };
    }
    off(type, call) { this.calls?.get(type)?.delete(call); }
    offref(ref) { ref?.off(); }
    trigger(type, ...args) { for (const call of [...this.calls?.get(type) ?? []]) safely(() => call(...args)); }
  }
  const normalizePath = (path) => String(path).replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/|\/$/g, '') || '/';
  const starPath = (path) => normalizePath(path).replace(/\.md$/i, '');
  const fileAt = (path) => [...files.values()].find((file) => file.path === normalizePath(path)) ?? null;
  const findFile = (target, from = '') => {
    const wanted = starPath(String(target).split(/[#|]/)[0]).toLowerCase();
    const found = [...files.values()].filter((file) => `/${starPath(file.path).toLowerCase()}`.endsWith(`/${wanted}`));
    const near = from.split('/').slice(0, -1).join('/') || '/';
    return found.find((file) => starPath(file.path).toLowerCase() === wanted) ?? found.find((file) => file.parent.path === near) ?? found[0] ?? null;
  };

  class Vault extends Events {
    getMarkdownFiles() { return [...files.values()]; }
    getFiles() { return this.getMarkdownFiles(); }
    getAllLoadedFiles() { return this.getMarkdownFiles(); }
    getAbstractFileByPath(path) { return fileAt(path); }
    getFileByPath(path) { return fileAt(path); }
    getName() { return start.galaxy; }
    read(file) { return ask('stars.read', file.id); }
    cachedRead(file) { return this.read(file); }
    modify(file, text) { return ask('stars.write', file.id, String(text)); }
    async process(file, change) {
      const text = change(await this.read(file));
      await this.modify(file, text);
      return text;
    }
    append(file, text) { return ask('stars.append', file.id, String(text)); }
    async create(path, text = '') {
      const star = await ask('stars.light', starPath(path), String(text));
      if (!files.has(star.id)) files.set(star.id, new TFile(star));
      return files.get(star.id);
    }
    rename(file, path) { return ask('stars.rename', file.id, starPath(path)); }
    delete(file) { return ask('stars.remove', file.id); }
    trash(file) { return this.delete(file); }
    get adapter() { return unsupported('The adapter (use app.vault instead)'); }
  }
  class MetadataCache extends Events {
    getFileCache(file) {
      const about = files.get(file?.id)?.about;
      return about ? { frontmatter: { ...about.properties, tags: about.tags }, tags: about.tags.map((tag) => ({ tag: `#${tag}` })) } : null;
    }
    getCache(path) { return this.getFileCache(fileAt(path)); }
    getFirstLinkpathDest(target, from) { return findFile(target, from); }
    fileToLinktext(file) { return file.basename; }
  }

  /* The text that is being written. Changes are made here too and sent in one go, so a plugin sees them at once. */

  class Editor {
    constructor({ id, text, from, to }) { Object.assign(this, { id, text, from, to, edits: [], isSending: false }); }
    sendSoon() {
      if (this.isSending) return;
      this.isSending = true;
      queueMicrotask(() => {
        send({ type: 'edits', editor: this.id, edits: this.edits, from: this.from, to: this.to });
        this.edits = [];
        this.isSending = false;
      });
    }
    change(from, to, insert) {
      this.edits.push({ from, to, insert });
      this.text = this.text.slice(0, from) + insert + this.text.slice(to);
      const moved = (at) => (at < from ? at : at <= to ? from + insert.length : at + insert.length - (to - from));
      [this.from, this.to] = [moved(this.from), moved(this.to)];
      this.sendSoon();
    }
    posToOffset({ line, ch }) {
      const lines = this.text.split('\n');
      const at = Math.min(Math.max(line, 0), lines.length - 1);
      return lines.slice(0, at).reduce((sum, one) => sum + one.length + 1, 0) + Math.min(Math.max(ch, 0), lines[at].length);
    }
    offsetToPos(offset) {
      const lines = this.text.slice(0, offset).split('\n');
      return { line: lines.length - 1, ch: lines.at(-1).length };
    }
    getValue() { return this.text; }
    setValue(text) { this.change(0, this.text.length, String(text)); }
    getLine(line) { return this.text.split('\n')[line] ?? ''; }
    setLine(line, text) { this.replaceRange(text, { line, ch: 0 }, { line, ch: this.getLine(line).length }); }
    lineCount() { return this.text.split('\n').length; }
    lastLine() { return this.lineCount() - 1; }
    getSelection() { return this.text.slice(this.from, this.to); }
    somethingSelected() { return this.from !== this.to; }
    getRange(from, to) { return this.text.slice(this.posToOffset(from), this.posToOffset(to)); }
    getCursor(which) { return this.offsetToPos(which === 'from' || which === 'anchor' ? this.from : this.to); }
    setCursor(at, ch = 0) { this.setSelection(typeof at === 'number' ? { line: at, ch } : at); }
    setSelection(from, to = from) {
      [this.from, this.to] = [this.posToOffset(from), this.posToOffset(to)].sort((a, b) => a - b);
      this.sendSoon();
    }
    replaceSelection(text) {
      this.change(this.from, this.to, String(text));
      this.from = this.to;
    }
    replaceRange(text, from, to = from) { this.change(this.posToOffset(from), this.posToOffset(to), String(text)); }
    focus() {}
    getDoc() { return this; }
  }

  /* What a plugin is made of */

  class Component {
    load() {
      if (this.isLoaded) return;
      this.isLoaded = true;
      this.onload?.();
      for (const child of this.parts ?? []) child.load();
    }
    unload() {
      this.isLoaded = false;
      for (const child of this.parts ?? []) child.unload();
      for (const call of this.ends ?? []) safely(call);
      this.ends = [];
      this.onunload?.();
    }
    addChild(child) {
      (this.parts ??= []).push(child);
      if (this.isLoaded) child.load();
      return child;
    }
    removeChild(child) {
      this.parts = (this.parts ?? []).filter((one) => one !== child);
      child.unload();
      return child;
    }
    register(call) { (this.ends ??= []).push(call); }
    registerEvent(ref) { this.register(() => ref?.off?.()); }
    registerInterval(timer) {
      this.register(() => clearInterval(timer));
      return timer;
    }
    registerDomEvent(el, type, call) {
      el?.addEventListener?.(type, call);
      this.register(() => el?.removeEventListener?.(type, call));
    }
  }
  class MarkdownRenderChild extends Component {
    constructor(el) {
      super();
      this.containerEl = el;
    }
  }
  class View extends Component {
    constructor(leaf) {
      super();
      Object.assign(this, { leaf, app });
    }
  }
  class ItemView extends View {
    constructor(leaf) {
      super(leaf);
      this.containerEl = new El('div');
      this.containerEl.createDiv();
      this.contentEl = this.containerEl.createDiv();
    }
    getIcon() { return ''; }
    addAction() { return new El('button'); }
  }
  class MarkdownView extends View {
    constructor(editor) {
      super(null);
      this.editor = editor;
      this.file = files.get(active) ?? null;
    }
    getViewType() { return 'markdown'; }
    getViewData() { return this.editor?.getValue() ?? ''; }
  }

  const handlers = { command: new Map(), block: new Map(), panel: new Map(), layer: new Map(), post: [], suggest: [], settings: [] };
  const register = (kind, name, about = {}) => send({ type: 'register', kind, name: String(name), ...about });

  class Plugin extends Component {
    constructor(appHere, manifest) {
      super();
      Object.assign(this, { app: appHere, manifest });
    }
    addCommand(command) {
      handlers.command.set(command.id, command);
      register('command', command.id, { label: String(command.name), needsEditor: Boolean(command.editorCallback ?? command.editorCheckCallback) });
      return command;
    }
    addRibbonIcon(icon, title, call) {
      this.addCommand({ id: `ribbon-${title}`, name: title, callback: () => call({}) });
      return new El('div');
    }
    addStatusBarItem() { return new El('div'); }
    addSettingTab(tab) {
      handlers.settings.push(tab);
      register('settings', 'settings');
    }
    registerMarkdownCodeBlockProcessor(language, call) {
      handlers.block.set(language.toLowerCase(), call);
      register('block', language.toLowerCase());
      return call;
    }
    registerMarkdownPostProcessor(call) {
      handlers.post.push(call);
      register('post', 'post');
      return call;
    }
    registerEditorSuggest(suggest) {
      handlers.suggest.push(suggest);
      register('suggest', 'suggest');
    }
    registerView(type, make) {
      const view = make({ view: null, app });
      handlers.panel.set(type, { view });
      register('panel', type, { label: String(view.getDisplayText?.() ?? type) });
    }
    registerEditorExtension() { unsupported('registerEditorExtension (use registerEditorSuggest, or a command with editorCallback)'); }
    registerExtensions() { unsupported('registerExtensions'); }
    registerHoverLinkSource() {}
    registerObsidianProtocolHandler() {}
    /** Only in HELIOS: a panel next to a star. draw(el, star) is called again for another star. */
    addPanel({ id, title, draw: drawPanel }) {
      handlers.panel.set(id, { draw: drawPanel });
      register('panel', id, { label: String(title) });
    }
    /** Only in HELIOS: stars() gives [{ star, color, label }], which get a ring on the Star Map. */
    addMapLayer({ id, name, stars: marked }) {
      handlers.layer.set(id, marked);
      register('layer', id, { label: String(name) });
    }
    async loadData() { return structuredClone(start.settings); }
    async saveData(settings) {
      start.settings = structuredClone(settings);
      await ask('settings.save', start.settings);
    }
  }

  class Setting {
    constructor(container) {
      this.settingEl = container.createDiv('setting-item');
      this.infoEl = this.settingEl.createDiv('setting-item-info');
      this.nameEl = this.infoEl.createDiv('setting-item-name');
      this.descEl = this.infoEl.createDiv('setting-item-description');
      this.controlEl = this.settingEl.createDiv('setting-item-control');
    }
    setName(text) { this.nameEl.setText(text); return this; }
    setDesc(text) { this.descEl.setText(text); return this; }
    setHeading() { this.settingEl.addClass('setting-item-heading'); return this; }
    setClass(name) { this.settingEl.addClass(name); return this; }
    setTooltip() { return this; }
    setDisabled() { return this; }
    then(call) { call(this); return this; }
    control(el, call, more = {}) {
      const isBox = el.type === 'checkbox';
      if (el.tag !== 'button') el.setAttribute('aria-label', this.nameEl.textContent);
      const read = () => (isBox ? el.checked : el.type === 'range' ? Number(el.value) : el.value);
      const part = { inputEl: el, selectEl: el, toggleEl: el, buttonEl: el, sliderEl: el, getValue: read };
      const calls = {
        setValue: (value) => { if (isBox) el.checked = value; else el.value = value ?? ''; },
        setPlaceholder: (text) => { el.placeholder = text; },
        setDisabled: (isOff) => { el.disabled = isOff; },
        setTooltip: (text) => { el.title = text; },
        onChange: (then) => el.addEventListener(isBox || el.tag === 'select' ? 'change' : 'input', () => then(read())),
        ...more,
      };
      for (const [name, make] of Object.entries(calls)) part[name] = (...args) => { make(...args); return part; };
      call(part);
      return this;
    }
    addText(call) { return this.control(this.controlEl.createEl('input', { type: 'text' }), call); }
    addSearch(call) { return this.control(this.controlEl.createEl('input', { type: 'search' }), call); }
    addTextArea(call) { return this.control(this.controlEl.createEl('textarea'), call); }
    addToggle(call) { return this.control(this.controlEl.createEl('input', { type: 'checkbox' }), call); }
    addSlider(call) {
      const el = this.controlEl.createEl('input', { type: 'range' });
      return this.control(el, call, { setLimits: (min, max, step) => el.setAttrs({ min, max, step }), setDynamicTooltip() {} });
    }
    addDropdown(call) {
      const el = this.controlEl.createEl('select');
      const addOption = (value, text) => el.createEl('option', { text, value });
      return this.control(el, call, { addOption, addOptions: (all) => Object.entries(all).forEach(([value, text]) => addOption(value, text)) });
    }
    addButton(call) {
      const el = this.controlEl.createEl('button', { cls: 'button' });
      return this.control(el, call, { setButtonText: (text) => el.setText(text), setIcon() {}, setCta() {}, setWarning() {}, setClass: (name) => el.addClass(name), onClick: (then) => el.addEventListener('click', then) });
    }
    addExtraButton(call) { return this.addButton(call); }
  }
  class PluginSettingTab {
    constructor(appHere, plugin) { Object.assign(this, { app: appHere, plugin, containerEl: new El('div') }); }
    display() {}
    hide() {}
  }
  class Notice {
    constructor(message) {
      this.noticeEl = new El('div');
      this.setMessage(message);
    }
    setMessage(message) {
      ask('ui.notice', typeof message === 'string' ? message : String(message?.textContent ?? message)).catch(report);
      return this;
    }
    hide() {}
  }
  const keepRoot = (el, id = `own-${newId()}`) => {
    el.rootId = id;
    roots.set(id, el);
    return id;
  };
  class Modal {
    constructor(appHere) {
      this.app = appHere;
      this.modalEl = this.containerEl = new El('div');
      this.titleEl = this.modalEl.createEl('h2');
      this.contentEl = this.modalEl.createDiv('modal-content');
      this.scope = { register() {} };
    }
    setTitle(text) { this.titleEl.setText(text); return this; }
    setContent(content) { this.contentEl.setText(content); return this; }
    open() {
      this.root = keepRoot(this.modalEl);
      safely(() => this.onOpen());
      ask('ui.modal', this.root, this.modalEl.tree()).then(() => {
        roots.delete(this.root);
        this.onClose();
      }).catch(report);
    }
    close() { ask('ui.close', this.root).catch(report); }
    onOpen() {}
    onClose() {}
  }
  class EditorSuggest {
    constructor(appHere) { Object.assign(this, { app: appHere, context: null, scope: { register() {} } }); }
    close() {}
    setInstructions() {}
  }

  const open = (target) => ask('ui.open', String(target));
  const leaf = { openFile: (file) => open(starPath(file.path)), setViewState: async () => {}, view: null };
  const workspace = Object.assign(new Events(), {
    layoutReady: true,
    onLayoutReady: (call) => safely(call),
    getActiveFile: () => files.get(active) ?? null,
    getActiveViewOfType: (type) => (type === MarkdownView && active && editing ? new MarkdownView(editing) : null),
    openLinkText: open,
    getLeaf: () => leaf, getRightLeaf: () => leaf, getLeftLeaf: () => leaf, getLeavesOfType: () => [],
    detachLeavesOfType() {}, revealLeaf() {}, iterateAllLeaves() {}, updateOptions() {},
  });
  Object.defineProperty(workspace, 'activeEditor', { get: () => (editing ? { editor: editing, file: files.get(active) ?? null } : null) });
  const vault = new Vault();
  const metadataCache = new MetadataCache();
  const app = {
    vault,
    metadataCache,
    workspace,
    fileManager: {
      renameFile: (file, path) => vault.rename(file, path),
      trashFile: (file) => vault.delete(file),
      generateMarkdownLink: (file) => `[[${file.basename}]]`,
      async processFrontMatter(file, change) {
        const before = await ask('stars.properties', file.id);
        const after = structuredClone(before);
        change(after);
        for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
          if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) await ask('stars.property', file.id, key, after[key] ?? null);
        }
      },
    },
  };
  /** The same in fewer words, for plugins that are made for HELIOS. */
  const stars = {
    list: () => [...files.values()].map((file) => ({ id: file.id, title: file.basename, path: starPath(file.path), tags: [...file.about.tags], properties: { ...file.about.properties }, createdAt: file.stat.ctime, changedAt: file.stat.mtime })),
    current: () => active,
    read: (id) => ask('stars.read', id),
    write: (id, text) => ask('stars.write', id, String(text)),
    append: (id, text) => ask('stars.append', id, String(text)),
    light: (path, text = '') => ask('stars.light', starPath(path), String(text)),
    rename: (id, path) => ask('stars.rename', id, starPath(path)),
    remove: (id) => ask('stars.remove', id),
    setProperty: (id, key, value) => ask('stars.property', id, key, value),
    links: () => ask('stars.links'),
    tags: () => ask('stars.tags'),
    open,
  };

  const scalar = (text) => {
    const value = text.trim();
    if (/^(["']).*\1$/s.test(value)) return value.slice(1, -1);
    if (/^\[.*\]$/s.test(value)) return value.slice(1, -1).split(',').filter((one) => one.trim()).map(scalar);
    if (value === '' || value === '~' || value === 'null') return null;
    if (value === 'true' || value === 'false') return value === 'true';
    return /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(value) ? Number(value) : value;
  };
  /** Lists, names with values, and those in each other: what people write in a block of a note. */
  function parseYaml(source) {
    const lines = String(source).split('\n').map((line) => line.replace(/(^|\s)#.*$/, '$1').trimEnd()).filter((line) => line.trim() && line.trim() !== '---');
    const depth = (line) => line.length - line.trimStart().length;
    const isItem = (line) => /^\s*-(?:\s|$)/.test(line);
    let at = 0;
    function block(least) {
      if (at >= lines.length || depth(lines[at]) < least) return null;
      const own = depth(lines[at]);
      if (isItem(lines[at])) {
        const list = [];
        while (at < lines.length && depth(lines[at]) === own && isItem(lines[at])) {
          const rest = lines[at].trimStart().slice(1);
          if (/^\s*[^\s"'[{][^:]*:(?:\s|$)/.test(rest)) {
            lines[at] = `${' '.repeat(own + 1)}${rest}`;
            list.push(block(own + 1));
          } else {
            at += 1;
            list.push(rest.trim() ? scalar(rest) : block(own + 1));
          }
        }
        return list;
      }
      if (!/^\s*[^:]+:(?:\s|$)/.test(lines[at])) {
        at += 1;
        return scalar(lines[at - 1]);
      }
      const found = {};
      while (at < lines.length && depth(lines[at]) === own) {
        const match = /^\s*("[^"]*"|'[^']*'|[^:]+):(?:\s+(.*))?$/.exec(lines[at]);
        if (!match) throw new Error(`This line could not be read: ${lines[at].trim()}`);
        at += 1;
        const isInside = at < lines.length && (depth(lines[at]) > own || (depth(lines[at]) === own && isItem(lines[at])));
        found[String(scalar(match[1]))] = match[2] ? scalar(match[2]) : isInside ? block(own) : null;
      }
      return found;
    }
    return block(0);
  }

  const debounce = (call, wait = 0, isAgain = false) => {
    let timer = null;
    const later = (...args) => {
      if (timer && !isAgain) return later;
      clearTimeout(timer);
      timer = setTimeout(() => { timer = null; call(...args); }, wait);
      return later;
    };
    later.cancel = () => { clearTimeout(timer); timer = null; };
    return later;
  };
  /** The only way to another site: HELIOS goes there, when an owner allowed that site. */
  const requestUrl = (about) => {
    const { url, method, headers, body, contentType } = typeof about === 'string' ? { url: about } : about;
    const asked = ask('network.request', { url, method, headers: { ...headers, ...(contentType && { 'content-type': contentType }) }, body }).then(({ status, type, text }) => {
      if (status >= 400 && about.throw !== false) throw Object.assign(new Error(`Request failed, status ${status}`), { status });
      return { status, text, headers: { 'content-type': type }, get json() { return JSON.parse(text); }, get arrayBuffer() { return new TextEncoder().encode(text).buffer; } };
    });
    const [text, json] = ['text', 'json'].map((part) => asked.then((answer) => answer[part]));
    // Most plugins only wait for one of the three. The others must not count as errors that nobody handled.
    for (const one of [text, json]) one.catch(() => {});
    return Object.assign(asked, { text, json });
  };
  const renderMarkdown = async (text, el) => {
    const box = el.createDiv();
    box.markdown = String(text);
    changed(box);
  };
  const known = {
    Plugin, Component, MarkdownRenderChild, View, ItemView, MarkdownView, PluginSettingTab, Setting, Notice, Modal, EditorSuggest, Events, TFile, TFolder, TAbstractFile, Vault, MetadataCache,
    stars, normalizePath, parseYaml, debounce, setIcon() {}, addIcon() {}, setTooltip: (el, text) => { el.title = text; },
    stringifyYaml: (value) => `${JSON.stringify(value, null, 2)}\n`,
    MarkdownRenderer: { render: (appHere, text, el) => renderMarkdown(text, el), renderMarkdown },
    getAllTags: (cache) => cache?.tags?.map(({ tag }) => tag) ?? null,
    getLinkpath: (link) => link.split('#')[0],
    Platform: { isDesktop: true, isMobile: false, isDesktopApp: false, isMobileApp: false, isMacOS: false },
    apiVersion: '1.5.0',
    requestUrl,
    request: async (about) => (await requestUrl(about)).text,
  };
  // Plugins extend names as soon as they are read, so one that is not here only fails when it is used.
  const obsidian = new Proxy(known, {
    get(all, name) {
      if (name in all || typeof name !== 'string' || ['__esModule', 'default', 'then'].includes(name)) return all[name];
      all[name] = class { constructor() { unsupported(name); } };
      return all[name];
    },
  });

  /* What the page asks */

  const contextOf = (el, star) => ({
    sourcePath: files.get(star)?.path ?? '',
    frontmatter: files.get(star)?.about.properties,
    addChild(child) { el.parts.push(child); child.load(); },
    getSectionInfo: () => null,
  });
  let offered = null; // what the last suggestions were
  const answers = {
    command(name, snapshot) {
      const command = handlers.command.get(name);
      if (!command) return undefined;
      editing = snapshot && new Editor(snapshot);
      const view = new MarkdownView(editing);
      const checked = (call, ...args) => (call(true, ...args) === false ? ask('ui.notice', `“${command.name}” has nothing to do here.`) : call(false, ...args));
      if (editing && command.editorCallback) return command.editorCallback(editing, view);
      if (editing && command.editorCheckCallback) return checked((...args) => command.editorCheckCallback(...args), editing, view);
      if (command.checkCallback) return checked((isCheck) => command.checkCallback(isCheck));
      return command.callback?.();
    },
    async block(root, language, source, star) {
      const el = Object.assign(new El('div'), { parts: [] });
      el.addClass(`block-language-${language}`);
      keepRoot(el, root);
      await handlers.block.get(language)(source, el, contextOf(el, star));
      dirty.delete(el);
      return el.tree();
    },
    async post(root, tree, star) {
      const build = (node) => {
        if (typeof node === 'string') return new TextNode(node);
        const el = new El(node.t);
        el.ref = node.r;
        el.attrs = new Map(Object.entries(node.a ?? {}));
        el.childNodes = node.c.map(build);
        for (const child of el.childNodes) child.parentNode = el;
        return el;
      };
      const el = Object.assign(build(tree), { parts: [] });
      for (const call of handlers.post) await safely(() => call(el, contextOf(el, star)));
      if (!el.isTouched) return null;
      keepRoot(el, root);
      return el.tree();
    },
    async panel(root, name, star) {
      const panel = handlers.panel.get(name);
      const el = panel.draw ? new El('div') : panel.view.containerEl;
      keepRoot(el, root);
      if (panel.draw) await panel.draw(el, star);
      else if (!panel.isOpen) {
        panel.isOpen = true;
        await panel.view.onOpen?.();
      }
      dirty.delete(el);
      return el.tree();
    },
    async settings(root) {
      const el = new El('div');
      keepRoot(el, root);
      for (const tab of handlers.settings) {
        tab.containerEl.empty();
        el.append(tab.containerEl);
        await tab.display();
      }
      dirty.delete(el);
      return el.tree();
    },
    layer: (name) => handlers.layer.get(name)(),
    async suggest(snapshot) {
      const editor = new Editor(snapshot);
      const file = files.get(active) ?? null;
      for (const suggest of handlers.suggest) {
        const trigger = suggest.onTrigger(editor.getCursor(), editor, file);
        if (!trigger) continue;
        suggest.context = { ...trigger, editor, file };
        const items = [...await suggest.getSuggestions(suggest.context) ?? []].slice(0, 50);
        offered = { suggest, items };
        return { from: editor.posToOffset(trigger.start), options: items.map((item) => { const el = new El('div'); suggest.renderSuggestion(item, el); return el.textContent; }) };
      }
      return null;
    },
    pick(index, snapshot) {
      const { suggest, items } = offered;
      const editor = new Editor(snapshot);
      suggest.context = { ...suggest.context, editor, end: editor.getCursor() };
      return suggest.selectSuggestion(items[index], {});
    },
    event(root, id, type, about) {
      const top = roots.get(root);
      const target = top && [top, ...top.all()].find((el) => el.elId === id);
      if (!target) return;
      // What was typed is on the page already, so it is not sent back.
      if (about.value !== undefined) target.attrs.set('value', about.value);
      if (about.checked === true) target.attrs.set('checked', '');
      if (about.checked === false) target.attrs.delete('checked');
      happen(target, type, about);
    },
    close(root) {
      const el = roots.get(root);
      roots.delete(root);
      for (const child of el?.parts ?? []) safely(() => child.unload());
    },
    stars({ list = [], gone = [], isAll }) {
      if (isAll) files.clear();
      for (const id of gone) {
        const file = files.get(id);
        files.delete(id);
        if (file) vault.trigger('delete', file);
      }
      for (const star of list) {
        const file = files.get(star.id);
        if (!file) {
          files.set(star.id, new TFile(star));
          if (!isAll) vault.trigger('create', files.get(star.id));
          continue;
        }
        const was = file.path;
        file.take(star);
        if (file.path !== was) vault.trigger('rename', file, was);
        vault.trigger('modify', file);
        metadataCache.trigger('changed', file, '', metadataCache.getFileCache(file));
      }
      if (isAll) metadataCache.trigger('resolved');
    },
    active(id) {
      active = id;
      editing = null;
      workspace.trigger('file-open', files.get(id) ?? null);
      workspace.trigger('active-leaf-change', null);
    },
  };

  port.onmessage = async ({ data }) => {
    if (data.type === 'ping') return send({ type: 'pong' });
    if (data.type === 'answer') {
      const asked = waiting.get(data.id);
      waiting.delete(data.id);
      return data.error === undefined ? asked?.done(data.value) : asked?.failed(new Error(data.error));
    }
    try {
      const value = await answers[data.what](...data.args);
      return data.id && send({ type: 'answer', id: data.id, value: value ?? null });
    } catch (error) {
      return data.id ? send({ type: 'answer', id: data.id, error: String(error?.message ?? error).slice(0, 500) }) : report(error);
    }
  };
  self.addEventListener('unhandledrejection', (event) => {
    event.preventDefault();
    report(event.reason);
  });

  (async () => {
    try {
      answers.stars({ list: start.stars ?? [], isAll: true });
      active = start.active;
      const module = { exports: {} };
      self.helios = { module, require: (name) => (name === 'obsidian' || name === 'helios' ? obsidian : unsupported(`require(“${name}”)`)) };
      importScripts(URL.createObjectURL(new Blob([`(function (module, exports, require) {${start.code}\n})(helios.module, helios.module.exports, helios.require);`], { type: 'text/javascript' })));
      const Made = module.exports.default ?? module.exports;
      if (typeof Made !== 'function') throw new Error('Its main.js does not export a plugin.');
      const plugin = new Made(app, start.manifest);
      plugin.isLoaded = true;
      await plugin.onload?.();
      for (const child of plugin.parts ?? []) child.load();
      send({ type: 'ready' });
    } catch (error) {
      send({ type: 'failed', message: String(error?.message ?? error).slice(0, 500) });
    }
  })();
};
