// Pictures for WhatsApp: draws a simple, always-light sheet (title, text, tables, totals) on a
// canvas, saves it as a JPG and hands it to WhatsApp.
// WhatsApp has no way for a web page to attach a picture to a chat by itself, so:
//  - on a phone, the share sheet opens with the JPG; tap WhatsApp, then the chat;
//  - on a computer, the JPG is downloaded and copied, and WhatsApp opens (in the chat with the
//    customer when there is a number); paste it with Ctrl+V.

const W = 1080, PAD = 56;
const FONT = '"Plus Jakarta Sans", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
export const C = { ink: "#12141c", ink2: "#3c4250", muted: "#6b7280", brand: "#1f9a0c", brandInk: "#0f4f05", soft: "#e9f6e4", line: "#e3e8de", zebra: "#f8faf6", danger: "#c0392b", bg: "#ffffff" };

function painter(ctx, dry) {
  const p = {
    W, PAD, y: PAD, inner: W - PAD * 2, links: [],
    font(size, weight = 400) { ctx.font = `${weight} ${size}px ${FONT}`; },
    wrap(text, width) {
      const out = [];
      for (const para of String(text ?? "").split("\n")) {
        let line = "";
        for (const word of para.split(" ")) {
          const t = line ? line + " " + word : word;
          if (ctx.measureText(t).width <= width || !line) line = t;
          else { out.push(line); line = word; }
        }
        out.push(line);
      }
      return out;
    },
    // A paragraph at the cursor. Returns its height.
    text(str, { size = 26, weight = 400, color = C.ink, x = PAD, width = p.inner, align = "left", lh = 1.35, move = true } = {}) {
      p.font(size, weight);
      const lines = p.wrap(str, width);
      const h = lines.length * size * lh;
      if (!dry) {
        ctx.fillStyle = color; ctx.textBaseline = "top"; ctx.textAlign = align;
        const ax = align === "right" ? x + width : align === "center" ? x + width / 2 : x;
        lines.forEach((l, i) => ctx.fillText(l, ax, p.y + i * size * lh));
        ctx.textAlign = "left";
      }
      if (move) p.y += h;
      return h;
    },
    // Text that is a tappable link in a PDF (phone number, map). Single line.
    linkText(str, url, { size = 26, weight = 600, x = PAD } = {}) {
      p.font(size, weight);
      const w = Math.min(ctx.measureText(String(str)).width, p.inner);
      if (!dry && url) p.links.push({ x, y: p.y, w, h: size * 1.35, url });
      return p.text(str, { size, weight, color: C.brand, x, width: p.inner - (x - PAD) });
    },
    space(n) { p.y += n; },
    rule(color = C.line, wgt = 2) { if (!dry) { ctx.fillStyle = color; ctx.fillRect(PAD, p.y, p.inner, wgt); } p.y += wgt; },
    rect(x, y, w, h, color) { if (!dry) { ctx.fillStyle = color; ctx.fillRect(x, y, w, h); } },
    image(img, x, y, w, h) { if (!dry && img) ctx.drawImage(img, x, y, w, h); },
    // cols: [{ label, w (share of the width), align }]; rows: arrays of strings; foot: one row, bold
    table(cols, rows, { foot = null, size = 24 } = {}) {
      const total = cols.reduce((t, c) => t + c.w, 0);
      const xs = []; let x = PAD;
      for (const c of cols) { const w = (c.w / total) * p.inner; xs.push({ x, w }); x += w; }
      const cellPad = 12;
      const row = (cells, { bg, weight = 400, color = C.ink, sz = size } = {}) => {
        p.font(sz, weight);
        const wrapped = cells.map((v, i) => p.wrap(v, xs[i].w - cellPad * 2));
        const h = Math.max(...wrapped.map((l) => l.length)) * sz * 1.3 + cellPad * 2;
        if (bg) p.rect(PAD, p.y, p.inner, h, bg);
        if (!dry) {
          ctx.fillStyle = color; ctx.textBaseline = "top";
          wrapped.forEach((lines, i) => {
            const c = cols[i], { x: cx, w } = xs[i];
            ctx.textAlign = c.align === "right" ? "right" : "left";
            const ax = c.align === "right" ? cx + w - cellPad : cx + cellPad;
            lines.forEach((l, j) => ctx.fillText(l, ax, p.y + cellPad + j * sz * 1.3));
          });
          ctx.textAlign = "left";
        }
        p.y += h;
      };
      row(cols.map((c) => c.label), { bg: C.soft, weight: 700, color: C.brandInk, sz: size - 2 });
      rows.forEach((r, i) => row(r, { bg: i % 2 ? C.zebra : null }));
      if (foot) { p.rule(C.ink2, 3); row(foot, { weight: 700 }); }
      p.rule();
    },
    // "Label ........ value" lines, right-aligned, for totals
    kv(label, value, { size = 26, weight = 400, color = C.ink, width = 520 } = {}) {
      const x = W - PAD - width;
      p.text(label, { size, weight, color, x, width, move: false });
      p.text(value, { size, weight, color, x, width, align: "right" });
      p.space(6);
    },
  };
  return p;
}

const logoCache = {};
export function loadImage(src) {
  if (!logoCache[src]) logoCache[src] = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
  return logoCache[src];
}

// draw(p) lays the sheet out; it runs once to measure and once to paint. Returns the canvas.
export async function drawSheet(draw) {
  if (document.fonts && document.fonts.ready) await document.fonts.ready.catch(() => {});
  const m = document.createElement("canvas").getContext("2d");
  const dryP = painter(m, true);
  await draw(dryP);
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = Math.ceil(dryP.y + PAD);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await draw(painter(ctx, false));
  return canvas;
}

// Logo, business name and a title on the right, used at the top of every sheet.
export async function sheetHeader(p, biz, title, sideLines = []) {
  const logo = await loadImage("assets/logo-farm.png");
  const top = p.y;
  p.image(logo, PAD, top, 96, 96);
  const tx = PAD + (logo ? 116 : 0), tw = 520;
  p.text(biz.name || "Oval Farms", { size: 38, weight: 800, color: C.brandInk, x: tx, width: tw });
  for (const l of [biz.address, [biz.phone && "Ph: " + biz.phone, biz.email].filter(Boolean).join(" · "), biz.gstin && "GSTIN: " + biz.gstin].filter(Boolean)) p.text(l, { size: 21, color: C.muted, x: tx, width: tw, lh: 1.3 });
  const leftEnd = Math.max(p.y, top + 96);
  p.y = top;
  const rx = W - PAD - 380;
  p.text(title, { size: 40, weight: 800, x: rx, width: 380, align: "right" });
  for (const l of sideLines) p.text(l, { size: 23, color: C.ink2, x: rx, width: 380, align: "right" });
  p.y = Math.max(p.y, leftEnd) + 26;
  p.rule(C.brand, 4);
  p.space(26);
}

const isPhone = () => window.matchMedia("(pointer: coarse)").matches && window.matchMedia("(max-width: 1024px)").matches;
const waNumber = (phone) => { const d = String(phone || "").replace(/\D/g, ""); return d.length === 10 ? "91" + d : d; };

// Sends the picture to WhatsApp. phone: the chat to open on a computer (optional).
// Returns what happened: "shared" | "cancelled" | "pasted" | "downloaded".
export async function sendToWhatsApp(canvas, { filename, text = "", phone = "" }) {
  const jpg = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.92));
  const file = new File([jpg], filename, { type: "image/jpeg" });
  // Phones: the share sheet (pick WhatsApp, then the chat). Also on a computer when there is no
  // one chat to open and the system offers sharing.
  if ((isPhone() || !phone) && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], text }); return "shared"; }
    catch (e) { if (e && e.name === "AbortError") return "cancelled"; }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(jpg);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  let copied = false;
  try {
    // Clipboards take PNG, not JPG
    const png = await new Promise((r) => canvas.toBlob(r, "image/png"));
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    copied = true;
  } catch (e) { /* not allowed here; the downloaded file is still there */ }
  const n = waNumber(phone);
  window.open(n ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  return copied ? "pasted" : "downloaded";
}

export const SENT_MESSAGE = {
  shared: "Sent to WhatsApp",
  cancelled: "",
  pasted: "Picture saved and copied. Paste it in the WhatsApp chat with Ctrl+V",
  downloaded: "Picture saved to Downloads. Attach it in the WhatsApp chat",
};

// ---------- PDF ----------
// A4 pages drawn on canvases. head(p, pageNo, pageCount) draws each page's top; blocks are drawn
// one after another and never split across pages. Returns [{ canvas, links }].
const PAGE_H = Math.round(W * 297 / 210);
export async function drawPages(head, blocks) {
  if (document.fonts && document.fonts.ready) await document.fonts.ready.catch(() => {});
  const m = document.createElement("canvas").getContext("2d");
  const hp = painter(m, true); await head(hp, 1, 1);
  const headH = hp.y, room = PAGE_H - PAD - 40;
  const heights = [];
  for (const b of blocks) { const bp = painter(m, true); bp.y = 0; await b(bp); heights.push(bp.y); }
  const groups = [[]]; let y = headH;
  heights.forEach((h, i) => {
    if (groups[groups.length - 1].length && y + h > room) { groups.push([]); y = headH; }
    groups[groups.length - 1].push(i); y += h;
  });
  const pages = [];
  for (let n = 0; n < groups.length; n++) {
    const canvas = document.createElement("canvas");
    canvas.width = W; canvas.height = PAGE_H;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, PAGE_H);
    const p = painter(ctx, false);
    await head(p, n + 1, groups.length);
    for (const i of groups[n]) await blocks[i](p);
    if (groups.length > 1) { p.y = PAGE_H - PAD - 24; p.text(`Page ${n + 1} of ${groups.length}`, { size: 20, color: C.muted, align: "right" }); }
    pages.push({ canvas, links: p.links });
  }
  return pages;
}

// A PDF with one full-page JPG per page and its links kept tappable. No library needed.
export async function pdfFromPages(pages) {
  const enc = new TextEncoder();
  const PW = 595.28, PH = PW * PAGE_H / W, s = PW / W, f = (n) => n.toFixed(2);
  const pdfStr = (t) => "(" + encodeURI(String(t)).replace(/%25/g, "%").replace(/[()\\]/g, (c) => "\\" + c) + ")";
  const parts = []; let len = 0; const offsets = [];
  const push = (x) => { const b = typeof x === "string" ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (id, body) => { offsets[id] = len; push(`${id} 0 obj\n`); for (const b of [].concat(body)) push(b); push("\nendobj\n"); };
  // ids: 1 catalog, 2 pages, then per page: page, image, content, links…
  let next = 3;
  const plan = pages.map((pg) => ({ pg, page: next++, img: next++, content: next++, links: pg.links.map(() => next++) }));
  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Kids [${plan.map((x) => x.page + " 0 R").join(" ")}] /Count ${plan.length} >>`);
  for (const x of plan) {
    const jpg = new Uint8Array(await (await new Promise((r) => x.pg.canvas.toBlob(r, "image/jpeg", 0.9))).arrayBuffer());
    obj(x.page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(PW)} ${f(PH)}] /Resources << /XObject << /Im0 ${x.img} 0 R >> >> /Contents ${x.content} 0 R${x.links.length ? ` /Annots [${x.links.map((l) => l + " 0 R").join(" ")}]` : ""} >>`);
    obj(x.img, [`<< /Type /XObject /Subtype /Image /Width ${x.pg.canvas.width} /Height ${x.pg.canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`, jpg, "\nendstream"]);
    const cs = `q ${f(PW)} 0 0 ${f(PH)} 0 0 cm /Im0 Do Q`;
    obj(x.content, `<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`);
    x.pg.links.forEach((l, i) => obj(x.links[i], `<< /Type /Annot /Subtype /Link /Rect [${f(l.x * s)} ${f(PH - (l.y + l.h) * s)} ${f((l.x + l.w) * s)} ${f(PH - l.y * s)}] /Border [0 0 0] /A << /S /URI /URI ${pdfStr(l.url)} >> >>`));
  }
  const xref = len;
  let t = `xref\n0 ${next}\n0000000000 65535 f \n`;
  for (let i = 1; i < next; i++) t += String(offsets[i]).padStart(10, "0") + " 00000 n \n";
  push(t + `trailer\n<< /Size ${next} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: "application/pdf" });
}

// Phone: the share sheet (WhatsApp, etc.). Computer: saved to Downloads.
export async function sharePdf(blob, filename, text = "") {
  const file = new File([blob], filename, { type: "application/pdf" });
  if (isPhone() && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], text }); return "shared"; }
    catch (e) { if (e && e.name === "AbortError") return "cancelled"; }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  return "downloaded";
}
