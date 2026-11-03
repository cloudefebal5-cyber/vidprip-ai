// Small, safe Markdown + LaTeX renderer (no dependencies). KaTeX is loaded lazily from a CDN.
(function () {
  const KATEX_VERSION = '0.16.11';
  const esc = (v) => String(v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  function inline(s) {
    return s
      .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/__(.+?)__/g, '<strong>$1</strong>')
      .replace(/(^|[^*\w])\*(?![\s*])(.+?)(?<![\s*])\*(?!\*)/g, '$1<em>$2</em>')
      .replace(/~~(.+?)~~/g, '<del>$1</del>');
  }

  const startsBlock = (l) => /^(#{1,4})\s+/.test(l) || /^\s*([-*•])\s+/.test(l) || /^\s*\d+[.)]\s+/.test(l) ||
    /^&gt;\s?/.test(l) || /^\s*([-*_])\1{2,}\s*$/.test(l) || /^\u0000\d+\u0000$/.test(l.trim());

  function renderMarkdown(source) {
    const stash = [];
    const keep = (html) => { stash.push(html); return `\u0000${stash.length - 1}\u0000`; };
    const math = (tex, display) =>
      keep(`<span class="vp-math${display ? ' vp-math-d' : ''}" data-display="${display ? 1 : 0}">${esc(tex.trim())}</span>`);

    let text = String(source ?? '').replace(/\r\n/g, '\n').replace(/\u0000/g, '');
    text = text.replace(/```[\w+-]*\n?([\s\S]*?)```/g, (m, code) =>
      keep(`<pre class="vp-code"><code>${esc(code.replace(/\n$/, ''))}</code></pre>`));
    text = text.replace(/\$\$([\s\S]+?)\$\$/g, (m, t) => math(t, true));
    text = text.replace(/\\\[([\s\S]+?)\\\]/g, (m, t) => math(t, true));
    text = text.replace(/\\\(([\s\S]+?)\\\)/g, (m, t) => math(t, false));
    text = text.replace(/(?<![\\$\w])\$(?![\s$])([^$\n]+?)(?<![\s\\])\$(?![\d$])/g, (m, t) => math(t, false));
    text = text.replace(/`([^`\n]+)`/g, (m, c) => keep(`<code>${esc(c)}</code>`));

    const lines = esc(text).split('\n');
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i += 1; continue; }

      if (/^\u0000\d+\u0000$/.test(line.trim())) { out.push(line.trim()); i += 1; continue; }

      let m = line.match(/^(#{1,4})\s+(.*)$/);
      if (m) { out.push(`<h${m[1].length + 2}>${inline(m[2])}</h${m[1].length + 2}>`); i += 1; continue; }

      if (/^\s*([-*_])\1{2,}\s*$/.test(line)) { out.push('<hr>'); i += 1; continue; }

      if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
        const cells = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim()));
        const head = cells(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) { rows.push(cells(lines[i])); i += 1; }
        out.push(`<div class="vp-table-wrap"><table><thead><tr>${head.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${
          rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
        continue;
      }

      if (/^&gt;\s?/.test(line)) {
        const quote = [];
        while (i < lines.length && /^&gt;\s?/.test(lines[i])) { quote.push(lines[i].replace(/^&gt;\s?/, '')); i += 1; }
        out.push(`<blockquote>${inline(quote.join('<br>'))}</blockquote>`);
        continue;
      }

      const ul = /^(\s*)([-*•])\s+(.*)$/;
      const ol = /^(\s*)(\d+)[.)]\s+(.*)$/;
      if (ul.test(line) || ol.test(line)) {
        const ordered = ol.test(line);
        const re = ordered ? ol : ul;
        const items = [];
        while (i < lines.length && re.test(lines[i])) {
          const mm = lines[i].match(re);
          const indent = Math.min(Math.floor(mm[1].replace(/\t/g, '  ').length / 2), 3);
          items.push(`<li style="margin-left:${indent * 18}px"${ordered && items.length === 0 && Number(mm[2]) > 1 ? ` value="${mm[2]}"` : ''}>${inline(mm[3])}</li>`);
          i += 1;
        }
        out.push(`<${ordered ? 'ol' : 'ul'}>${items.join('')}</${ordered ? 'ol' : 'ul'}>`);
        continue;
      }

      const para = [line];
      i += 1;
      while (i < lines.length && lines[i].trim() && !startsBlock(lines[i]) &&
        !(lines[i].includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?/.test(lines[i + 1]))) {
        para.push(lines[i]); i += 1;
      }
      out.push(`<p>${inline(para.join('<br>'))}</p>`);
    }

    let html = out.join('');
    // placeholders can be nested only one level deep; run twice to be safe
    for (let n = 0; n < 2; n += 1) html = html.replace(/\u0000(\d+)\u0000/g, (m, idx) => stash[Number(idx)] ?? '');
    return html;
  }

  let katexPromise = null;
  function loadKatex() {
    if (window.katex) return Promise.resolve(window.katex);
    if (!katexPromise) {
      katexPromise = new Promise((resolve, reject) => {
        const css = document.createElement('link');
        css.rel = 'stylesheet';
        css.href = `https://cdn.jsdelivr.net/npm/katex@${KATEX_VERSION}/dist/katex.min.css`;
        document.head.appendChild(css);
        const script = document.createElement('script');
        script.src = `https://cdn.jsdelivr.net/npm/katex@${KATEX_VERSION}/dist/katex.min.js`;
        script.onload = () => resolve(window.katex);
        script.onerror = () => { katexPromise = null; reject(new Error('Math renderer could not be loaded')); };
        document.head.appendChild(script);
      });
    }
    return katexPromise;
  }

  const mathCache = new Map();
  function typesetMath(root) {
    let nodes = [...(root || document).querySelectorAll('.vp-math:not([data-done])')];
    if (!nodes.length) return;
    // Formulas already rendered once (e.g. while the answer is typing) are reused instantly.
    nodes = nodes.filter((node) => {
      const hit = mathCache.get(`${node.dataset.display}|${node.textContent}`);
      if (hit === undefined) return true;
      node.innerHTML = hit;
      node.dataset.done = '1';
      return false;
    });
    if (!nodes.length) return;
    loadKatex().then((katex) => {
      nodes.forEach((node) => {
        const key = `${node.dataset.display}|${node.textContent}`;
        try {
          katex.render(node.textContent, node, { displayMode: node.dataset.display === '1', throwOnError: false, strict: 'ignore' });
          if (mathCache.size < 300) mathCache.set(key, node.innerHTML);
        } catch (error) { /* leave the raw formula visible */ }
        node.dataset.done = '1';
      });
    }).catch((error) => console.info(error.message));
  }

  window.renderMarkdown = renderMarkdown;
  window.typesetMath = typesetMath;
})();
