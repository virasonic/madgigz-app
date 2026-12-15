import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { createServer, type Http2Server } from "node:http2";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { apnsConfig, apnsToken, classifyApns, sendApns } from "./apns";

const pem = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({
  type: "pkcs8",
  format: "pem",
}) as string;

describe("apnsConfig", () => {
  it("is null until both variables are set", () => {
    expect(apnsConfig({})).toBeNull();
    expect(apnsConfig({ APNS_KEY_ID: "K" })).toBeNull();
    expect(apnsConfig({ APNS_PRIVATE_KEY: pem })).toBeNull();
  });

  it("reads the key however the dashboard stored it", () => {
    const bare = pem.replace(/-----.*-----/g, "").replace(/\s/g, "");
    for (const value of [pem, pem.replace(/\n/g, "\\n"), bare, `"${pem.replace(/\n/g, "\\n")}"`]) {
      const config = apnsConfig({ APNS_KEY_ID: "K", APNS_PRIVATE_KEY: value });
      expect(() => apnsToken(config!, 1)).not.toThrow();
    }
  });
});

describe("apnsToken", () => {
  it("is a JWT that verifies against the key", () => {
    const config = apnsConfig({ APNS_KEY_ID: "KEY1", APNS_PRIVATE_KEY: pem })!;
    const [head, claims, signature] = apnsToken(config, 1_700_000_000).split(".");
    expect(JSON.parse(Buffer.from(head, "base64url").toString())).toEqual({ alg: "ES256", kid: "KEY1" });
    expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toEqual({
      iss: "N5JHWZ9434",
      iat: 1_700_000_000,
    });
    const ok = verify(
      "sha256",
      Buffer.from(`${head}.${claims}`),
      { key: createPublicKey(pem), dsaEncoding: "ieee-p1363" },
      Buffer.from(signature, "base64url")
    );
    expect(ok).toBe(true);
  });
});

describe("classifyApns", () => {
  it.each([
    [200, "", "sent"],
    [410, "Unregistered", "gone"],
    [400, "BadDeviceToken", "wrong-environment"],
    [400, "DeviceTokenNotForTopic", "gone"],
    [403, "InvalidProviderToken", "failed"],
    [429, "TooManyRequests", "retry"],
    [503, "ServiceUnavailable", "retry"],
    [0, "ECONNRESET", "retry"],
  ])("%i %s -> %s", (status, reason, outcome) => {
    expect(classifyApns(status, reason)).toBe(outcome);
  });
});

describe("sendApns", () => {
  let server: Http2Server;
  let origin: string;
  const seen: { path: string; topic: string; auth: string; body: string }[] = [];

  beforeAll(async () => {
    server = createServer();
    server.on("stream", (stream, headers) => {
      let body = "";
      stream.on("data", (chunk) => (body += chunk));
      stream.on("end", () => {
        const path = String(headers[":path"]);
        seen.push({
          path,
          topic: String(headers["apns-topic"]),
          auth: String(headers.authorization),
          body,
        });
        if (path.endsWith("dead")) {
          stream.respond({ ":status": 410 });
          stream.end(JSON.stringify({ reason: "Unregistered" }));
        } else {
          stream.respond({ ":status": 200 });
          stream.end();
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => void server.close());

  const config = apnsConfig({ APNS_KEY_ID: "K", APNS_PRIVATE_KEY: pem })!;
  const message = (token: string) => ({ token, topic: "app", payload: { aps: {} }, expiresAt: 1 });

  it("answers in the order it was asked", async () => {
    const tokens = Array.from({ length: 120 }, (_, i) => (i === 70 ? "dead" : `t${i}`));
    const results = await sendApns(config, "production", tokens.map(message), origin);
    expect(results).toHaveLength(120);
    expect(results[70]).toEqual({ outcome: "gone", reason: "Unregistered" });
    expect(results.filter((r) => r.outcome === "sent")).toHaveLength(119);
    expect(seen[0]).toMatchObject({ path: "/3/device/t0", topic: "app", body: '{"aps":{}}' });
    expect(seen[0].auth).toMatch(/^bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  });

  it("reports an unreachable Apple as something to retry, not a crash", async () => {
    const [result] = await sendApns(config, "production", [message("t")], "http://127.0.0.1:1");
    expect(result.outcome).toBe("retry");
  });

  it("reports a value that isn't a key without throwing or echoing it", async () => {
    const bad = apnsConfig({ APNS_KEY_ID: "OTHER", APNS_PRIVATE_KEY: "not a key" })!;
    expect(await sendApns(bad, "production", [message("t")], origin)).toEqual([
      { outcome: "failed", reason: "UnreadablePrivateKey" },
    ]);
  });
});
