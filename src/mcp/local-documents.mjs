import fs from "node:fs/promises";
import { getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { MAX_STEP_IMAGE_BYTES, MAX_STEP_IMAGES } from "./image-content.mjs";
import { localPath } from "./local-settings.mjs";

function page(list, { offset = 0, length = 1000 }) {
  if (offset < 0) return list.slice(offset);
  return list.slice(offset, offset + length);
}

function escapeXml(text) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

async function docx(buffer) {
  const { default: Zip } = await import("pizzip");
  const archive = new Zip(buffer);
  const xml = archive.file("word/document.xml")?.asText();
  if (!xml) throw new Error("Missing DOCX document");
  return { archive, xml };
}

async function paragraphs(xml) {
  const { SaxesParser } = await import("saxes");
  const parser = new SaxesParser();
  const lines = [];
  let text = "", inText = false;
  parser.on("doctype", () => { throw new Error("Unexpected document type"); });
  parser.on("opentag", ({ name }) => {
    if (name === "w:t") inText = true;
    if (name === "w:tab") text += "\t";
    if (name === "w:br") text += "\n";
  });
  parser.on("text", value => { if (inText) text += value; });
  parser.on("closetag", ({ name }) => {
    if (name === "w:t") inText = false;
    if (name === "w:p") { lines.push(text); text = ""; }
  });
  parser.write(xml).close();
  return lines;
}

async function workbook(bytes) {
  const { default: Excel } = await import("exceljs");
  const book = new Excel.Workbook();
  if (bytes) await book.xlsx.load(bytes);
  return book;
}

function area(range) {
  const match = /^([A-Z]{1,3})([1-9]\d{0,6})(?::([A-Z]{1,3})([1-9]\d{0,6}))?$/i.exec(range);
  if (!match) throw new Error("Expected A1:D10");
  const column = s => [...s.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
  const x = column(match[1]), y = Number(match[2]);
  const width = column(match[3] || match[1]) - x + 1, height = Number(match[4] || y) - y + 1;
  if (width < 1 || height < 1 || x + width > 16385 || y + height > 1048577 || width * height > 100000)
    throw new Error("Invalid or excessive worksheet range");
  return { x, y, width, height };
}

function worksheet(book, key) {
  const sheet = key == null || /^\d+$/.test(key) ? book.worksheets[Number(key ?? 0)] : book.getWorksheet(key);
  if (!sheet) throw new Error("Unknown sheet");
  return sheet;
}

export async function readPdf(bytes, args) {
  const { getDocumentProxy, extractImages } = await import("unpdf");
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  const blocks = [];
  let count = 0, remaining = MAX_STEP_IMAGE_BYTES;
  try {
    const pages = page(Array.from({ length: doc.numPages }, (_, i) => i + 1), args);
    for (const number of pages) {
      const pdfPage = await doc.getPage(number);
      const content = await pdfPage.getTextContent();
      const body = content.items.map(item => (item.str ?? "") + (item.hasEOL ? "\n" : "")).join(" ");
      blocks.push({ type: "text", text: "## Page " + number + "\n" + body });
      if (count >= MAX_STEP_IMAGES || !remaining) { pdfPage.cleanup(); continue; }
      try {
        for (const { width, height, channels, data } of await extractImages(doc, number)) {
          if (count >= MAX_STEP_IMAGES || !remaining) break;
          if (width * height > 16_000_000 || data.length !== width * height * channels) continue;
          const { default: { default: png } } = await import("@pdf-lib/upng");
          // UPNG.encode requires an exact RGBA ArrayBuffer, including for grayscale scans.
          const rgba = channels === 4 ? data.slice() : new Uint8Array(width * height * 4);
          if (channels !== 4) {
            for (let i = 0, j = 0; i < data.length; i += channels, j += 4) {
              rgba[j] = data[i];
              rgba[j + 1] = data[i + (channels === 1 ? 0 : 1)];
              rgba[j + 2] = data[i + (channels === 1 ? 0 : 2)];
              rgba[j + 3] = 255;
            }
          }
          const encoded = Buffer.from(png.encode([rgba.buffer], width, height, 0));
          if (encoded.length > remaining) continue;
          blocks.push({ type: "image", data: encoded.toString("base64"), mimeType: "image/png" });
          remaining -= encoded.length;
          count++;
        }
      } catch {
        blocks.push({ type: "text", text: "[Unable to extract embedded images]" });
      } finally { pdfPage.cleanup(); }
    }
    return blocks;
  } finally { await doc.loadingTask.destroy(); }
}

export async function readDocument(ext, bytes, args) {
  if (ext === ".docx") {
    const { xml } = await docx(bytes);
    if (args.offset) return page(xml.replace(/></g, ">\n<").split("\n"),
      { ...args, offset: args.offset > 0 ? args.offset - 1 : args.offset }).join("\n");
    return page(await paragraphs(xml), args).map((line, i) => "[" + i + "] " + line).join("\n");
  }
  const sheet = worksheet(await workbook(bytes), args.sheet);
  if (args.range) {
    const { x, y, width, height } = area(args.range);
    return JSON.stringify(Array.from({ length: height }, (_, r) =>
      Array.from({ length: width }, (_, c) => sheet.getCell(y + r, x + c).value)));
  }
  const rows = [];
  const offset = args.offset ?? 0;
  const start = offset < 0 ? Math.max(0, sheet.rowCount + offset) : offset;
  const end = Math.min(sheet.rowCount, start + (args.length ?? 1000));
  for (let i = start; i < end; i++) rows.push(sheet.getRow(i + 1).values.slice(1));
  return JSON.stringify(rows);
}

export async function* officeRows(file) {
  const bytes = await fs.readFile(file);
  if (/\.docx$/i.test(file)) {
    yield* await paragraphs((await docx(bytes)).xml);
  } else {
    const book = await workbook(bytes);
    for (const sheet of book.worksheets) {
      for (let i = 1; i <= sheet.rowCount; i++) {
        const row = sheet.findRow(i);
        if (row) yield row.values.slice(1).map(value => value?.result ?? value?.text ?? value).join("\t");
      }
    }
  }
}

function matrix(value) {
  const data = typeof value === "string" ? JSON.parse(value) : value;
  if (!Array.isArray(data) || !data.every(Array.isArray)) throw new Error("Expected a two-dimensional array");
  return data;
}

export async function writeDocument(ext, args, existing) {
  if (ext === ".docx") {
    const { default: Zip } = await import("pizzip");
    const { archive, xml } = existing ? await docx(existing) : { archive: new Zip() };
    const body = args.content.split(/\r?\n/).map(line => {
      const level = /^(#{1,6}) /.exec(line)?.[1].length;
      const style = level ? '<w:pPr><w:pStyle w:val="Heading' + level + '"/></w:pPr>' : "";
      return "<w:p>" + style + '<w:r><w:t xml:space="preserve">' +
        escapeXml(level ? line.slice(level + 1) : line) + "</w:t></w:r></w:p>";
    }).join("");
    if (!existing) {
      archive.file("[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
      archive.file("_rels/.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    }
    const template = xml ?? '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body></w:body></w:document>';
    const updated = template.replace(/<w:sectPr\b[^>]*>[\s\S]*?<\/w:sectPr>\s*(?=<\/w:body>)|<\/w:body>/, tag => body + tag);
    if (body && updated === template) throw new Error("Unsupported DOCX structure");
    await paragraphs(updated);
    archive.file("word/document.xml", updated);
    return archive.generate({ type: "nodebuffer", compression: "DEFLATE" });
  }
  const book = await workbook(existing);
  const data = JSON.parse(args.content);
  const sheets = Array.isArray(data) ? { [book.worksheets[0]?.name ?? "Sheet1"]: data } : data;
  if (!sheets || !Object.keys(sheets).length) throw new Error("Missing worksheet");
  for (const [name, rows] of Object.entries(sheets))
    (book.getWorksheet(name) ?? book.addWorksheet(name)).addRows(matrix(rows));
  return book.xlsx.writeBuffer();
}

export async function editDocument(ext, bytes, args, replace) {
  if (ext === ".docx") {
    const { archive, xml } = await docx(bytes);
    const updated = replace(xml, { ...args, old_string: args.old_string?.replace(/>\r?\n</g, "><") });
    await paragraphs(updated);
    archive.file("word/document.xml", updated);
    return archive.generate({ type: "nodebuffer", compression: "DEFLATE" });
  }
  const book = await workbook(bytes);
  const [name, range] = args.range?.includes("!") ? args.range.split("!") : [args.options?.sheet, args.range];
  const sheet = worksheet(book, name);
  const { x, y, width, height } = area(range);
  const data = matrix(args.content);
  if (data.length !== height || data.some(row => row.length !== width)) throw new Error("Range size mismatch");
  data.forEach((row, r) => row.forEach((value, c) => { sheet.getCell(y + r, x + c).value = value; }));
  return book.xlsx.writeBuffer();
}

async function render(markdown, options) {
  const [{ default: puppeteer }, { marked }] = await Promise.all([import("puppeteer"), import("marked")]);
  const browser = await puppeteer.launch({ headless: true, env: getDefaultEnvironment() });
  try {
    const page = await browser.newPage();
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    page.on("request", req => { void (req.url().startsWith("data:") ? req.continue() : req.abort()).catch(() => {}); });
    await page.setContent('<meta charset="utf-8"><style>body{font:12pt sans-serif}img{max-width:100%}</style>' + marked.parse(markdown));
    const { format = "A4", margin, landscape, printBackground = true } = options?.pdf_options ?? options ?? {};
    return await page.pdf({ format, margin, landscape, printBackground });
  } finally { await browser.close(); }
}

export async function writePdf(args) {
  const target = await localPath(args.outputPath || args.path);
  let ops = args.content;
  if (typeof ops === "string" && ops.trimStart().startsWith("[")) {
    try { ops = JSON.parse(ops); } catch { /* Markdown links also start with a bracket. */ }
  }
  let bytes;
  if (typeof ops === "string") {
    bytes = await render(ops, args.options);
  } else {
    if (!Array.isArray(ops)) throw new Error("Invalid PDF operations");
    const { PDFDocument } = await import("pdf-lib");
    const pdf = await PDFDocument.load(await fs.readFile(await localPath(args.path)));
    const valid = n => Number.isInteger(n) && n >= 0 && n < pdf.getPageCount();
    for (const op of ops) {
      if (op.type === "delete" && op.pageIndexes.every(valid)) {
        for (const index of [...new Set(op.pageIndexes)].sort((a,b) => b-a)) pdf.removePage(index);
      } else if (op.type === "insert" && (valid(op.pageIndex) || op.pageIndex === pdf.getPageCount())) {
        const input = op.sourcePdfPath ? await fs.readFile(await localPath(op.sourcePdfPath))
          : await render(op.markdown, op.pdfOptions ?? args.options);
        const src = await PDFDocument.load(input);
        const pages = await pdf.copyPages(src, src.getPageIndices());
        pages.forEach((p, i) => pdf.insertPage(op.pageIndex + i, p));
      } else throw new Error("Invalid PDF operation");
    }
    bytes = await pdf.save();
  }
  await fs.writeFile(target, bytes, { flag: "wx" });
  return "PDF written: " + target;
}
