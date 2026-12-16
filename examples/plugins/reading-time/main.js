// An example plugin for HELIOS. It uses each thing that a plugin can add once. See docs/PLUGINS.md.
// For HELIOS and Obsidian alike: addPanel() and addMapLayer() are only there in HELIOS.
const { Notice, Plugin, PluginSettingTab, Setting, EditorSuggest, stars } = require('obsidian');

const DEFAULTS = { speed: 230 };
const countWords = (text) => (text.match(/[\p{L}\p{N}’'-]+/gu) ?? []).length;
const inWords = (count, one, more = `${one}s`) => `${count} ${count === 1 ? one : more}`;

class ReadingTime extends Plugin {
  async onload() {
    this.settings = { ...DEFAULTS, ...await this.loadData() };

    // In "Warp to…", on any page.
    this.addCommand({
      id: 'longest',
      name: 'Find the longest star',
      callback: async () => {
        let best = null;
        for (const file of this.app.vault.getMarkdownFiles().slice(0, 300)) {
          const words = countWords(await this.app.vault.read(file));
          if (!best || words > best.words) best = { file, words };
        }
        new Notice(best ? `${best.file.basename} has ${inWords(best.words, 'word')}.` : 'There are no stars yet.');
      },
    });
    // In "Warp to…" while you write.
    this.addCommand({
      id: 'insert',
      name: 'Write the reading time at the cursor',
      editorCallback: (editor) => editor.replaceSelection(this.say(countWords(editor.getValue()))),
    });

    // A block of code between ```reading-time and ```, with one star on each line.
    this.registerMarkdownCodeBlockProcessor('reading-time', async (source, el) => {
      const table = el.createEl('table');
      const head = table.createEl('thead').createEl('tr');
      for (const name of ['Star', 'Reading time']) head.createEl('th', { text: name });
      const body = table.createEl('tbody');
      for (const name of source.split('\n').map((line) => line.trim()).filter(Boolean)) {
        const file = this.app.metadataCache.getFirstLinkpathDest(name, '');
        const row = body.createEl('tr');
        if (file) row.createEl('td').createEl('a', { text: file.basename, cls: 'internal-link', href: file.path });
        else row.createEl('td', { text: name });
        row.createEl('td', { text: file ? this.say(countWords(await this.app.vault.cachedRead(file))) : 'There is no such star.' });
      }
    });

    // A change to the page of every note: {{words}} becomes the number of words on it.
    this.registerMarkdownPostProcessor((el) => {
      for (const code of el.querySelectorAll('code')) {
        if (code.textContent === '{{words}}') code.replaceWith(createSpan({ cls: 'reading-time', text: inWords(countWords(el.textContent), 'word') }));
      }
    });

    // Suggestions after ;; in a text.
    this.registerEditorSuggest(new Snippets(this.app));

    this.addSettingTab(new Settings(this.app, this));

    if (!this.addPanel) return;
    // Next to a star.
    this.addPanel({
      id: 'time',
      title: 'Reading time',
      draw: async (el, star) => {
        el.empty();
        const line = el.createEl('p');
        const count = async () => line.setText(this.say(countWords(await stars.read(star))));
        el.createEl('button', { text: 'Count again' }).addEventListener('click', count);
        await count();
      },
    });
    // On the Star Map, under "Options" on a small screen.
    this.addMapLayer({
      id: 'recent',
      name: 'Changed this week',
      stars: () => stars.list().filter(({ changedAt }) => Date.now() - changedAt < 7 * 86_400_000).map(({ id }) => ({ star: id, color: '#8fc7d9', label: 'Changed this week' })),
    });
  }

  say(words) {
    return `${inWords(Math.max(1, Math.round(words / this.settings.speed)), 'minute')}, ${inWords(words, 'word')}`;
  }
}

class Snippets extends EditorSuggest {
  onTrigger(cursor, editor) {
    const typed = /;;(\w*)$/.exec(editor.getLine(cursor.line).slice(0, cursor.ch));
    return typed && { start: { line: cursor.line, ch: typed.index }, end: cursor, query: typed[1] };
  }

  getSuggestions({ query }) {
    return ['Short read', 'Long read', 'Read this first'].filter((text) => text.toLowerCase().includes(query.toLowerCase()));
  }

  renderSuggestion(text, el) {
    el.setText(text);
  }

  selectSuggestion(text) {
    const { editor, start, end } = this.context;
    editor.replaceRange(`**${text}.** `, start, end);
  }
}

class Settings extends PluginSettingTab {
  display() {
    this.containerEl.empty();
    new Setting(this.containerEl)
      .setName('Words in a minute')
      .setDesc('Most people read between 200 and 260.')
      .addText((text) => text.setValue(String(this.plugin.settings.speed)).onChange(async (value) => {
        const speed = Number(value);
        if (!(speed >= 50 && speed <= 1000)) return;
        this.plugin.settings.speed = speed;
        await this.plugin.saveData(this.plugin.settings);
      }));
  }
}

module.exports = ReadingTime;
