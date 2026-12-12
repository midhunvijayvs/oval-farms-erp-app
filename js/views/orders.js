// Orders: one list for orders placed on ovalfarm.in (channel "online") and orders taken by phone,
// WhatsApp or at the counter and entered here ("offline"). Every invoice is made from an order.
import { store } from "../store.js";
import { can } from "../session.js";
import { list } from "../schema.js";
import { esc, money, num, toDateStr, round2 } from "../util.js";
import { icon } from "../icons.js";
import { toast, pageHead, chip, emptyState, stat, confirmDialog, openModal } from "../ui.js";
import { navigate } from "../router.js";
import { openForm } from "./crud.js";
import * as calc from "../calc.js";
import { sellables, findPack, keyOf, splitKey, packsOf } from "../packs.js";
import { mapOf, mapLink, customerAddress } from "./customers.js";
import { comboHtml, bindCombo } from "../combo.js";
import { drawSheet, sheetHeader, sendToWhatsApp, SENT_MESSAGE, C, drawPages, pdfFromPages, sharePdf } from "../share.js";
import { GROUP_PREFIX, groupsAll, expandGroup, groupSummary, groupPrice, productImage } from "./groups.js";

export const ORDER_STATUSES = [
  { k: "placed", label: "New", tone: "warn" },
  { k: "confirmed", label: "Confirmed", tone: "info" },
  { k: "packed", label: "Packed", tone: "info" },
  { k: "out_for_delivery", label: "Out for delivery", tone: "info" },
  { k: "delivered", label: "Delivered", tone: "ok" },
  { k: "cancelled", label: "Cancelled", tone: "muted" },
];
export const statusInfo = (k) => ORDER_STATUSES.find((s) => s.k === k) || { k, label: k || "Unknown", tone: "muted" };
const OPEN = ["placed", "confirmed", "packed", "out_for_delivery"];
const NEXT = { placed: "confirmed", confirmed: "packed", packed: "out_for_delivery", out_for_delivery: "delivered" };
const NEXT_LABEL = { placed: "Confirm order", confirmed: "Mark packed", packed: "Out for delivery", out_for_delivery: "Mark delivered" };
const PAYMENTS = [{ v: "cod", l: "Cash / UPI on delivery" }, { v: "paid", l: "Paid already" }, { v: "credit", l: "On credit (invoice)" }];
const TABS = [{ k: "open", label: "Open" }, { k: "all", label: "All" }, ...ORDER_STATUSES.slice(0, 5), { k: "unpaid_delivered", label: "Unpaid deliveries" }, ORDER_STATUSES[5]];

// Paid / Partly paid / Unpaid. An order is unpaid until it is invoiced; after that it follows the
// payments recorded against its invoice. Cancelled orders have none.
export function orderPayment(o) {
  if (o.status === "cancelled") return "";
  const inv = o.invoiceId ? store.get("sales", o.invoiceId) : null;
  return inv ? calc.paymentStatus(inv) : "Unpaid";
}
const PAY_TONE = { Paid: "ok", "Partly paid": "warn", Unpaid: "danger" };
export const payChip = (o) => { const p = orderPayment(o); return p ? chip(p, PAY_TONE[p]) : ""; };

// Same number on the website and in the ERP, e.g. OF-7Q2KX9
export const orderNo = (o) => "OF-" + String(o.id).slice(0, 6).toUpperCase();
export const channelLabel = (o) => (o.channel === "online" ? "Online" : "Offline");
const toMs = (v) => (typeof v === "number" ? v : v ? Date.parse(v) || 0 : 0);
const when = (v) => {
  const ms = toMs(v);
  if (!ms) return "";
  const d = new Date(ms);
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }) + ", " + d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
};
const statusChip = (k) => { const s = statusInfo(k); return chip(s.label, s.tone); };
export const addressText = (a) => (!a ? "" : typeof a === "string" ? a : [a.name, a.line1, a.line2, a.landmark, a.city, a.district, a.state, a.pincode].filter(Boolean).join(", "));
// "House 12 Temple Road Kochi 682001": every address field, one line, for the orders list
export const addressSummary = (a) => (!a ? "" : typeof a === "string" ? a.replace(/\s+/g, " ") : [a.line1, a.line2, a.landmark, a.city, a.district, a.state, a.pincode].filter(Boolean).join(" "));
const phoneDigits = (p) => String(p || "").replace(/\D/g, "").slice(-10);
const customerName = (o) => (o.customer && o.customer.name) || (o.customerId ? (store.get("customers", o.customerId) || {}).name : "") || "Walk-in customer";
const byNewest = (a, b) => toMs(b.createdAt) - toMs(a.createdAt);

const st = { q: "", tab: "open" };

function matchesTab(o, tab) {
  if (tab === "open") return OPEN.includes(o.status);
  if (tab === "all") return true;
  if (tab === "unpaid_delivered") return o.status === "delivered" && orderPayment(o) !== "Paid";
  return o.status === tab;
}

export const ordersView = {
  title: "Orders",
  render(root) {
    const all = store.all("orders").sort(byNewest);
    let rows = all.filter((o) => matchesTab(o, st.tab));
    if (st.q) {
      const q = st.q.toLowerCase();
      rows = rows.filter((o) => orderNo(o).toLowerCase().includes(q) || [customerName(o), o.customer && o.customer.phone, addressText(o.address), o.invoiceNumber].join(" ").toLowerCase().includes(q));
    }
    const fresh = all.filter((o) => o.status === "placed");
    const toBill = all.filter((o) => o.status !== "cancelled" && !o.invoiceId);
    const count = (k) => all.filter((o) => matchesTab(o, k)).length;

    root.innerHTML = `<div class="orders-page">
      ${pageHead("Orders", "Website orders and orders taken by phone, WhatsApp or in person", `<button class="btn btn-ghost" data-summary>${icon("chart")}Summary of orders to Deliver</button><button class="btn btn-ghost" data-packed-pdf title="List of packed orders as a PDF, for a delivery person without the app">${icon("download")}Packed PDF</button>` + (can("write") ? `<a class="btn btn-primary new-btn" href="#/orders/new">${icon("plus")}New order</a>` : ""))}
      <div class="stats order-stats">
        ${stat("New, to confirm", String(fresh.length), { ic: "alert", tone: fresh.length ? "warn" : "" })}
        ${stat("Not invoiced yet", String(toBill.length), { ic: "file" })}
      </div>
      <div class="tabs order-tabs" role="tablist">${TABS.map((t) => `<button class="tab ${st.tab === t.k ? "on" : ""}" role="tab" aria-selected="${st.tab === t.k}" data-tab="${t.k}">${esc(t.label)} <span class="tab-count">${count(t.k)}</span></button>`).join("")}</div>
      <div class="toolbar">
        <div class="search">${icon("search")}<input type="search" placeholder="Search order no., name, phone, place or invoice…" value="${esc(st.q)}" data-q></div>
      </div>
      <div class="card card-flush">
        ${rows.length ? `<div class="table-wrap"><table class="tbl orders-tbl"><thead><tr><th>Order</th><th>Placed</th><th>Customer</th><th>Channel</th><th>Status</th><th>Payment</th><th>Invoice</th><th class="r">Total</th></tr></thead><tbody>
          ${rows.map((o) => `<tr class="clickable" data-id="${esc(o.id)}">
            <td class="primary" data-label="Order">${esc(orderNo(o))}</td>
            <td class="o-date" data-label="Placed">${esc(when(o.createdAt))}</td>
            <td class="o-cust" data-label="Customer"><span class="o-name">${esc(customerName(o))}</span><small class="muted addr-sum">${esc(addressSummary(o.address)) || "Pick-up"}</small></td>
            <td class="o-chan" data-label="Channel">${chip(channelLabel(o))}</td>
            <td class="o-status" data-label="Status">${statusChip(o.status)}</td>
            <td class="o-pay" data-label="Payment">${payChip(o)}</td>
            <td class="o-inv" data-label="Invoice">${o.invoiceNumber ? esc(o.invoiceNumber) : o.status === "cancelled" ? "" : `<span class="muted">Not yet</span>`}</td>
            <td class="r o-total" data-label="Total"><b>${money(o.total)}</b></td></tr>`).join("")}
        </tbody></table></div>` : emptyState(st.tab === "open" ? "No open orders right now." : st.tab === "unpaid_delivered" ? "Every delivered order is paid." : "No orders here.", can("write") && !all.length ? `<a class="btn btn-primary" href="#/orders/new">${icon("plus")}Add the first order</a>` : "")}
      </div>
      ${can("write") ? `<a class="fab" href="#/orders/new" aria-label="New order">${icon("plus")}</a>` : ""}</div>`;

    const rr = () => this.render(root);
    root.querySelector("[data-q]").addEventListener("input", (e) => { st.q = e.target.value; const p = e.target.selectionStart; rr(); const i = root.querySelector("[data-q]"); i.focus(); i.setSelectionRange(p, p); });
    root.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => { st.tab = b.dataset.tab; rr(); }));
    root.querySelectorAll("tr[data-id]").forEach((tr) => tr.addEventListener("click", () => navigate("#/orders/" + tr.dataset.id)));
    root.querySelector("[data-summary]").addEventListener("click", openOrdersSummary);
    root.querySelector("[data-packed-pdf]").addEventListener("click", (e) => packedOrdersPdf(e.currentTarget));
  },
};

// ---------------- open orders summary ----------------
// Every product on the open orders added up: quantity, what customers pay, what it costs us
// (cost price per stock unit × qty × pack size) and the profit. Order prices include GST, so
// profit is the price without GST minus the cost.
export function ordersSummary() {
  const orders = store.all("orders").filter((o) => OPEN.includes(o.status));
  const rows = new Map();
  let delivery = 0;
  for (const o of orders) {
    delivery += Number(o.deliveryCharge) || 0;
    for (const l of o.items || []) {
      const p = store.get("products", l.productId);
      const key = keyOf(l.productId, l.packId) || "name:" + (l.name || "");
      const k = p ? findPack(p, l.packId) : null;
      const size = Number(l.size) || (k ? Number(k.size) : 1);
      const qty = Number(l.qty) || 0;
      const price = qty * (Number(l.price) || 0);
      const gst = p ? Number(p.gstRate) || 0 : 0;
      const hasCost = p && Number(p.costPrice) > 0;
      const r = rows.get(key) || { name: p ? (k ? `${p.name} – ${k.name} (${num(k.size)} ${p.unit || ""})`.replace(" )", ")") : p.name) : l.name || "Item", unit: k ? "" : (p && p.unit) || l.unit || "", qty: 0, price: 0, cost: 0, net: 0, noCost: !hasCost, gst: gst > 0 };
      r.qty += qty; r.price += price; r.net += price / (1 + gst / 100);
      r.cost += hasCost ? qty * size * Number(p.costPrice) : 0;
      rows.set(key, r);
    }
  }
  const list = [...rows.values()].map((r) => ({ ...r, qty: round2(r.qty), price: round2(r.price), cost: round2(r.cost), profit: round2(r.net - r.cost) })).sort((a, b) => b.price - a.price || a.name.localeCompare(b.name));
  const total = (k) => round2(list.reduce((t, r) => t + r[k], 0));
  return { orders: orders.length, rows: list, price: total("price"), cost: total("cost"), profit: total("profit"), delivery: round2(delivery), anyGst: list.some((r) => r.gst), noCost: list.filter((r) => r.noCost).map((r) => r.name) };
}

// What the delivery person collects: nothing when paid or on credit, else what's still due.
function toCollect(o) {
  const inv = o.invoiceId ? store.get("sales", o.invoiceId) : null;
  if (o.payment === "credit") return { amount: 0, text: "On credit. Don't collect." };
  if (orderPayment(o) === "Paid" || (!inv && o.payment === "paid")) return { amount: 0, text: "Paid already. Don't collect." };
  const amount = inv ? Math.max(0, calc.docBalance(inv)) : round2(Number(o.total) || 0);
  return amount ? { amount, text: `Collect ${money(amount)} (cash or UPI)` } : { amount: 0, text: "Nothing to collect." };
}

// Packed orders as a PDF for a delivery person who doesn't use the app (a taxi driver, say):
// customer, tappable phone and map, address, items and the money to collect. No prices or costs.
export async function packedOrdersPdf(btn) {
  const orders = store.all("orders").filter((o) => o.status === "packed").sort((a, b) =>
    String((a.address && a.address.pincode) || "~").localeCompare(String((b.address && b.address.pincode) || "~")) || customerName(a).localeCompare(customerName(b)));
  if (!orders.length) return toast("No packed orders right now. Mark orders as Packed first.", "error");
  if (btn) btn.disabled = true;
  try {
    const biz = store.settings();
    const stamp = new Date();
    const total = round2(orders.reduce((t, o) => t + toCollect(o).amount, 0));
    const head = async (p, n, of) => {
      await sheetHeader(p, biz, "Deliveries", [
        stamp.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) + ", " + stamp.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }),
        `${orders.length} ${orders.length === 1 ? "order" : "orders"} · collect ${money(total)}`,
      ]);
    };
    const blocks = orders.map((o, i) => async (p) => {
      const cust = o.customerId ? store.get("customers", o.customerId) : null;
      const phone = (o.customer && o.customer.phone) || (cust && cust.phone) || "";
      const d = phoneDigits(phone);
      const addr = addressText(o.address);
      const map = mapOf(o.address) || (addr && cust && addressText(customerAddress(cust)) === addr ? mapOf(cust) : "");
      const pay = toCollect(o);
      p.space(6);
      p.text(`${i + 1}. ${customerName(o)}`, { size: 32, weight: 800 });
      p.text(orderNo(o), { size: 20, color: C.muted });
      p.space(6);
      if (phone) p.linkText(`Phone: ${phone}`, d ? `tel:+91${d}` : "", { size: 26 });
      p.text(addr ? `Address: ${addr}` : "Pick-up: no address on this order", { size: 25, color: addr ? C.ink : C.danger });
      if (map) p.linkText("Open location in Google Maps", map, { size: 24 });
      p.space(10);
      for (const l of o.items || []) p.text(`•  ${l.name || "Item"}  ×  ${num(l.qty)}${l.unit ? " " + l.unit : ""}`, { size: 25, x: PAD_X + 14, width: 1080 - PAD_X * 2 - 14 });
      if (o.note) { p.space(4); p.text(`Note: ${o.note}`, { size: 23, color: C.ink2 }); }
      p.space(10);
      p.text(pay.text, { size: 27, weight: 800, color: pay.amount ? C.danger : C.brandInk });
      p.space(18);
      p.rule(C.line, 2);
      p.space(10);
    });
    const pages = await drawPages(head, blocks);
    const pdf = await pdfFromPages(pages);
    const res = await sharePdf(pdf, `packed-orders-${toDateStr(stamp)}.pdf`, `Deliveries, ${stamp.toLocaleDateString("en-IN")}`);
    if (res === "downloaded") toast("PDF saved to Downloads. Send it to the delivery person on WhatsApp.");
    else if (res === "shared") toast("PDF shared");
  } catch (e) {
    toast("Couldn't make the PDF: " + (e.message || e), "error");
  } finally {
    if (btn) btn.disabled = false;
  }
}
const PAD_X = 56;

export function openOrdersSummary() {
  const s = ordersSummary();
  const qtyText = (r) => `${num(r.qty)}${r.unit ? " " + r.unit : ""}`;
  const notes = [
    s.delivery ? `Delivery charges on these orders (${money(s.delivery)}) are not included.` : "",
    s.anyGst ? "Profit is the price without GST minus the cost." : "",
    s.noCost.length ? `No cost price set for: ${s.noCost.join(", ")}. Their cost counts as ₹0.` : "",
  ].filter(Boolean);
  openModal({
    title: "Summary of orders to deliver",
    wide: true,
    body: !s.rows.length ? `<p class="muted">There are no open orders right now.</p>` : `
      <p class="muted small">${s.orders} open ${s.orders === 1 ? "order" : "orders"} (new, confirmed, packed and out for delivery).</p>
      <div class="summary-wrap"><table class="tbl summary-tbl"><thead><tr><th>Product</th><th class="r">Qty</th><th class="r">Price</th><th class="r">Cost</th><th class="r">Profit</th></tr></thead><tbody>
        ${s.rows.map((r) => `<tr><td class="primary">${esc(r.name)}</td><td class="r" data-label="Qty">${esc(qtyText(r))}</td><td class="r" data-label="Price">${money(r.price)}</td><td class="r" data-label="Cost">${r.noCost ? '<span class="muted">–</span>' : money(r.cost)}</td><td class="r ${r.profit < 0 ? "neg" : ""}" data-label="Profit">${money(r.profit)}</td></tr>`).join("")}
      </tbody><tfoot><tr><td class="primary">Grand total</td><td class="hide-sm"></td><td class="r" data-label="Price">${money(s.price)}</td><td class="r" data-label="Cost">${money(s.cost)}</td><td class="r ${s.profit < 0 ? "neg" : ""}" data-label="Profit">${money(s.profit)}</td></tr></tfoot></table></div>
      ${notes.map((n) => `<p class="small muted">${esc(n)}</p>`).join("")}`,
    actions: s.rows.length ? [
      { label: "Close", cls: "btn-ghost" },
      { label: "Send To WhatsApp", cls: "btn-primary", icon: "whatsapp", onClick: async () => {
        const biz = store.settings();
        const stamp = new Date();
        const canvas = await drawSheet(async (p) => {
          await sheetHeader(p, biz, "Orders to deliver", [stamp.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) + ", " + stamp.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }), `${s.orders} open ${s.orders === 1 ? "order" : "orders"}`]);
          p.table([{ label: "Product", w: 4 }, { label: "Qty", w: 1.5, align: "right" }, { label: "Price", w: 1.7, align: "right" }, { label: "Cost", w: 1.7, align: "right" }, { label: "Profit", w: 1.7, align: "right" }],
            s.rows.map((r) => [r.name, qtyText(r), money(r.price), r.noCost ? "–" : money(r.cost), money(r.profit)]),
            { foot: ["Grand total", "", money(s.price), money(s.cost), money(s.profit)] });
          p.space(14);
          for (const n of notes) { p.text(n, { size: 21, color: C.muted }); p.space(4); }
        });
        const res = await sendToWhatsApp(canvas, { filename: `open-orders-${toDateStr(stamp)}.jpg`, text: `Orders to deliver, ${stamp.toLocaleDateString("en-IN")}` });
        if (SENT_MESSAGE[res]) toast(SENT_MESSAGE[res]);
        return true;
      } },
    ] : [{ label: "Close", cls: "btn-ghost" }],
  });
}

export const orderDetailView = {
  title: "Order",
  render(root, params) {
    const o = store.get("orders", params.id);
    if (!o) {
      root.innerHTML = emptyState("This order was not found.") + `<p class="center"><a class="btn" href="#/orders">Back to orders</a></p>`;
      return;
    }
    const c = o.customer || {};
    const cust = o.customerId ? store.get("customers", o.customerId) : null;
    const items = Array.isArray(o.items) ? o.items : [];
    const write = can("write");
    const next = o.status !== "cancelled" && NEXT[o.status];
    const invoice = o.invoiceId ? store.get("sales", o.invoiceId) : null;
    const tel = phoneDigits(c.phone);
    const products = new Map(store.all("products").map((p) => [p.id, p]));

    root.innerHTML = `
      <div class="page-head"><div><a class="back" href="#/orders">${icon("back")}Orders</a><h1>${esc(orderNo(o))} ${statusChip(o.status)} ${chip(channelLabel(o))}</h1><p class="muted">Placed ${esc(when(o.createdAt))}${o.source ? ` · ${esc(o.source)}` : ""}${o.updatedBy ? ` · last updated by ${esc(o.updatedBy)}` : ""}</p></div>
        <div class="page-actions">
          ${write && next ? `<button class="btn btn-primary" data-next>${icon("tick")}${NEXT_LABEL[o.status]}</button>` : ""}
          ${write && !invoice && o.status !== "cancelled" ? `<a class="btn btn-ghost" href="#/sales/new?order=${encodeURIComponent(o.id)}">${icon("file")}Create invoice</a>` : ""}
          ${write && !invoice ? `<a class="btn btn-ghost" href="#/orders/${encodeURIComponent(o.id)}/edit">${icon("edit")}Edit order</a>` : ""}
          ${c.phone || (cust && cust.phone) ? `<a class="btn btn-ghost call-btn" href="tel:${esc(String(c.phone || cust.phone).replace(/[^\d+]/g, ""))}">${icon("phone")}Call</a>` : ""}
        </div></div>
      <div class="order-grid">
        <div class="card o-cust-card"><div class="card-head"><h3 class="hide-sm">${icon("users")}Customer</h3><h3 class="only-sm-block">${esc(customerName(o))}</h3>${cust && cust.type ? `<button class="chip chip-btn" data-cust title="Open the customer's details">${esc(cust.type)}</button>` : ""}</div>
          <div class="kv-row hide-sm"><span>Name</span><b>${esc(customerName(o))}</b></div>
          ${c.phone ? `<div class="kv-row kv-nolabel"><span>Phone</span><span><a href="tel:${esc(c.phone)}">${esc(c.phone)}</a>${tel ? ` · <a href="https://wa.me/91${tel}" target="_blank" rel="noopener">${icon("whatsapp")}WhatsApp</a>` : ""}</span></div>` : ""}
          ${c.email ? `<div class="kv-row"><span>Email</span><a href="mailto:${esc(c.email)}">${esc(c.email)}</a></div>` : ""}
          ${addressText(o.address) ? `<div class="kv-row kv-nolabel"><span>Deliver to</span><span class="r">${esc(addressText(o.address))}${mapOf(o.address) ? `<br>${mapLink(mapOf(o.address))}` : ""}</span></div>` : ""}
          ${o.note ? `<div class="kv-row"><span>Customer note</span><span class="r">${esc(o.note)}</span></div>` : ""}
          <div class="kv-row kv-nolabel"><span>Payment</span><span>${esc((PAYMENTS.find((p) => p.v === o.payment) || { l: o.payment || "" }).l)}</span></div>
        </div>
        <div class="card o-hand-card"><div class="card-head"><h3>${icon("settings")}Handling</h3></div>
          <div class="field"><label>Status</label><select data-set-status ${write ? "" : "disabled"}>${ORDER_STATUSES.map((s) => `<option value="${s.k}" ${s.k === o.status ? "selected" : ""}>${s.label}</option>`).join("")}</select></div>
          <div class="field"><label>Staff note (not shown to the customer)</label><textarea rows="2" data-staff-note ${write ? "" : "disabled"}>${esc(o.staffNote || "")}</textarea></div>
          ${o.status !== "cancelled" ? `<div class="kv-row"><span>Payment status</span><span>${payChip(o)}${invoice && calc.docBalance(invoice) > 0.009 && calc.paidAgainst(invoice.id) > 0 ? ` <small class="muted">${money(calc.docBalance(invoice))} due</small>` : ""}</span></div>` : ""}
          ${invoice ? `<div class="kv-row"><span>Invoice</span><a href="#/sales/${esc(invoice.id)}">${icon("file")}${esc(invoice.number)}</a></div>`
            : o.status === "cancelled" ? "" : `<p class="small muted">No invoice yet. Create the invoice when the order goes out: stock and accounts update from the invoice.</p>`}
        </div>
      <div class="card card-flush o-items-card"><div class="table-wrap"><table class="tbl order-items"><thead><tr><th>Item</th><th class="r">Qty</th><th class="r">Price</th><th class="r">Amount</th></tr></thead><tbody>
        ${items.map((i) => {
          const p = products.get(i.productId);
          return `<tr><td class="primary" data-label="Item">${esc(i.name || (p && p.name) || "")}${!p ? ` <small class="text-warn">not in Products</small>` : ""}</td><td class="r i-qty" data-label="Qty">${num(i.qty)} ${esc(i.unit || "")}</td><td class="r i-price" data-label="Price">${money(i.price)}</td><td class="r i-amt" data-label="Amount"><b>${money((Number(i.qty) || 0) * (Number(i.price) || 0))}</b></td></tr>`;
        }).join("")}
      </tbody></table></div>
      <div class="totals order-totals">
        <div><span>Items</span><b>${money(o.subtotal ?? items.reduce((t, i) => t + (Number(i.qty) || 0) * (Number(i.price) || 0), 0))}</b></div>
        <div><span>Delivery</span><b>${money(o.deliveryCharge || 0)}</b></div>
        <div class="grand"><span>Total</span><b>${money(o.total)}</b></div>
      </div></div>
      </div>
      ${o.channel === "online" ? `<p class="small muted">Prices come from the website at the time of the order. Confirm the total with the customer before delivery.</p>` : ""}`;

    const save = (patch, msg) => { store.put("orders", { id: o.id, ...patch }); toast(msg); };
    const nb = root.querySelector("[data-next]");
    if (nb) nb.addEventListener("click", () => save({ status: next }, statusInfo(next).label));
    const sel = root.querySelector("[data-set-status]");
    sel.addEventListener("change", async () => {
      if (sel.value === "cancelled" && !(await confirmDialog(o.channel === "online" ? "Cancel this order? The customer will see it as cancelled." : "Cancel this order?", { okLabel: "Cancel order", danger: true }))) { sel.value = o.status; return; }
      save({ status: sel.value }, "Status: " + statusInfo(sel.value).label);
    });
    const note = root.querySelector("[data-staff-note]");
    note.addEventListener("change", () => save({ staffNote: note.value.slice(0, 1000) }, "Note saved"));
    const cb = root.querySelector("[data-cust]");
    if (cb) cb.addEventListener("click", () => openForm("customers", cust));
  },
};

// ---------------- new / edit order ----------------
function blankLine() { return { productId: "", qty: 1, price: "" }; }

export const orderEditor = {
  title: "Order",
  keepOnRemote: true,
  render(root, params) {
    const existing = params.id ? store.get("orders", params.id) : null;
    if (params.id && !existing) { root.innerHTML = emptyState("This order was not found."); return; }
    if (!can("write") || (existing && existing.invoiceId)) { navigate("#/orders" + (params.id ? "/" + params.id : ""), true); return; }
    const products = store.all("products").filter((p) => p.active !== false && (p.salePrice !== "" && p.salePrice != null || p.published || packsOf(p).length)).sort((a, b) => a.name.localeCompare(b.name));
    // Each product, or each of its pack sizes, is one choice: value "productId" or "productId|packId"
    const choices = sellables(products);
    // Search-dropdown rows: every product and pack with its photo, then the product groups
    const productOptions = () => [
      ...choices.map((c) => ({ value: c.key, label: c.name, sub: c.price === "" || c.price == null ? c.product.category || "" : money(c.price), img: productImage(c.product), choice: c })),
      ...groupsAll().map((g) => ({ value: GROUP_PREFIX + g.id, label: g.name, sub: "Group · " + groupSummary(g), ic: "layers", group: g })),
    ];
    const customerOptions = () => store.all("customers").sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")))
      .map((c) => ({ value: c.id, label: c.name || "(no name)", sub: [c.phone, c.addrCity].filter(Boolean).join(" · ") }));
    const o = existing ? JSON.parse(JSON.stringify(existing)) : {
      channel: "offline", source: list("orderSources")[0] || "Phone call", status: "confirmed", payment: "cod",
      customerId: params.query && params.query.customer || "", items: [blankLine()], deliveryCharge: "", note: "", staffNote: "",
    };
    if (!o.items || !o.items.length) o.items = [blankLine()];
    const online = o.channel === "online";
    // True once someone types in the address box here: picking a customer then leaves it alone.
    let addressTouched = false;

    const groupRow = (l, i) => {
      const g = store.get("productGroups", l.groupId);
      const opt = g ? { label: g.name, ic: "layers" } : null;
      return `<div class="line line-simple line-group" data-i="${i}">
        <div class="line-item">${comboHtml({ attr: "data-pick", selected: opt, thumbs: true, placeholder: "Type a product or group name…" })}
          <small class="muted">${g ? `Group: ${esc(groupSummary(g))}. Enter how many groups and the products are added below.` : `<span class="text-warn">This group was deleted.</span>`}</small></div>
        <label class="line-num"><span>Qty (groups)</span><input data-f="qty" type="number" inputmode="decimal" step="any" min="0" value="${esc(l.qty ?? "")}" placeholder="e.g. 4"></label>
        <label class="line-num"><span>Price / group</span><input type="number" value="${g ? esc(groupPrice(g)) : ""}" disabled></label>
        <button class="icon-btn line-del" data-del="${i}" aria-label="Remove line">${icon("trash")}</button>
      </div>`;
    };

    const lineRow = (l, i) => {
      if (l.groupId) return groupRow(l, i);
      const p = products.find((x) => x.id === l.productId) || store.get("products", l.productId);
      const k = p ? findPack(p, l.packId) : null;
      const size = Number(l.size) || (k ? Number(k.size) : 1);
      const key = keyOf(l.productId, l.packId);
      // What this order already holds back counts as available while editing it
      const held = existing ? (existing.items || []).filter((x) => x.productId === (p && p.id)).reduce((t, x) => t + (Number(x.qty) || 0) * (Number(x.size) || 1), 0) : 0;
      const avail = p ? calc.availableOf(p.id) + held : null;
      return `<div class="line line-simple" data-i="${i}">
        <div class="line-item">${comboHtml({ attr: "data-pick", selected: p ? { label: (choices.find((c) => c.key === key) || {}).name || l.name || p.name, img: productImage(p) } : l.name ? { label: l.name } : null, thumbs: true, placeholder: "Type a product or group name…" })}
          ${p ? `<small class="${Number(l.qty) * size > avail ? "text-warn" : "muted"}">Available: ${num(avail)} ${esc(p.unit || "")}${k ? ` (${num(Math.floor(avail / size))} × ${esc(k.name)})` : ""}</small>` : l.name ? `<small class="text-warn">${esc(l.name)} (not in Products)</small>` : ""}</div>
        <label class="line-num"><span>Qty${p ? " (" + esc(k ? k.name : p.unit || "") + ")" : ""}</span><input data-f="qty" type="number" inputmode="decimal" step="any" min="0" value="${esc(l.qty ?? "")}"></label>
        <label class="line-num"><span>Price</span><input data-f="price" type="number" inputmode="decimal" step="0.01" value="${esc(l.price ?? "")}"></label>
        <button class="icon-btn line-del" data-del="${i}" aria-label="Remove line">${icon("trash")}</button>
      </div>`;
    };

    const totals = () => {
      const subtotal = round2(o.items.reduce((t, l) => t + (Number(l.qty) || 0) * (Number(l.price) || 0), 0));
      return { subtotal, total: round2(subtotal + (Number(o.deliveryCharge) || 0)) };
    };

    const draw = () => {
      const t = totals();
      const cust = o.customerId ? store.get("customers", o.customerId) : null;
      root.innerHTML = `
        <div class="page-head"><div><a class="back" href="#/orders${existing ? "/" + esc(existing.id) : ""}">${icon("back")}${existing ? esc(orderNo(existing)) : "Orders"}</a><h1>${existing ? "Edit order" : "New order"}</h1>${online ? `<p class="muted">Placed on ovalfarm.in</p>` : ""}</div></div>
        <div class="editor">
          <div class="card"><div class="form-grid">
            <div class="field"><label>Customer</label>
              <div class="with-btn">${comboHtml({ attr: "data-customer", selected: cust ? { label: cust.name || "(no name)" } : !o.customerId && o.customer && o.customer.name ? { label: o.customer.name } : null, placeholder: "Type the customer's name or phone…", disabled: online })}
              ${online ? "" : `<button class="btn btn-ghost" data-addcust title="New customer">${icon("plus")}</button>`}</div></div>
            ${online ? "" : `<div class="field half"><label>Order came by</label><select data-h="source">${list("orderSources").map((s) => `<option ${s === o.source ? "selected" : ""}>${esc(s)}</option>`).join("")}</select></div>`}
            <div class="field half"><label>Status</label><select data-h="status">${ORDER_STATUSES.map((s) => `<option value="${s.k}" ${s.k === o.status ? "selected" : ""}>${s.label}</option>`).join("")}</select></div>
            <div class="field half"><label>Payment</label><select data-h="payment">${PAYMENTS.map((p) => `<option value="${p.v}" ${p.v === o.payment ? "selected" : ""}>${p.l}</option>`).join("")}</select></div>
            <div class="field half"><label>Contact phone</label><input data-h="phone" value="${esc((o.customer && o.customer.phone) || "")}"></div>
            <div class="field"><label>Deliver to (leave empty for pick-up)</label><textarea data-h="address" rows="2">${esc(o.addressText ?? addressText(o.address))}</textarea>
              ${(() => { const sa = savedAddress(cust); const cur = String(o.addressText ?? addressText(o.address) ?? "").trim(); return sa && addressText(sa) !== cur ? `<button type="button" class="btn btn-ghost use-addr" data-use-addr>${icon("truck")}Use ${esc(cust.name || "the customer")}'s saved address</button><small class="muted block">${esc(addressText(sa))}</small>` : !cust && !cur ? "" : !sa && cust && !cur ? `<small class="muted">${esc(cust.name || "This customer")} has no address saved, so this order is a pick-up.</small>` : ""; })()}</div>
          </div></div>
          <div class="card"><div class="card-head"><h3>Items</h3></div>
            <div class="lines">${o.items.map(lineRow).join("")}</div>
            <button class="btn btn-ghost" data-addline>${icon("plus")}Add item</button>
          </div>
          <div class="editor-bottom">
            <div class="card">
              <div class="field"><label>Customer note</label><textarea data-h="note" rows="2" placeholder="Delivery time, special requests…">${esc(o.note || "")}</textarea></div>
              <div class="field"><label>Staff note (not shown to the customer)</label><textarea data-h="staffNote" rows="2">${esc(o.staffNote || "")}</textarea></div>
            </div>
            <div class="card totals">
              <div><span>Items</span><b>${money(t.subtotal)}</b></div>
              <div><span>Delivery charge</span><input type="number" step="0.01" data-h="deliveryCharge" value="${esc(o.deliveryCharge ?? "")}" placeholder="0"></div>
              <div class="grand"><span>Total</span><b>${money(t.total)}</b></div>
            </div>
          </div>
          <div class="editor-actions">
            <a class="btn btn-ghost" href="#/orders${existing ? "/" + esc(existing.id) : ""}">Cancel</a>
            <button class="btn btn-primary" data-save>${icon("tick")}Save order</button>
          </div>
        </div>`;
      bind();
    };

    const readHeader = () => {
      root.querySelectorAll("[data-h]").forEach((el) => {
        if (el.disabled) return;
        const k = el.dataset.h;
        const v = el.type === "number" ? (el.value === "" ? "" : Number(el.value)) : el.value;
        if (k === "phone") o.customer = { ...(o.customer || {}), phone: v.trim() };
        else if (k === "address") o.addressText = v;
        else o[k] = v;
      });
    };

    // The customer's saved address (the one on their customer page), or null.
    const savedAddress = (c) => {
      const a = c ? (customerAddress(c) || c.address || (Array.isArray(c.addresses) && c.addresses[0]) || "") : "";
      return a ? (typeof a === "string" ? { line1: a } : a) : null;
    };
    const useSavedAddress = (c) => { o.address = savedAddress(c); o.addressText = addressText(o.address); };
    // Picking a customer brings in their saved address, unless an address was typed by hand.
    // An address already on the order is never wiped by a customer who has none saved.
    const fillFromCustomer = () => {
      const c = store.get("customers", o.customerId);
      o.customer = c ? { name: c.name || "", phone: c.phone || "", email: c.email || "" } : { name: "", phone: (o.customer && o.customer.phone) || "" };
      const typed = String(o.addressText ?? addressText(o.address) ?? "").trim();
      if (savedAddress(c) ? !addressTouched || !typed : !typed || !existing) useSavedAddress(c);
    };

    // Replaces the group line at i with its products × the group quantity. A product already on
    // the order gets the extra quantity added to its line. Returns how many products it added.
    const unzip = (i) => {
      const l = o.items[i];
      const g = store.get("productGroups", l.groupId);
      const lines = g ? expandGroup(g, Number(l.qty) || 0) : [];
      o.items.splice(i, 1);
      let at = i;
      for (const n of lines) {
        const same = o.items.find((x) => !x.groupId && x.productId === n.productId && (x.packId || null) === (n.packId || null));
        if (same) same.qty = round2((Number(same.qty) || 0) + n.qty);
        else o.items.splice(at++, 0, n);
      }
      // An empty line left from before (e.g. the first blank row) isn't needed any more
      o.items = o.items.filter((x, j) => x.productId || x.name || x.groupId || o.items.length === 1);
      if (!o.items.length) o.items.push(blankLine());
      return lines.length;
    };

    const bind = () => {
      root.querySelectorAll("[data-h]").forEach((el) => el.addEventListener("change", () => {
        if (el.dataset.h === "address") addressTouched = true;
        readHeader();
        if (el.dataset.h === "deliveryCharge") draw();
      }));
      const ua = root.querySelector("[data-use-addr]");
      if (ua) ua.addEventListener("click", () => { readHeader(); useSavedAddress(store.get("customers", o.customerId)); addressTouched = false; draw(); });
      const cb = root.querySelector("[data-customer]");
      if (cb && !online) bindCombo(cb, { options: customerOptions, empty: "No customer with that name. Add them with the + button.", onPick: (opt) => {
        readHeader();
        o.customerId = opt.value;
        fillFromCustomer();
        draw();
      } });
      const focusQty = (i) => { const q = root.querySelector(`.line[data-i="${i}"] [data-f="qty"]`); if (q) { q.focus(); q.select(); } };
      root.querySelectorAll(".line").forEach((row) => {
        const i = +row.dataset.i;
        bindCombo(row.querySelector("[data-pick]"), { options: productOptions, thumbs: true, onPick: (opt) => {
          readHeader();
          if (opt.group) o.items[i] = { groupId: opt.group.id, qty: "" };
          else {
            const c = opt.choice;
            const { productId, packId } = splitKey(c.key);
            const l = o.items[i].groupId ? (o.items[i] = blankLine()) : o.items[i];
            Object.assign(l, { productId, packId: packId || null, size: c.size, price: c.price === "" || c.price == null ? "" : Number(c.price), name: c.name, unit: c.pack ? c.pack.name : c.product.unit || "" });
          }
          draw();
          focusQty(i);
        } });
        row.querySelectorAll("[data-f]").forEach((el) => el.addEventListener("change", () => {
          readHeader();
          const l = o.items[i];
          const f = el.dataset.f;
          l[f] = el.type === "number" ? (el.value === "" ? "" : Number(el.value)) : el.value;
          if (l.groupId) {
            if (!(Number(l.qty) > 0)) return;
            const added = unzip(i);
            draw();
            toast(`Added ${added} ${added === 1 ? "product" : "products"} from the group`);
            return;
          }
          draw();
          const again = root.querySelector(`.line[data-i="${i}"] [data-f="${f}"]`);
          if (again) again.focus();
        }));
      });
      root.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", () => {
        readHeader();
        o.items.splice(+b.dataset.del, 1);
        if (!o.items.length) o.items.push(blankLine());
        draw();
      }));
      root.querySelector("[data-addline]").addEventListener("click", () => { readHeader(); o.items.push(blankLine()); draw(); });
      const ac = root.querySelector("[data-addcust]");
      if (ac) ac.addEventListener("click", () => { readHeader(); openForm("customers", null, { onSaved: (c) => { o.customerId = c.id; fillFromCustomer(); draw(); } }); });
      root.querySelector("[data-save]").addEventListener("click", () => {
        readHeader();
        const pendingGroup = o.items.find((l) => l.groupId && !(Number(l.qty) > 0));
        if (pendingGroup) return toast("Enter how many of the group " + ((store.get("productGroups", pendingGroup.groupId) || {}).name || "") + " you need", "error");
        for (let i = o.items.length - 1; i >= 0; i--) if (o.items[i].groupId) unzip(i);
        if (!online && !o.customerId) return toast("Choose the customer", "error");
        const items = o.items.filter((l) => l.productId || l.name).map((l) => {
          const p = store.get("products", l.productId);
          const c = choices.find((x) => x.key === keyOf(l.productId, l.packId));
          return {
            productId: l.productId || "", packId: l.packId || null, size: Number(l.size) || (c ? c.size : 1),
            name: (c && c.name) || l.name || (p && p.name) || "", qty: Number(l.qty) || 0,
            unit: (c && c.pack ? c.pack.name : p && p.unit) || l.unit || "", price: Number(l.price) || 0,
          };
        });
        if (!items.length) return toast("Add at least one item", "error");
        if (items.some((l) => !(l.qty > 0))) return toast("Each item needs a quantity", "error");
        if (!online) fillFromCustomerKeepPhone();
        if (o.addressText !== undefined) {
          const txt = o.addressText.trim();
          o.address = !txt ? null : o.address && typeof o.address === "object" && addressText(o.address) === txt ? o.address : { line1: txt };
        }
        const t = { subtotal: round2(items.reduce((s, l) => s + l.qty * l.price, 0)) };
        const deliveryCharge = Number(o.deliveryCharge) || 0;
        const c = store.get("customers", o.customerId);
        const rec = {
          ...(existing ? { id: existing.id } : { channel: "offline" }),
          customerId: o.customerId || "",
          customerUid: online ? existing.customerUid : (c && c.uid) || null,
          customer: o.customer,
          address: o.address || null,
          items, itemCount: items.reduce((s, l) => s + l.qty, 0),
          subtotal: t.subtotal, deliveryCharge, total: round2(t.subtotal + deliveryCharge),
          note: String(o.note || "").slice(0, 500), staffNote: String(o.staffNote || "").slice(0, 1000),
          payment: o.payment, status: o.status,
          ...(online ? {} : { source: o.source }),
        };
        const saved = store.put("orders", rec);
        toast(existing ? "Order saved" : "Order " + orderNo(saved) + " added");
        navigate("#/orders/" + saved.id, true);
      });
    };

    // The phone typed on the order wins over the customer's saved phone.
    const fillFromCustomerKeepPhone = () => {
      const phone = o.customer && o.customer.phone;
      const c = store.get("customers", o.customerId);
      o.customer = { name: c ? c.name || "" : (o.customer && o.customer.name) || "", phone: phone || (c && c.phone) || "", ...(c && c.email ? { email: c.email } : {}) };
    };

    if (!existing && o.customerId) fillFromCustomer();
    draw();
  },
};
