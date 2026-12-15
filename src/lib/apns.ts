import { createPrivateKey, sign } from "node:crypto";
import { connect, constants, type ClientHttp2Session } from "node:http2";

// Apple Push Notification service, spoken to directly (#253).
//
// No Firebase and no SDK on iOS on purpose: APNs is one HTTP/2 request per
// phone with a signed token, and a third-party push SDK in the binary is one
// more thing to declare to the App Store. Server-only.

export type ApnsEnvironment = "production" | "sandbox";

const ORIGINS: Record<ApnsEnvironment, string> = {
  production: "https://api.push.apple.com",
  sandbox: "https://api.sandbox.push.apple.com",
};

export interface ApnsConfig {
  keyId: string;
  teamId: string;
  privateKey: string;
}

// The Apple team the apps are signed with. Not a secret (it is in the Xcode
// project and in the public apple-app-site-association file), so it isn't
// another variable to set.
const TEAM_ID = "N5JHWZ9434";

/**
 * The signing key, or null when this deployment hasn't got one - in which case
 * nothing is sent and everything else carries on. Never throws: a missing
 * variable must not take a build or a page down.
 *
 * The .p8 file's text goes in APNS_PRIVATE_KEY. Dashboards mangle multi-line
 * values in different ways, so real line breaks, literal "\n" and the bare
 * base64 without its BEGIN/END lines are all accepted.
 */
export function apnsConfig(
  env: Record<string, string | undefined> = process.env
): ApnsConfig | null {
  const keyId = env.APNS_KEY_ID?.trim();
  const raw = env.APNS_PRIVATE_KEY?.trim();
  if (!keyId || !raw) return null;

  const body = raw
    .replace(/\\n/g, "\n")
    .replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "")
    .replace(/[\s"]/g, "");
  const privateKey = `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n`;
  return { keyId, teamId: env.APNS_TEAM_ID?.trim() || TEAM_ID, privateKey };
}

const b64url = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** The ES256 JWT Apple wants on every request. */
export function apnsToken(config: ApnsConfig, nowSeconds: number): string {
  const head = b64url({ alg: "ES256", kid: config.keyId });
  const claims = b64url({ iss: config.teamId, iat: nowSeconds });
  const signature = sign("sha256", Buffer.from(`${head}.${claims}`), {
    key: createPrivateKey(config.privateKey),
    // JWTs carry the raw r||s pair; Node signs DER unless told otherwise, and
    // Apple answers a DER signature with a bare InvalidProviderToken.
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  return `${head}.${claims}.${signature}`;
}

// Apple rejects a token older than an hour, and throttles (429
// TooManyProviderTokenUpdates) one that changes more than every 20 minutes.
const TOKEN_LIFETIME_S = 40 * 60;
let cached: { keyId: string; issuedAt: number; token: string } | null = null;

function currentToken(config: ApnsConfig): string {
  const now = Math.floor(Date.now() / 1000);
  if (!cached || cached.keyId !== config.keyId || now - cached.issuedAt > TOKEN_LIFETIME_S) {
    cached = { keyId: config.keyId, issuedAt: now, token: apnsToken(config, now) };
  }
  return cached.token;
}

/**
 * - sent:   Apple has it.
 * - gone:   the app was deleted or the token is dead; forget this phone.
 * - wrong-environment: not a token this service knows; ask the other one.
 * - retry:  Apple or the network had a moment; try again later.
 * - failed: our fault (bad key, bad payload). Retrying won't help.
 */
export type ApnsOutcome = "sent" | "gone" | "wrong-environment" | "retry" | "failed";

export function classifyApns(status: number, reason: string): ApnsOutcome {
  if (status === 200) return "sent";
  if (status === 410) return "gone";
  // A sandbox token sent to production (or the reverse) is indistinguishable
  // from a garbage one: both are BadDeviceToken.
  if (reason === "BadDeviceToken" || reason === "BadEnvironmentKeyInToken") {
    return "wrong-environment";
  }
  if (reason === "DeviceTokenNotForTopic") return "gone";
  if (status === 429 || status >= 500 || status === 0) return "retry";
  return "failed";
}

export interface ApnsMessage {
  token: string;
  /** The app's bundle id. */
  topic: string;
  payload: object;
  expiresAt: number;
}

export interface ApnsResult {
  outcome: ApnsOutcome;
  reason: string;
}

const REQUEST_TIMEOUT_MS = 10_000;

function post(session: ClientHttp2Session, jwt: string, m: ApnsMessage): Promise<ApnsResult> {
  return new Promise((resolve) => {
    let status = 0;
    let body = "";
    const done = (reason: string) => {
      const outcome = classifyApns(status, reason);
      resolve({ outcome, reason });
    };
    let req;
    try {
      req = session.request({
        [constants.HTTP2_HEADER_METHOD]: "POST",
        [constants.HTTP2_HEADER_PATH]: `/3/device/${m.token}`,
        authorization: `bearer ${jwt}`,
        "apns-topic": m.topic,
        "apns-push-type": "alert",
        "apns-priority": "10",
        "apns-expiration": String(m.expiresAt),
      });
    } catch (err) {
      // The session died between requests.
      done(err instanceof Error ? err.message : "session closed");
      return;
    }
    req.setEncoding("utf8");
    req.setTimeout(REQUEST_TIMEOUT_MS, () => req.close(constants.NGHTTP2_CANCEL));
    req.on("response", (headers) => {
      status = Number(headers[constants.HTTP2_HEADER_STATUS] ?? 0);
    });
    req.on("data", (chunk) => (body += chunk));
    req.on("error", (err) => done(err.message));
    req.on("close", () => {
      let reason = "";
      try {
        reason = body ? (JSON.parse(body).reason ?? "") : "";
      } catch {
        reason = body.slice(0, 100);
      }
      done(reason);
    });
    req.end(JSON.stringify(m.payload));
  });
}

// Apple allows far more, but there is no hurry and a small window keeps one
// slow connection from holding a thousand open streams.
const IN_FLIGHT = 50;

/**
 * Sends a batch to one Apple environment over a single connection. Always
 * resolves, with one result per message in the same order.
 */
export async function sendApns(
  config: ApnsConfig,
  environment: ApnsEnvironment,
  messages: ApnsMessage[],
  origin: string = ORIGINS[environment]
): Promise<ApnsResult[]> {
  if (messages.length === 0) return [];

  let jwt: string;
  try {
    jwt = currentToken(config);
  } catch {
    // The variable is set but isn't a key. Said without echoing any of it.
    return messages.map(() => ({ outcome: "failed" as const, reason: "UnreadablePrivateKey" }));
  }

  const session = connect(origin);
  // Without a listener a refused connection is an uncaught exception. Each
  // request reports its own failure, so there is nothing more to do here.
  session.on("error", () => {});

  const results: ApnsResult[] = [];
  try {
    for (let i = 0; i < messages.length; i += IN_FLIGHT) {
      const batch = messages.slice(i, i + IN_FLIGHT);
      results.push(...(await Promise.all(batch.map((m) => post(session, jwt, m)))));
    }
  } finally {
    session.close();
  }
  return results;
}
