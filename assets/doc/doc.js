/* ============================================================================
   只读产物里的附件查看器
   - 附件数据来自 <script id="DATA"> 的 att 字段（base64）
   - 卡片是保存时固化好的静态 DOM，这里只负责“预览 / 下载”
   - xlsx 只有在文档真的带表格附件时，产物才会内嵌 SheetJS
   ========================================================================== */
(function () {
  'use strict';

  var ATT = {};
  try {
    var dataNode = document.getElementById('DATA');
    var data = JSON.parse((dataNode && dataNode.textContent) || '{}');
    if (data && data.att) { ATT = data.att; }
  } catch (e) { ATT = {}; }

  var modal = document.getElementById('attModal');
  var titleNode = document.getElementById('attTitle');
  var bodyNode = document.getElementById('attBody');
  var modalAtt = null;


  function esc(s) {
    return (s == null ? '' : String(s))
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function b64ToU8(b64) {
    var bin = atob(b64), u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) { u[i] = bin.charCodeAt(i); }
    return u;
  }
  function utf8(bytes) { return new TextDecoder('utf-8').decode(bytes); }
  function extOf(name) {
    var m = /\.([a-z0-9]+)$/i.exec(name || '');
    return m ? m[1].toLowerCase() : '';
  }
  function fmtSize(n) {
    if (n < 1024) { return n + ' B'; }
    if (n < 1048576) { return (n / 1024).toFixed(1) + ' KB'; }
    return (n / 1048576).toFixed(1) + ' MB';
  }
  function isImg(e) { return ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'].indexOf(e) >= 0; }
  function isText(e) {
    return ['txt', 'md', 'log', 'json', 'csv', 'tsv', 'js', 'ts', 'css', 'html', 'xml', 'yml',
      'yaml', 'py', 'java', 'c', 'cpp', 'cc', 'h', 'hpp', 'sh', 'sql', 'ini', 'conf', 'go',
      'rs', 'rb', 'php'].indexOf(e) >= 0;
  }

  function openModal(title, html) {
    if (!modal) { return; }
    titleNode.textContent = title;
    bodyNode.innerHTML = html;
    modal.hidden = false;
  }
  function closeModal() {
    if (!modal) { return; }
    modal.hidden = true;
    bodyNode.innerHTML = '';
    modalAtt = null;

  }

  /* ---------- CSV / 表格 ---------- */
  function gridToTable(grid) {
    if (!grid.length) { return '<div class="mmsg">（空表）</div>'; }
    var h = '<table class="xl">';
    for (var r = 0; r < grid.length; r++) {
      h += '<tr>';
      for (var c = 0; c < grid[r].length; c++) {
        var v = esc(grid[r][c] == null ? '' : grid[r][c]);
        h += r === 0 ? '<td>' + v + '</td>' : '<td>' + v + '</td>';
      }
      h += '</tr>';
    }
    return h + '</table>';
  }
  function csvToGrid(text) {
    var lines = text.replace(/\r\n/g, '\n').split('\n');
    var g = [];
    for (var i = 0; i < lines.length; i++) {
      if (lines[i] === '' && i === lines.length - 1) { continue; }
      var row = [], cur = '', q = false;
      for (var j = 0; j < lines[i].length; j++) {
        var ch = lines[i][j];
        if (q) {
          if (ch === '"') { if (lines[i][j + 1] === '"') { cur += '"'; j++; } else { q = false; } }
          else { cur += ch; }
        } else if (ch === '"') { q = true; }
        else if (ch === ',') { row.push(cur); cur = ''; }
        else { cur += ch; }
      }
      row.push(cur);
      g.push(row);
    }
    return g;
  }
  function showCsv(btn, mode) {
    var a = ATT[modalAtt];
    if (!a) { return; }
    var txt = utf8(b64ToU8(a.b64));
    document.getElementById('csvbox').innerHTML = mode
      ? gridToTable(csvToGrid(txt))
      : '<pre class="mpre">' + esc(txt) + '</pre>';
    var bs = btn.parentNode.children;
    for (var i = 0; i < bs.length; i++) { bs[i].className = i === mode ? 'on' : ''; }
  }

  /* ---------- xlsx 只读预览：渲染逻辑来自界面共用的 AttXlsx ---------- */
  function renderXlsx(id) {
    var a = ATT[id];
    if (!a) { return; }
    if (typeof XLSX === 'undefined' || !window.AttXlsx) {
      bodyNode.innerHTML = '<div class="mmsg">当前产物未内嵌表格组件，请下载后用 Excel/WPS 打开。</div>';
      return;
    }
    window.AttXlsx.render(bodyNode, b64ToU8(a.b64), XLSX);
  }

  /* ---------- Markdown 渲染 ----------
     产物里不含 Vditor（只读文档要能离线双击打开，不想再扛一份编辑器），
     所以这里自带一个够用的小渲染器：标题 / 段落 / 列表 / 引用 / 代码块 /
     表格 / 分隔线 / 行内强调 / 链接 / 图片。排版交给内嵌的 .vditor-reset 样式。 */
  function mdInline(s) {
    var out = esc(s);
    var codes = [];
    out = out.replace(/`([^`]+)`/g, function (_, code) {
      codes.push('<code>' + code + '</code>');
      return '\u0000' + (codes.length - 1) + '\u0000';
    });
    out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, function (_, alt, src) {
      return '<img src="' + src + '" alt="' + alt + '">';
    });
    out = out.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, function (_, text, href) {
      return '<a href="' + href + '" target="_blank" rel="noreferrer">' + text + '</a>';
    });
    out = out.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
    out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    out = out.replace(/\u0000(\d+)\u0000/g, function (_, i) { return codes[+i]; });
    return out;
  }

  function mdTable(lines, i) {
    var head = splitRow(lines[i]);
    var align = splitRow(lines[i + 1]).map(function (c) {
      if (/^:-+:$/.test(c)) { return 'center'; }
      if (/^-+:$/.test(c)) { return 'right'; }
      return '';
    });
    var h = '<table><thead><tr>';
    head.forEach(function (c, k) {
      h += '<th' + (align[k] ? ' style="text-align:' + align[k] + '"' : '') + '>' + mdInline(c) + '</th>';
    });
    h += '</tr></thead><tbody>';
    i += 2;
    for (; i < lines.length; i++) {
      if (!lines[i].trim() || lines[i].indexOf('|') < 0) { break; }
      h += '<tr>';
      splitRow(lines[i]).forEach(function (c) { h += '<td>' + mdInline(c) + '</td>'; });
      h += '</tr>';
    }
    return { html: h + '</tbody></table>', next: i };
  }

  function splitRow(line) {
    var s = line.trim().replace(/^\|/, '').replace(/\|$/, '');
    return s.split('|').map(function (c) { return c.trim(); });
  }

  function mdList(lines, i) {
    var indent = (/^\s*/.exec(lines[i]) || [''])[0].length;
    var ordered = /^\s*\d+[.)]\s+/.test(lines[i]);
    var re = ordered ? /^(\s*)\d+[.)]\s+(.*)$/ : /^(\s*)[-*+]\s+(.*)$/;
    var tag = ordered ? 'ol' : 'ul';
    var h = '<' + tag + '>';
    while (i < lines.length) {
      var s = re.exec(lines[i]);
      if (!s || s[1].length !== indent) { break; }
      var item = s[2];
      var task = /^\[([ xX])\]\s+(.*)$/.exec(item);
      var inner;
      if (task) {
        inner = '<input type="checkbox" disabled' + (task[1] === ' ' ? '' : ' checked') + '> ' + mdInline(task[2]);
      } else {
        inner = mdInline(item);
      }
      i++;
      // 缩进更深的下一行是子列表（md 附件里嵌套一层很常见）。
      if (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i]) &&
        (/^\s*/.exec(lines[i]) || [''])[0].length > indent) {
        var sub = mdList(lines, i);
        inner += sub.html;
        i = sub.next;
      }
      h += '<li' + (task ? ' class="md-task"' : '') + '>' + inner + '</li>';
    }
    return { html: h + '</' + tag + '>', next: i };
  }

  function mdToHtml(src) {
    var lines = String(src || '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
    var out = [];
    for (var i = 0; i < lines.length;) {
      var line = lines[i];
      if (!line.trim()) { i++; continue; }

      var fence = /^\s*(```+|~~~+)\s*([^\s`]*)/.exec(line);
      if (fence) {
        var mark = fence[1].charAt(0);
        var code = [];
        i++;
        while (i < lines.length && !new RegExp('^\\s*' + mark + '{' + fence[1].length + ',}\\s*$').test(lines[i])) {
          code.push(lines[i]);
          i++;
        }
        i++;
        out.push('<pre><code' + (fence[2] ? ' class="language-' + esc(fence[2]) + '"' : '') + '>'
          + esc(code.join('\n')) + '</code></pre>');
        continue;
      }

      var head = /^(#{1,6})\s+(.*)$/.exec(line);
      if (head) {
        var lv = head[1].length;
        out.push('<h' + lv + '>' + mdInline(head[2].replace(/\s*#+\s*$/, '')) + '</h' + lv + '>');
        i++;
        continue;
      }

      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push('<hr>'); i++; continue; }

      if (/^\s*>/.test(line)) {
        var quote = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) {
          quote.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        out.push('<blockquote>' + mdToHtml(quote.join('\n')) + '</blockquote>');
        continue;
      }

      if (line.indexOf('|') >= 0 && i + 1 < lines.length &&
        /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/.test(lines[i + 1])) {
        var tb = mdTable(lines, i);
        out.push(tb.html);
        i = tb.next;
        continue;
      }

      if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
        var ls = mdList(lines, i);
        out.push(ls.html);
        i = ls.next;
        continue;
      }

      var para = [line.trim()];
      i++;
      while (i < lines.length && lines[i].trim() &&
        !/^\s*(```|~~~|#{1,6}\s|>|([-*+]|\d+[.)])\s)/.test(lines[i]) &&
        !/^\s*([-*_])(\s*\1){2,}\s*$/.test(lines[i])) {
        para.push(lines[i].trim());
        i++;
      }
      out.push('<p>' + mdInline(para.join(' ')) + '</p>');
    }
    return out.join('\n');
  }

  function showMd(btn, mode) {
    var a = ATT[modalAtt];
    if (!a) { return; }
    var box = document.getElementById('mdbox');
    if (!box) { return; }
    if (mode) {
      box.className = 'att-body';
      box.innerHTML = '<pre class="mpre">' + esc(utf8(b64ToU8(a.b64))) + '</pre>';
    } else {
      box.className = 'att-body md-preview vditor-reset';
      box.innerHTML = mdToHtml(utf8(b64ToU8(a.b64)));
    }
    var bs = btn.parentNode.children;
    for (var i = 0; i < bs.length; i++) { bs[i].className = i === mode ? 'on' : ''; }
  }

  /* ---------- 预览 ---------- */
  function attBodyHtml(a, e) {
    if (isImg(e)) {
      return '<div class="att-body"><img src="data:image/'
        + (e === 'svg' ? 'svg+xml' : e) + ';base64,' + a.b64 + '" alt="' + esc(a.name) + '"></div>';
    }
    if (e === 'md' || e === 'markdown') {
      var mdTxt = '';
      try { mdTxt = utf8(b64ToU8(a.b64)); }
      catch (err) { return '<div class="mmsg">读取失败：' + esc(err.message) + '</div>'; }
      return '<div class="att-tabs">'
        + '<button type="button" class="on" data-md="0">预览</button>'
        + '<button type="button" data-md="1">原文</button></div>'
        + '<div class="att-body md-preview vditor-reset" id="mdbox">' + mdToHtml(mdTxt) + '</div>';
    }
    if (isText(e)) {
      var txt = '';
      try { txt = utf8(b64ToU8(a.b64)); }
      catch (err) { return '<div class="mmsg">读取失败：' + esc(err.message) + '</div>'; }
      if (e === 'csv' || e === 'tsv') {
        return '<div class="att-tabs">'
          + '<button type="button" class="on" data-csv="0">原文</button>'
          + '<button type="button" data-csv="1">表格</button></div>'
          + '<div class="att-body" id="csvbox"><pre class="mpre">' + esc(txt) + '</pre></div>';
      }
      return '<div class="att-body"><pre class="mpre">' + esc(txt) + '</pre></div>';
    }
    if (e === 'xlsx') { return '<div class="mmsg">正在解析表格…</div>'; }
    if (e === 'xls' || e === 'ods') {
      return '<div class="mmsg">旧版二进制 / ODS 格式暂不支持内嵌预览，请下载后用 Excel/WPS 打开。</div>';
    }
    return '<div class="mmsg">该类型不支持预览，请点「下载」查看。</div>';
  }

  function previewAtt(id) {
    var a = ATT[id];
    if (!a) { return; }
    var e = extOf(a.name);
    modalAtt = id;
    openModal(a.name, attBodyHtml(a, e));
    if (e === 'xlsx') { renderXlsx(id); }
  }

  function downloadAtt(id) {
    var a = ATT[id];
    if (!a) { return; }
    var link = document.createElement('a');
    link.href = 'data:' + (a.mime || 'application/octet-stream') + ';base64,' + a.b64;
    link.download = a.name;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  /* ---------- 事件 ---------- */
  document.addEventListener('click', function (ev) {
    var closer = ev.target.closest && ev.target.closest('[data-close]');
    if (closer) { closeModal(); return; }

    

    

    var csv = ev.target.closest && ev.target.closest('[data-csv]');
    if (csv) { showCsv(csv, parseInt(csv.getAttribute('data-csv'), 10) || 0); return; }

    var mdBtn = ev.target.closest && ev.target.closest('[data-md]');
    if (mdBtn) { showMd(mdBtn, parseInt(mdBtn.getAttribute('data-md'), 10) || 0); return; }

    var btn = ev.target.closest && ev.target.closest('[data-a]');
    if (!btn) { return; }
    ev.preventDefault();
    ev.stopPropagation();
    var id = btn.getAttribute('data-id');
    var act = btn.getAttribute('data-a');
    if (act === 'pv') { previewAtt(id); }
    else if (act === 'dl') { downloadAtt(id); }
  });

  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && modal && !modal.hidden) { closeModal(); }
  });

  if (modal) {
    modal.addEventListener('click', function (ev) {
      if (ev.target === modal) { closeModal(); }
    });
  }

  // 供编辑器固化正文时复用同一套卡片渲染（编辑器不加载本脚本，仅产物需要）。
  window.__DOC_ATT = { fmtSize: fmtSize, extOf: extOf };
})();