import { createServer as createHttpServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import express, { type ErrorRequestHandler, type Express, type Request, type Response } from "express";
import { WebSocketServer } from "ws";
import { type Catalog, loadCatalog } from "./catalog.ts";
import { type Config, loadConfig } from "./config.ts";
import { UsageLimiter } from "./limits.ts";
import { type ChatModel, createChatModel } from "./llm.ts";
import { consoleLogger, type Logger } from "./log.ts";
import { maskPhone, normalizePhone } from "./phone.ts";
import { Relay } from "./relay.ts";
import { sendOrderSms } from "./sms.ts";
import { type Order, Store } from "./store.ts";
import { buildBusyTwiml, buildHandoffTwiml, buildTwiml, isHumanHandoffData, isValidTwilioSignature } from "./twiml.ts";

const PUBLIC_DIR = fileURLToPath(new URL("../public", import.meta.url));
const HANDOFF_PATH = "/twiml/handoff";

export interface AppDependencies {
  config: Config;
  catalog: Catalog;
  store: Store;
  activeCalls: () => number;
  limiter: UsageLimiter;
  log: Logger;
}

export function createApp({ config, catalog, store, activeCalls, limiter, log }: AppDependencies): Express {
  const app = express();
  app.disable("x-powered-by");

  const checkTwilioSignature = (req: Request, res: Response, rejectEvent: string): boolean => {
    if (!config.twilioAuthToken) return true;
    const url = `${config.publicBaseUrl ?? requestOrigin(req)}${req.originalUrl}`;
    if (isValidTwilioSignature(config.twilioAuthToken, req.get("x-twilio-signature"), url, req.body)) return true;
    log(rejectEvent, { reason: "firma inválida" });
    res.status(403).type("text/plain").send("Firma de Twilio inválida");
    return false;
  };

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", calls: activeCalls() });
  });

  app.post("/twiml", express.urlencoded({ extended: false }), (req, res) => {
    if (!checkTwilioSignature(req, res, "twiml_rejected")) return;
    const caller = normalizePhone(typeof req.body?.From === "string" ? req.body.From : undefined);
    const check = limiter.consumeCall(caller, activeCalls());
    if (!check.allowed) {
      log("twiml_rate_limited", {
        reason: check.reason,
        callSid: typeof req.body?.CallSid === "string" ? req.body.CallSid : undefined,
      });
      res.type("text/xml").send(buildBusyTwiml(config.voice));
      return;
    }
    try {
      const actionUrl = config.handoffPhoneNumber
        ? config.publicBaseUrl
          ? `${config.publicBaseUrl}${HANDOFF_PATH}`
          : HANDOFF_PATH
        : undefined;
      res.type("text/xml").send(buildTwiml(config.publicWssUrl, config.voice, actionUrl ? { actionUrl } : {}));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log("error", { error: message });
      res.status(500).type("text/plain").send(message);
    }
  });

  app.post(HANDOFF_PATH, express.urlencoded({ extended: false }), (req, res) => {
    if (!checkTwilioSignature(req, res, "handoff_rejected")) return;
    const handoffData = typeof req.body?.HandoffData === "string" ? req.body.HandoffData : undefined;
    const dialing = Boolean(config.handoffPhoneNumber && isHumanHandoffData(handoffData));
    // HandoffData is not logged because its reason could contain personal data.
    log("handoff_action", {
      callSid: typeof req.body?.CallSid === "string" ? req.body.CallSid : undefined,
      dialing,
    });
    res.type("text/xml").send(buildHandoffTwiml(config.handoffPhoneNumber, handoffData));
  });

  app.use("/api", (req, res, next) => {
    const check = limiter.consumeApiRequest(clientIp(req));
    if (!check.allowed) {
      log("api_rate_limited", { path: req.path, retryAfterSeconds: check.retryAfterSeconds });
      res
        .status(429)
        .set("Retry-After", String(check.retryAfterSeconds))
        .json({ error: "Demasiadas solicitudes. Intenta de nuevo en unos segundos." });
      return;
    }
    next();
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
  now?: () => number;
}

export function createServer(config: Config, overrides: ServerOverrides = {}): { server: Server; sockets: WebSocketServer } {
  const log = overrides.log ?? consoleLogger;
  const catalog = loadCatalog(config.catalogFile);
  const store = new Store(config.stateFile, catalog);
  const limiter = new UsageLimiter(config.limits, overrides.now);
  const relay = new Relay({
    catalog,
    store,
    log,
    model: overrides.model ?? createChatModel(config.llm),
    sendSms: async (to, order) => {
      if (config.smsCredentials) {
        const smsCheck = limiter.consumeSms();
        if (!smsCheck.allowed) {
          log("sms_rate_limited", { orderId: order.id, reason: smsCheck.reason });
          return { sent: false, status: "failed", error: "Límite diario de SMS alcanzado" };
        }
      }
      return sendOrderSms(to, order, {
        credentials: config.smsCredentials,
        ...(overrides.fetch ? { fetch: overrides.fetch } : {}),
      });
    },
    welcomeGreeting: config.voice.welcomeGreeting,
    voiceLanguage: config.voice.language,
    minOrderUsd: config.minOrderUsd,
    maxTurnsPerCall: config.limits.maxTurnsPerCall,
    maxCallDurationSeconds: config.limits.maxCallDurationSeconds,
  });

  const server = createHttpServer(createApp({ config, catalog, store, activeCalls: () => relay.activeCalls, limiter, log }));
  const sockets = new WebSocketServer({
    server,
    path: "/ws",
    maxPayload: 64 * 1024,
    // Without this check anyone could open a call as another customer and hear their data.
    verifyClient: ({ req }: { req: IncomingMessage }, done) => {
      if (config.twilioAuthToken) {
        const signature = req.headers["x-twilio-signature"];
        const valid =
          typeof signature === "string" &&
          isValidTwilioSignature(config.twilioAuthToken, signature, config.publicWssUrl ?? "");
        if (!valid) {
          log("ws_rejected", { reason: "firma inválida" });
          done(false, 401, "Unauthorized");
          return;
        }
      }
      if (!limiter.canAcceptConnection(relay.activeCalls)) {
        log("ws_rejected", { reason: "max_concurrent_calls" });
        done(false, 429, "Too Many Requests");
        return;
      }
      done(true);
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

function clientIp(req: Request): string {
  return req.get("x-forwarded-for")?.split(",")[0]?.trim() || req.socket.remoteAddress || "unknown";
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
