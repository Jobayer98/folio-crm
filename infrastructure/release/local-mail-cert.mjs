// Self-signed certificate for the local mail catcher (host "mailpit"), valid for two years, written to the directory
// given. Kept when one already exists and has more than 30 days left. Node only, so no tool is needed in the image.
import { X509Certificate, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
if (!dir) {
  console.error("Usage: node local-mail-cert.mjs <directory>");
  process.exit(2);
}
const certPath = join(dir, "tls.crt");
const keyPath = join(dir, "tls.key");
if (existsSync(certPath) && existsSync(keyPath)) {
  const left = new Date(new X509Certificate(readFileSync(certPath)).validTo).getTime() - Date.now();
  if (left > 30 * 86_400_000) {
    console.log("Mail catcher certificate is current.");
    process.exit(0);
  }
}

const tlv = (tag, ...parts) => {
  const body = Buffer.concat(parts);
  const size = body.length < 128 ? [body.length] : body.length < 256 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 255];
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
};
const seq = (...parts) => tlv(0x30, ...parts);
const oid = (hex) => tlv(0x06, Buffer.from(hex, "hex"));
// UTCTime, valid until 2049.
const time = (date) => tlv(0x17, Buffer.from(`${date.toISOString().replace(/[-:T]|\.\d+/g, "").slice(2)}`));

const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const ecdsaSha256 = seq(oid("2a8648ce3d040302"));
const name = seq(tlv(0x31, seq(oid("550403"), tlv(0x0c, Buffer.from("folio-local-mail")))));
const altNames = seq(tlv(0x82, Buffer.from("mailpit")), tlv(0x82, Buffer.from("localhost")));
const serial = Buffer.from([1, ...Buffer.from(String(Date.now()))]).subarray(0, 9);
const body = seq(
  tlv(0xa0, tlv(0x02, Buffer.from([2]))),
  tlv(0x02, serial),
  ecdsaSha256,
  name,
  seq(time(new Date(Date.now() - 3_600_000)), time(new Date(Date.now() + 730 * 86_400_000))),
  name,
  publicKey.export({ type: "spki", format: "der" }),
  tlv(
    0xa3,
    seq(
      seq(oid("551d11"), tlv(0x04, altNames)),
      seq(oid("551d13"), tlv(0x01, Buffer.from([0xff])), tlv(0x04, seq(tlv(0x01, Buffer.from([0xff]))))),
    ),
  ),
);
const certificate = seq(body, ecdsaSha256, tlv(0x03, Buffer.from([0]), sign("sha256", body, privateKey)));
const pem = `-----BEGIN CERTIFICATE-----\n${certificate.toString("base64").match(/.{1,64}/g).join("\n")}\n-----END CERTIFICATE-----\n`;
writeFileSync(certPath, pem, { mode: 0o644 });
writeFileSync(keyPath, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
console.log("Mail catcher certificate written.");
