import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWK } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { createAccessTokenVerifier, TokenError } from "../src/jwt.js";

const ISS = "https://auth.example.test/realms/designos";
const AUD = "designos-api";
let privateKey: CryptoKey;
let otherPrivate: CryptoKey;
let verify: ReturnType<typeof createAccessTokenVerifier>;
let verifyWeb: ReturnType<typeof createAccessTokenVerifier>;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  const other = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  otherPrivate = other.privateKey;
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  const keys = createLocalJWKSet({ keys: [jwk] });
  verify = createAccessTokenVerifier({ issuer: ISS, audience: AUD, keys });
  verifyWeb = createAccessTokenVerifier({
    issuer: ISS,
    audience: AUD,
    keys,
    allowedAuthorizedParties: ["designos-web"],
  });
});

const sign = (
  claims: Record<string, unknown>,
  opts: { key?: CryptoKey; iss?: string; aud?: string; exp?: string | number; kid?: string } = {},
) =>
  new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: opts.kid ?? "k1" })
    .setSubject("sub-1")
    .setIssuer(opts.iss ?? ISS)
    .setAudience(opts.aud ?? AUD)
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? "5m")
    .sign(opts.key ?? privateKey);

describe("access token verification", () => {
  it("returns identity claims for a valid token", async () => {
    const t = await sign({ email: "a@b.example", email_verified: true, name: "A B", azp: "designos-web" });
    expect(await verify(t)).toEqual({
      sub: "sub-1",
      email: "a@b.example",
      emailVerified: true,
      name: "A B",
      authorizedParty: "designos-web",
    });
  });

  it("treats a missing or non-true email_verified as unverified", async () => {
    expect((await verify(await sign({ email: "a@b.example" }))).emailVerified).toBe(false);
    expect((await verify(await sign({ email: "a@b.example", email_verified: "true" }))).emailVerified).toBe(
      false,
    );
  });

  it.each([
    ["wrong issuer", () => sign({}, { iss: "https://evil.example/realms/designos" })],
    ["wrong audience", () => sign({}, { aud: "some-other-api" })],
    ["expired", () => sign({}, { exp: Math.floor(Date.now() / 1000) - 3600 })],
    ["signed by another key", () => sign({}, { key: otherPrivate })],
    ["unknown key id", () => sign({}, { kid: "nope" })],
  ])("rejects a token with %s", async (_name, make) => {
    await expect(verify(await make())).rejects.toMatchObject({ code: "invalid_token" });
  });

  it("rejects unsigned (alg none), malformed and HMAC-downgraded tokens", async () => {
    const none = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${Buffer.from(JSON.stringify({ sub: "x", iss: ISS, aud: AUD, exp: 9_999_999_999, iat: 1 })).toString("base64url")}.`;
    await expect(verify(none)).rejects.toBeInstanceOf(TokenError);
    await expect(verify("not.a.jwt")).rejects.toBeInstanceOf(TokenError);
    await expect(verify("")).rejects.toBeInstanceOf(TokenError);
    const hmac = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256", kid: "k1" })
      .setSubject("s")
      .setIssuer(ISS)
      .setAudience(AUD)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(new TextEncoder().encode("secret-secret-secret-secret-secret!"));
    await expect(verify(hmac)).rejects.toBeInstanceOf(TokenError);
  });

  it("requires a subject and an issue time", async () => {
    const noSub = await new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(ISS)
      .setAudience(AUD)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
    await expect(verify(noSub)).rejects.toMatchObject({ code: "invalid_token" });
    const noIat = await new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setSubject("s")
      .setIssuer(ISS)
      .setAudience(AUD)
      .setExpirationTime("5m")
      .sign(privateKey);
    await expect(verify(noIat)).rejects.toMatchObject({ code: "invalid_token" });
  });

  it("enforces the allowed authorised parties when configured", async () => {
    await expect(verifyWeb(await sign({ azp: "designos-web" }))).resolves.toMatchObject({ sub: "sub-1" });
    await expect(verifyWeb(await sign({ azp: "designos-cli" }))).rejects.toMatchObject({
      code: "unauthorized_party",
    });
    await expect(verifyWeb(await sign({}))).rejects.toMatchObject({ code: "unauthorized_party" });
  });
});
