import { generateKeyPairSync, sign } from "node:crypto";

const tlv = (tag, ...parts) => {
  const body = Buffer.concat(parts);
  const size = body.length < 128 ? [body.length] : body.length < 256 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 255];
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
};
const seq = (...parts) => tlv(0x30, ...parts);
const oid = (hex) => tlv(0x06, Buffer.from(hex, "hex"));
const time = (date) => tlv(0x17, Buffer.from(`${date.toISOString().replace(/[-:T]|\.\d+/g, "").slice(2)}`));

/**
 * A throwaway self-signed certificate for `host` and 127.0.0.1, valid for a day, with its key, both PEM. For tests of
 * encrypted connections; made here so that no key is stored in the repository and no tool is needed on the machine.
 */
export function selfSignedCertificate(host = "localhost") {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const ecdsaSha256 = seq(oid("2a8648ce3d040302"));
  const name = seq(tlv(0x31, seq(oid("550403"), tlv(0x0c, Buffer.from("folio-test")))));
  const altNames = seq(tlv(0x82, Buffer.from(host)), tlv(0x87, Buffer.from([127, 0, 0, 1])));
  const basicConstraints = seq(tlv(0x01, Buffer.from([0xff])));
  const body = seq(
    tlv(0xa0, tlv(0x02, Buffer.from([2]))),
    tlv(0x02, Buffer.from([1])),
    ecdsaSha256,
    name,
    seq(time(new Date(Date.now() - 3_600_000)), time(new Date(Date.now() + 86_400_000))),
    name,
    publicKey.export({ type: "spki", format: "der" }),
    tlv(0xa3, seq(
      seq(oid("551d11"), tlv(0x04, altNames)),
      seq(oid("551d13"), tlv(0x01, Buffer.from([0xff])), tlv(0x04, basicConstraints)),
    )),
  );
  const certificate = seq(body, ecdsaSha256, tlv(0x03, Buffer.from([0]), sign("sha256", body, privateKey)));
  const pem = `-----BEGIN CERTIFICATE-----\n${certificate.toString("base64").match(/.{1,64}/g).join("\n")}\n-----END CERTIFICATE-----\n`;
  return { certificate: pem, key: privateKey.export({ type: "pkcs8", format: "pem" }) };
}
