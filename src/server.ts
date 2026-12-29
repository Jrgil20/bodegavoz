import { createServer as createHttpServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import express, { type ErrorRequestHandler, type Express, type Request } from "express";
import { WebSocketServer } from "ws";
import { type Catalog, loadCatalog } from "./catalog.ts";
import { type Config, loadConfig } from "./config.ts";
import { type ChatModel, createChatModel } from "./llm.ts";
import { consoleLogger, type Logger } from "./log.ts";
import { maskPhone } from "./phone.ts";
import { Relay } from "./relay.ts";
import { sendOrderSms } from "./sms.ts";
import { type Order, Store } from "./store.ts";
import { buildTwiml, isValidTwilioSignature } from "./twiml.ts";

const PUBLIC_DIR = fileURLToPath(new URL("../public", import.meta.url));

export interface AppDependencies {
  config: Config;
  catalog: Catalog;
  store: Store;
  activeCalls: () => number;
  log: Logger;
}

export function createApp({ config, catalog, store, activeCalls, log }: AppDependencies): Express {
  const app = express();
  app.disable("x-powered-by");

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", calls: activeCalls() });
  });

  app.post("/twiml", express.urlencoded({ extended: false }), (req, res) => {
    if (config.twilioAuthToken) {
      const url = `${config.publicBaseUrl ?? requestOrigin(req)}${req.originalUrl}`;
      if (!isValidTwilioSignature(config.twilioAuthToken, req.get("x-twilio-signature"), url, req.body)) {
        log("twiml_rejected", { reason: "firma inválida" });
        res.status(403).type("text/plain").send("Firma de Twilio inválida");
        return;
      }
    }
    try {
      res.type("text/xml").send(buildTwiml(config.publicWssUrl, config.voice));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log("error", { error: message });
      res.status(500).type("text/plain").send(message);
    }
  });

  // Public: only what the demo page shows. Never add keys, URLs or SIDs.
  app.get("/api/meta", (_req, res) => {
    res.json({
      businessName: config.businessName,
      phoneNumber: config.demoPhoneNumber ?? null,
      llmProvider: config.llm.provider,
      smsMode: config.smsCredentials ? "real" : "simulated",
    });
  });

  app.get("/api/orders", (_req, res) => {
    res.json(store.listOrders().map(publicOrder));
  });

  app.get("/api/catalog", (_req, res) => {
    res.json(catalog.products.map((product) => ({ ...product, stock: store.availableStock(product.id) })));
  });

  app.use(express.static(PUBLIC_DIR));

  const onError: ErrorRequestHandler = (error, _req, res, _next) => {
    log("error", { error: error instanceof Error ? error.message : String(error) });
    res.status(error.status ?? 500).json({ error: "No se pudo procesar la solicitud" });
  };
  app.use(onError);
  return app;
}

export interface ServerOverrides {
  model?: ChatModel;
  log?: Logger;
  fetch?: typeof fetch;
}

export function createServer(config: Config, overrides: ServerOverrides = {}): { server: Server; sockets: WebSocketServer } {
  const log = overrides.log ?? consoleLogger;
  const catalog = loadCatalog(config.catalogFile);
  const store = new Store(config.stateFile, catalog);
  const relay = new Relay({
    catalog,
    store,
    log,
    model: overrides.model ?? createChatModel(config.llm),
    sendSms: (to, order) =>
      sendOrderSms(to, order, {
        credentials: config.smsCredentials,
        ...(overrides.fetch ? { fetch: overrides.fetch } : {}),
      }),
    welcomeGreeting: config.voice.welcomeGreeting,
    voiceLanguage: config.voice.language,
    minOrderUsd: config.minOrderUsd,
  });

  const server = createHttpServer(createApp({ config, catalog, store, activeCalls: () => relay.activeCalls, log }));
  const sockets = new WebSocketServer({
    server,
    path: "/ws",
    maxPayload: 64 * 1024,
    // Without this check anyone could open a call as another customer and hear their data.
    verifyClient: ({ req }: { req: IncomingMessage }) => {
      if (!config.twilioAuthToken) return true;
      const signature = req.headers["x-twilio-signature"];
      const valid =
        typeof signature === "string" &&
        isValidTwilioSignature(config.twilioAuthToken, signature, config.publicWssUrl ?? "");
      if (!valid) log("ws_rejected", { reason: "firma inválida" });
      return valid;
    },
  });
  sockets.on("connection", (socket) => relay.handleConnection(socket));
  log("state_loaded", { ...store.stats(), products: catalog.products.length, llm: config.llm.provider });
  return { server, sockets };
}

export interface RunningServer {
  port: number;
  close(): Promise<void>;
}

export async function startServer(config: Config, overrides: ServerOverrides = {}): Promise<RunningServer> {
  const { server, sockets } = createServer(config, overrides);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    sockets.once("error", reject);
    server.listen(config.port, resolve);
  });
  return {
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise((resolve, reject) => {
        for (const socket of sockets.clients) socket.terminate();
        sockets.close();
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
}

/** Public view for the demo page: no full phone, address or delivery notes. */
function publicOrder({ id, customerPhone, customerName, items, totalUsd, status, createdAt, smsStatus }: Order) {
  return { id, customerPhone: maskPhone(customerPhone), customerName, items, totalUsd, status, createdAt, smsStatus };
}

/** Best effort behind a tunnel or proxy; set PUBLIC_BASE_URL to make it exact. */
function requestOrigin(req: Request): string {
  const protocol = req.get("x-forwarded-proto")?.split(",")[0]?.trim() ?? req.protocol;
  return `${protocol}://${req.get("x-forwarded-host") ?? req.get("host")}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const running = await startServer(loadConfig());
    consoleLogger("listening", { port: running.port });
    const stop = () => void running.close().then(() => process.exit(0));
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
