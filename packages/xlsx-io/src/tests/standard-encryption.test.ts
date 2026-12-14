import { readFileSync } from "node:fs";
import { ecb } from "@noble/ciphers/aes.js";
import { concatBytes } from "@noble/ciphers/utils.js";
import { sha1 } from "@noble/hashes/legacy.js";
import { randomBytes } from "@noble/hashes/utils.js";
import * as CFB from "cfb";
import { describe, expect, test } from "vitest";
import { decryptOfficeFile, isOfficeEncryptedFile, OfficeEncryptionError } from "../encryption.js";

const plainFixture = new Uint8Array(
  readFileSync(new URL("./fixtures/msoffcrypto-example.xlsx", import.meta.url)),
);

function le32(value: number): Uint8Array {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value, true);
  return bytes;
}

function utf16Le(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < text.length; i++) view.setUint16(i * 2, text.charCodeAt(i), true);
  return bytes;
}

function deriveStandardKey(
  password: string,
  salt: Uint8Array,
  keyBits: 128 | 192 | 256,
): Uint8Array {
  let hash = sha1(concatBytes(salt, utf16Le(password)));
  for (let i = 0; i < 50_000; i++) hash = sha1(concatBytes(le32(i), hash));
  const hBlock = sha1(concatBytes(hash, le32(0)));
  const buf1 = new Uint8Array(64).fill(0x36);
  const buf2 = new Uint8Array(64).fill(0x5c);
  for (let i = 0; i < 20; i++) {
    buf1[i] = buf1[i]! ^ hBlock[i]!;
    buf2[i] = buf2[i]! ^ hBlock[i]!;
  }
  return concatBytes(sha1(buf1), sha1(buf2)).subarray(0, keyBits / 8);
}

function ecbEncrypt(key: Uint8Array, bytes: Uint8Array): Uint8Array {
  return ecb(key, { disablePadding: true }).encrypt(bytes);
}

function encryptStandardOfficeFile(
  plain: Uint8Array,
  password: string,
  options: {
    versionMajor?: 3 | 4;
    keyBits?: 128 | 192 | 256;
    algIdHash?: number;
    cspName?: string;
    flags?: number;
  } = {},
): Uint8Array {
  const versionMajor = options.versionMajor ?? 4;
  const keyBits = options.keyBits ?? 128;
  const algId = keyBits === 128 ? 0x660e : keyBits === 192 ? 0x660f : 0x6610;
  const algIdHash = options.algIdHash ?? 0x8004;
  const flags = options.flags ?? 0x24;
  const cspBytes = options.cspName ? utf16Le(`${options.cspName}\0`) : new Uint8Array(0);
  const headerSize = 32 + cspBytes.length;

  const salt = randomBytes(16);
  const key = deriveStandardKey(password, salt, keyBits);

  const verifier = randomBytes(16);
  const encryptedVerifier = ecbEncrypt(key, verifier);
  const verifierHash = new Uint8Array(32);
  verifierHash.set(sha1(verifier));
  const encryptedVerifierHash = ecbEncrypt(key, verifierHash);

  const info = new Uint8Array(12 + headerSize + 72);
  const iv = new DataView(info.buffer);
  iv.setUint16(0, versionMajor, true);
  iv.setUint16(2, 2, true);
  iv.setUint32(4, flags, true);
  iv.setUint32(8, headerSize, true);
  iv.setUint32(12, flags, true);
  iv.setUint32(16, 0, true);
  iv.setUint32(20, algId, true);
  iv.setUint32(24, algIdHash, true);
  iv.setUint32(28, keyBits, true);
  iv.setUint32(32, 0x18, true);
  iv.setUint32(36, 0, true);
  iv.setUint32(40, 0, true);
  info.set(cspBytes, 44);

  const verifierOffset = 12 + headerSize;
  iv.setUint32(verifierOffset, 16, true);
  info.set(salt, verifierOffset + 4);
  info.set(encryptedVerifier, verifierOffset + 20);
  iv.setUint32(verifierOffset + 36, 20, true);
  info.set(encryptedVerifierHash, verifierOffset + 40);

  const paddedLen = Math.ceil(plain.length / 16) * 16;
  const paddedPlain = new Uint8Array(paddedLen);
  paddedPlain.set(plain);
  const encryptedPackage = new Uint8Array(8 + paddedLen);
  new DataView(encryptedPackage.buffer).setBigUint64(0, BigInt(plain.length), true);
  encryptedPackage.set(ecbEncrypt(key, paddedPlain), 8);

  const container = CFB.utils.cfb_new();
  CFB.utils.cfb_add(container, "EncryptionInfo", info);
  CFB.utils.cfb_add(container, "EncryptedPackage", encryptedPackage);
  CFB.utils.cfb_del(container, "\u0001Sh33tJ5");
  return new Uint8Array(CFB.write(container, { type: "array", fileType: "cfb" }) as ArrayBuffer);
}

function modifyStream(
  bytes: Uint8Array,
  name: string,
  modify: (stream: Uint8Array) => Uint8Array | void,
): Uint8Array {
  const compoundFile = CFB.read(bytes, { type: "array" });
  const entry = CFB.find(compoundFile, name);
  if (!entry?.content) throw new Error(`Missing test stream: ${name}`);
  const stream = new Uint8Array(entry.content);
  const replacement = modify(stream) ?? stream;
  CFB.utils.cfb_add(compoundFile, name, replacement);
  return new Uint8Array(CFB.write(compoundFile, { type: "array" }));
}

function expectEncryptionError(action: () => unknown, code: OfficeEncryptionError["code"]): void {
  let caught: unknown;
  try {
    action();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(OfficeEncryptionError);
  expect((caught as OfficeEncryptionError).code).toBe(code);
}

describe("Office Standard Encryption (3.2 / 4.2)", () => {
  test.each([
    [3, 128, "Password123!", "Microsoft Enhanced RSA and AES Cryptographic Provider"],
    [4, 128, "文档🔐é", "Microsoft Enhanced RSA and AES Cryptographic Provider"],
    [4, 192, "aes-192-secret", ""],
    [4, 256, "aes-256-secret", "Microsoft Enhanced RSA and AES Cryptographic Provider"],
  ] as const)(
    "decrypts v%i.2 AES-%i Standard-encrypted XLSX payloads",
    (versionMajor, keyBits, password, cspName) => {
      const encrypted = encryptStandardOfficeFile(plainFixture, password, {
        versionMajor,
        keyBits,
        cspName,
      });
      expect(isOfficeEncryptedFile(encrypted)).toBe(true);
      expect(decryptOfficeFile(encrypted, password)).toEqual(plainFixture);
    },
  );

  test("accepts algIdHash === 0 defaulting to SHA-1", () => {
    const encrypted = encryptStandardOfficeFile(plainFixture, "zero-hash-alg", {
      versionMajor: 3,
      keyBits: 128,
      algIdHash: 0,
    });
    expect(decryptOfficeFile(encrypted, "zero-hash-alg")).toEqual(plainFixture);
  });

  test("rejects empty and wrong passwords", () => {
    const encrypted = encryptStandardOfficeFile(plainFixture, "secret", { keyBits: 256 });
    expectEncryptionError(() => decryptOfficeFile(encrypted, ""), "password-required");
    expectEncryptionError(() => decryptOfficeFile(encrypted, "wrong"), "incorrect-password");
  });

  test("rejects tampered or malformed EncryptedPackage sizes and EncryptionInfo fields", () => {
    const encrypted = encryptStandardOfficeFile(plainFixture, "secret", { keyBits: 128 });

    const zeroSize = modifyStream(encrypted, "EncryptedPackage", (stream) => {
      new DataView(stream.buffer).setBigUint64(0, 0n, true);
    });
    expectEncryptionError(() => decryptOfficeFile(zeroSize, "secret"), "invalid-encrypted-file");

    const inflatedSize = modifyStream(encrypted, "EncryptedPackage", (stream) => {
      new DataView(stream.buffer).setBigUint64(0, BigInt(plainFixture.length + 100), true);
    });
    expectEncryptionError(
      () => decryptOfficeFile(inflatedSize, "secret"),
      "invalid-encrypted-file",
    );

    const unalignedData = modifyStream(encrypted, "EncryptedPackage", (stream) =>
      stream.slice(0, stream.length - 1),
    );
    expectEncryptionError(
      () => decryptOfficeFile(unalignedData, "secret"),
      "invalid-encrypted-file",
    );

    const badSaltSize = modifyStream(encrypted, "EncryptionInfo", (stream) => {
      new DataView(stream.buffer).setUint32(44, 8, true);
    });
    expectEncryptionError(() => decryptOfficeFile(badSaltSize, "secret"), "invalid-encrypted-file");

    const truncatedInfo = modifyStream(encrypted, "EncryptionInfo", (stream) =>
      stream.slice(0, stream.length - 4),
    );
    expectEncryptionError(
      () => decryptOfficeFile(truncatedInfo, "secret"),
      "invalid-encrypted-file",
    );
  });

  test("rejects unsupported Standard encryption algorithms and flags", () => {
    const encrypted = encryptStandardOfficeFile(plainFixture, "secret", { keyBits: 128 });

    const rc4Alg = modifyStream(encrypted, "EncryptionInfo", (stream) => {
      new DataView(stream.buffer).setUint32(20, 0x6801, true);
    });
    expectEncryptionError(() => decryptOfficeFile(rc4Alg, "secret"), "unsupported-encryption");

    const sha256Hash = modifyStream(encrypted, "EncryptionInfo", (stream) => {
      new DataView(stream.buffer).setUint32(24, 0x800c, true);
    });
    expectEncryptionError(() => decryptOfficeFile(sha256Hash, "secret"), "unsupported-encryption");

    const externalFlag = modifyStream(encrypted, "EncryptionInfo", (stream) => {
      new DataView(stream.buffer).setUint32(4, 0x34, true);
    });
    expectEncryptionError(
      () => decryptOfficeFile(externalFlag, "secret"),
      "unsupported-encryption",
    );
  });
});
