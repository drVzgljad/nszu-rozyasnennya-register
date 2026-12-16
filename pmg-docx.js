/* pmg-docx.js — документ Word (.docx) з браузера, без залежностей.
   Спільний модуль порталу (з 16.12.2026): PMG_DOCX.build(opts) → Blob, PMG_DOCX.download(opts) → імʼя файла.
   Підключати ПІСЛЯ pmg-xlsx.js: ZIP той самий (PMG_XLSX.zip).

   opts = {
     filename: 'zvedeni_vidpovidi',            // без розширення; дата додається, якщо stamp !== false
     blocks: [                                  // абзаци по черзі
       { style: 'title', text: 'Назва' },       // title | h1 | h2 | p | note
       { style: 'p', runs: [{ text: 'Підстава. ', bold: true }, { text: '…' }] },
       { style: 'p', text: '…', indent: true }, // indent — абзацний відступ 1,25 см
       { pageBreak: true },
     ],
   }
   Оформлення — Times New Roman 14, поля за Інструкцією з діловодства (ліве 30 мм, праве 10, верх і низ 20). */
(function (root) {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  var STYLE = {   // розмір у половинах пункту, відступи в twips
    title: { size: 32, bold: true, align: 'center', after: 240 },
    h1: { size: 28, bold: true, before: 360, after: 120, keep: true },
    h2: { size: 28, bold: true, before: 240, after: 60, keep: true },
    p: { size: 28, after: 120, align: 'both' },
    note: { size: 24, after: 120, italic: true, color: '555555' },
  };

  function run(r, base) {
    var props = '';
    if (r.bold || base.bold) props += '<w:b/>';
    if (r.italic || base.italic) props += '<w:i/>';
    if (base.color) props += '<w:color w:val="' + base.color + '"/>';
    props += '<w:sz w:val="' + base.size + '"/><w:szCs w:val="' + base.size + '"/>';
    // переноси рядків у тексті → <w:br/>
    var parts = String(r.text == null ? '' : r.text).split('\n');
    return parts.map(function (t, i) {
      return '<w:r><w:rPr>' + props + '</w:rPr>' + (i ? '<w:br/>' : '') +
        '<w:t xml:space="preserve">' + esc(t) + '</w:t></w:r>';
    }).join('');
  }

  function para(b) {
    if (b.pageBreak) return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
    var st = STYLE[b.style] || STYLE.p;
    var ppr = '<w:spacing w:before="' + (st.before || 0) + '" w:after="' + (st.after || 0) + '"/>';
    if (st.align) ppr += '<w:jc w:val="' + st.align + '"/>';
    if (b.indent) ppr += '<w:ind w:firstLine="709"/>';
    if (st.keep) ppr += '<w:keepNext/>';
    var runs = b.runs || [{ text: b.text }];
    return '<w:p><w:pPr>' + ppr + '</w:pPr>' + runs.map(function (r) { return run(r, st); }).join('') + '</w:p>';
  }

  function parts(blocks) {
    var body = (blocks || []).map(para).join('');
    return [
      { name: '[Content_Types].xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
        '</Types>' },
      { name: '_rels/.rels', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        '</Relationships>' },
      { name: 'word/_rels/document.xml.rels', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        '</Relationships>' },
      { name: 'word/styles.xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
        '<w:docDefaults><w:rPrDefault><w:rPr>' +
        '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/>' +
        '<w:sz w:val="28"/><w:szCs w:val="28"/><w:lang w:val="uk-UA"/>' +
        '</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault>' +
        '</w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
        '</w:styles>' },
      { name: 'word/document.xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + body +
        '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
        '<w:pgMar w:top="1134" w:right="567" w:bottom="1134" w:left="1701" w:header="709" w:footer="709" w:gutter="0"/>' +
        '</w:sectPr></w:body></w:document>' },
    ];
  }

  function build(opts) {
    if (!root.PMG_XLSX || !root.PMG_XLSX.zip) throw new Error('pmg-docx.js: спершу підключіть pmg-xlsx.js');
    return new Blob(root.PMG_XLSX.zip(parts((opts || {}).blocks)),
      { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  }

  function download(opts) {
    var o = opts || {};
    var X = root.PMG_XLSX;
    var name = (X.safeName(o.filename) || 'dokument') +
      (o.stamp === false ? '' : '_' + new Date().toISOString().slice(0, 10)) + '.docx';
    var a = document.createElement('a');
    a.href = URL.createObjectURL(build(o));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    return name;
  }

  root.PMG_DOCX = { build: build, download: download, parts: parts };
})(typeof window !== 'undefined' ? window : globalThis);
