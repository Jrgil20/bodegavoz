const POLL_MS = 3000;
const TIMEOUT_MS = 8000;

const SMS_LABELS = {
  pending: "SMS pendiente",
  sent: "SMS enviado",
  simulated: "SMS simulado",
  failed: "SMS no enviado",
};
const LLM_LABELS = { mock: "simulado, sin conexión", gemini: "Gemini", openai: "OpenAI" };

const money = new Intl.NumberFormat("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateTime = new Intl.DateTimeFormat("es-VE", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const clock = new Intl.DateTimeFormat("es-VE", { hour: "numeric", minute: "2-digit", second: "2-digit" });

const $ = (id) => document.getElementById(id);
const usd = (amount) => `$${money.format(amount)}`;

/**
 * Builds an element. Text always goes through text nodes: customer names are
 * dictated by callers, so API data must never be parsed as HTML.
 */
function el(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

async function getText(path) {
  const response = await fetch(path, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.text();
}

// --- Business data ---

let metaLoaded = false;

async function loadMeta() {
  try {
    renderMeta(JSON.parse(await getText("/api/meta")));
    metaLoaded = true;
  } catch {
    $("phone-line").textContent = "No pudimos cargar el número. Lo intentaremos de nuevo.";
  }
}

function renderMeta({ businessName, phoneNumber, llmProvider, smsMode }) {
  $("business-name").textContent = businessName;
  $("powered-by").hidden = businessName === "BodegaVoz";
  document.title = `${businessName}: pide a la bodega por teléfono`;

  if (phoneNumber) {
    const link = el("a", "phone", phoneNumber);
    link.href = `tel:${phoneNumber.replace(/[^\d+]/g, "")}`;
    $("phone-line").replaceChildren(link);
  } else {
    $("phone-line").replaceChildren(
      "Configura ", el("code", "", "DEMO_PHONE_NUMBER"), " en ", el("code", "", ".env"), " para mostrar el número",
    );
  }

  const simulated = smsMode === "simulated";
  $("sms-note").hidden = !simulated;
  $("mode").textContent =
    `En esta demo: modelo de lenguaje ${LLM_LABELS[llmProvider] ?? llmProvider}; SMS ${simulated ? "simulados" : "reales"}.`;
}

// --- Orders ---

let ordersText;
let knownOrderIds;
let ordersFailed = false;

function renderOrder(order) {
  const time = el("time", "", dateTime.format(new Date(order.createdAt)));
  time.dateTime = order.createdAt;
  const items = order.items.map((item) =>
    el("li", "", el("span", "", `${item.quantity} × ${item.name}`), el("span", "amount", usd(item.lineTotalUsd))),
  );
  return el("li", "ticket",
    el("div", "ticket-head", el("h3", "", order.id), time),
    // bdi keeps right-to-left characters in a name from reordering the ticket.
    el("p", "customer", el("bdi", "", order.customerName), " ", el("span", "", order.customerPhone)),
    el("ul", "items", ...items),
    el("p", "total", el("span", "", "Total USD"), el("span", "amount", usd(order.totalUsd))),
    el("p", "states",
      el("span", "", order.status),
      el("span", order.smsStatus, SMS_LABELS[order.smsStatus] ?? order.smsStatus),
    ),
  );
}

function announceNewOrders(orders) {
  // Orders already there on the first load are not news.
  const fresh = knownOrderIds ? orders.filter(({ id }) => !knownOrderIds.has(id)) : [];
  knownOrderIds = new Set(orders.map(({ id }) => id));
  if (fresh.length === 1) $("announcer").textContent = `Nuevo pedido ${fresh[0].id}, total ${usd(fresh[0].totalUsd)}.`;
  if (fresh.length > 1) $("announcer").textContent = `${fresh.length} pedidos nuevos.`;
}

async function refreshOrders() {
  try {
    const text = await getText("/api/orders");
    if (text !== ordersText) {
      const orders = JSON.parse(text);
      $("orders").replaceChildren(...orders.map(renderOrder));
      $("orders-empty").hidden = orders.length > 0;
      announceNewOrders(orders);
      ordersText = text;
      catalogStale = true;
    }
    $("orders-updated").textContent = `Actualizado a las ${clock.format(new Date())}`;
    $("orders-error").hidden = true;
    if (ordersFailed) $("announcer").textContent = "Conexión recuperada.";
    ordersFailed = false;
  } catch {
    const message = ordersText === undefined
      ? "No pudimos cargar los pedidos. Seguimos intentando."
      : "No pudimos actualizar los pedidos. Ves los últimos datos recibidos; seguimos intentando.";
    if (ordersText === undefined) $("orders-updated").textContent = "Sin datos todavía";
    $("orders-error").textContent = message;
    $("orders-error").hidden = false;
    if (!ordersFailed) $("announcer").textContent = message;
    ordersFailed = true;
  }
}

// --- Catalog ---

let products = [];
let catalogText;
let catalogStale = true;

const normalize = (text) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function matches(product, words) {
  return words.every((word) => product.searchText.includes(word));
}

function renderProduct({ name, priceUsd, stock, unit }) {
  const soldOut = stock === 0;
  return el("li", soldOut ? "product out" : "product",
    el("span", "name", name),
    el("span", "price", usd(priceUsd)),
    el("span", "stock", soldOut ? "Agotado" : `Stock: ${stock} (${unit})`),
  );
}

function renderCatalog() {
  const query = $("search").value.trim();
  // Dropping the final s lets "harinas" find "harina".
  const words = normalize(query).split(" ").filter(Boolean).map((word) => (word.length > 3 ? word.replace(/s$/, "") : word));
  const found = products.filter((product) => matches(product, words));
  const groups = Map.groupBy(found, ({ category }) => category);
  $("catalog").replaceChildren(
    ...[...groups].map(([category, group]) =>
      el("div", "category", el("h3", "", category), el("ul", "", ...group.map(renderProduct))),
    ),
  );
  $("catalog-count").textContent = found.length === 1 ? "1 producto" : `${found.length} productos`;
  $("catalog-empty").hidden = found.length > 0;
  $("catalog-empty").textContent = `No encontramos «${query}». Prueba con otro nombre o con una palabra más corta.`;
}

async function refreshCatalog() {
  try {
    const text = await getText("/api/catalog");
    if (text !== catalogText) {
      products = JSON.parse(text).map((product) => ({
        ...product,
        searchText: normalize([product.name, ...product.aliases, product.category].join(" ")),
      }));
      catalogText = text;
      renderCatalog();
    }
    catalogStale = false;
    $("catalog-error").hidden = true;
  } catch {
    $("catalog-error").textContent = catalogText === undefined
      ? "No pudimos cargar el catálogo. Seguimos intentando."
      : "No pudimos actualizar el stock. Ves los últimos datos recibidos; seguimos intentando.";
    $("catalog-error").hidden = false;
  }
}

$("search").addEventListener("input", () => {
  if (catalogText !== undefined) renderCatalog();
});

// --- Polling: one round at a time, and none while the tab is hidden ---

let timer;
let polling = false;

async function poll() {
  if (polling || document.hidden) return;
  polling = true;
  clearTimeout(timer);
  await Promise.all([refreshOrders(), metaLoaded ? undefined : loadMeta()]);
  if (catalogStale) await refreshCatalog();
  polling = false;
  if (!document.hidden) timer = setTimeout(poll, POLL_MS);
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) clearTimeout(timer);
  else void poll();
});

void poll();
