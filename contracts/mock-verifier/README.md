# wb_mock_verifier: a Pyth Lazer verifier stand-in for synthetic mode

Pyth's terms do not allow us to publish Pyth signed payloads. The demo's **synthetic mode** therefore signs its own messages, in Pyth's exact `leEcdsa` format, with a public **test key**. Weekend Bell is then pointed at this contract instead of Pyth's verifier.

`weekend_bell` needs no change: it calls `verify_update(Bytes) -> Bytes` on whatever `pyth` address it was deployed with, or the address set with `set_verifier`.

| | |
|---|---|
| Wasm | `dist/wb_mock_verifier.wasm`, sha256 in `dist/wb_mock_verifier.wasm.sha256` (`857207a5cce2824b33c165e48f0e3ebbda1b12e125bab4261de8c459d8d23de3`) |
| Constructor | `__constructor(signer: BytesN<33>)`: the compressed secp256k1 public key to trust |
| Verify | `verify_update(data: Bytes) -> Result<Bytes, Error>`: returns the inner payload |
| View | `signer() -> BytesN<33>` |

The contract matches Pyth's Stellar verifier (`pyth-network/pyth-lazer-public`, `contracts/stellar/contracts/pyth-lazer-stellar/src/verify.rs`) in three ways:
- it accepts the same envelope;
- it hashes with **keccak256 over the payload only**;
- it recovers the signer with `secp256k1_recover` and compares the 33-byte compressed key.

Unlike Pyth's verifier, it trusts a single signer and has no signer expiry.

## Deploy (testnet)
```sh
stellar contract deploy --wasm contracts/mock-verifier/dist/wb_mock_verifier.wasm \
  --source wb-admin --network testnet -- \
  --signer 0324653eac434488002cc06bbfb7f10fe18991e35f9fe4302dbea6d2353dc0ab1c
```
Then do one of:
- deploy a separate `weekend_bell` with `--pyth <mock id>`;
- call `set_verifier --pyth <mock id>` as admin. This switches **all** markets of that contract, so do not do it on the official deployment.

## Byte layout

**Envelope** (`leEcdsa`). It is exactly what Pyth's API returns in `.leEcdsa.data`.

| offset | size | field |
|---|---|---|
| 0 | 4 | magic `e4 bd 47 4d` (LE u32 1296547300) |
| 4 | 32 | signature `r`, big-endian |
| 36 | 32 | signature `s`, big-endian, **low-s** (s ≤ n/2; the Soroban host rejects high-s) |
| 68 | 1 | recovery id, 0..=3 (0 or 1 in practice) |
| 69 | 2 | payload length N, LE u16 |
| 71 | N | payload |

- **Hash:** `keccak256(payload)`, where `payload` is bytes 71.. only, not the header. This is Ethereum's Keccak-256, not NIST SHA3-256.
- **Signature:** ECDSA over secp256k1 on that 32-byte hash, used as the prehash with no further hashing. It is RFC 6979 deterministic, so Rust (k256) and JS (`@noble/curves`) produce identical bytes.

**Payload.** All integers are little-endian.

| size | field |
|---|---|
| 4 | magic `75 d3 c7 93` |
| 8 | timestamp, µs since the epoch (u64) |
| 1 | channel: 1 real_time, 2 fixed_rate@50ms, **3 fixed_rate@200ms** (required by Weekend Bell), 4 fixed_rate@1000ms |
| 1 | number of feeds |

Then, for each feed:

| size | field |
|---|---|
| 4 | feed id (u32): TSLA 1435, QQQ 1363, VOO 1472 |
| 1 | number of properties |
| … | properties, each a 1-byte id followed by its value |

The properties, written in this order by our signer (the same order Pyth uses for our request):

| id | property | value |
|---|---|---|
| 0 | price | i64. **0 = absent**, which a settlement rejects |
| 1 | bestBidPrice | i64. We write price − 5, or 0 when there is no price |
| 2 | bestAskPrice | i64. We write price + 5, or 0 when there is no price |
| 4 | exponent | i16. Weekend Bell accepts −18..=0 |
| 3 | publisherCount | u16. Settlement needs at least `min_publishers` (default 3) |
| 9 | marketSession | u16: **0 regular**, 1 pre-market, 2 post-market, 3 overnight, 4 closed |
| 12 | feedUpdateTimestamp | u8 flag, then u64 if the flag is 1. We write `00` (absent) |
| 5 | confidence | i64. We write 1000, or 0 when there is no price |

The other ids Weekend Bell's parser accepts:
- 6 fundingRate, 7 fundingTimestamp and 8 fundingRateInterval: each a flag followed by a u64.
- 10 emaPrice and 11 emaConfidence: each an i64.
- 13 updateMarketSession: a flag followed by a u16.

**Weekend Bell settlement rules,** which the keeper must meet:
- the timestamp equals the market's `open_ts_us` exactly (Mon 09:30:00.000 ET; 14:30 UTC in winter, 13:30 UTC in summer);
- channel 3;
- the feed id matches;
- session 0;
- publishers ≥ `min_publishers`;
- price > 0.

The reference message used by `create_market` follows the same rules at `ref_ts_us` (Fri 15:59:59.800 ET), with no publisher floor. Both timestamps must be multiples of 200,000 µs.

## Signing from TypeScript
`js/sign.mjs` is ready to use. Its only dependencies are `@noble/curves@2` and `@noble/hashes@2`.

Node resolves those packages from the importing file's own folder, and `contracts/` has no `node_modules`. So **copy** `js/sign.mjs`, and `js/vector.test.mjs` if you want the check, into `keeper/src/`; the keeper's package.json already lists both noble packages. Then run `node keeper/src/vector.test.mjs`, which should print `test vector OK`.
```js
import { signedMessage, publicKey, toHex } from './sign.mjs';
const signer = toHex(publicKey());                       // constructor arg for the mock verifier
const open = signedMessage({ timestampUs: 1797258600000000n, feedId: 1435,
  price: 40000000n, exponent: -5, publishers: 10, session: 0 });   // Uint8Array, pass as Bytes
```

The core of it, if you would rather inline it:
```js
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
const hash = keccak_256(payload);
const rec = secp256k1.sign(hash, secret, { prehash: false, format: 'recovered' }); // [recid, r(32), s(32)], low-s
const envelope = concat(e4bd474d, rec.slice(1, 65), rec.slice(0, 1), u16le(payload.length), payload);
```
- `prehash: false` is essential. Without it noble hashes the 32-byte hash again with sha256.
- noble's `'recovered'` format puts the recovery byte **first**. Pyth puts it **after** r‖s.

## Test vector
This vector is checked by both `cargo test -p wb_mock_verifier` (`matches_published_vector`) and `node js/vector.test.mjs`.

| item | value |
|---|---|
| secret key | `4242424242424242424242424242424242424242424242424242424242424242` (32 × 0x42; **public test key, never use for anything real**) |
| public key (compressed) | `0324653eac434488002cc06bbfb7f10fe18991e35f9fe4302dbea6d2353dc0ab1c` |
| payload fields | ts 1797258600000000 (Mon 14 Dec 2026 09:30 ET), channel 3, feed 1435, price 40000000, exponent −5, publishers 10, session 0 (synthetic price) |
| payload (66 bytes) | `75d3c793002a6ce09862060003019b0500000800005a62020000000001fb5962020000000002055a62020000000004fbff030a000900000c0005e803000000000000` |
| signed envelope (137 bytes) | `e4bd474d3983cf90d2532edef5ed99aca903b71155445bf417d97940376c0a1222a898555b945947ff10d6475e2db0959af3eef1e542c8f7c71bc4e6858116bff86111e801420075d3c793002a6ce09862060003019b0500000800005a62020000000001fb5962020000000002055a62020000000004fbff030a000900000c0005e803000000000000` |

Reading the envelope:
- `e4bd474d` is the magic.
- The next 64 bytes are r‖s.
- Then `01` is the recovery id, and `4200` is the length (66).
- The payload follows.

## Errors
The numbers match Pyth's `ContractError`.

| code | name |
|---|---|
| 3 | InvalidMagic |
| 4 | TruncatedData (shorter than 71 bytes) |
| 5 | InvalidPayloadLength (the length field does not match the data) |
| 6 | SignerNotTrusted (bad signature, tampered payload, or another key) |
| 13 | InvalidRecoveryId (greater than 3) |

Weekend Bell reports any verifier failure as its own `BadPayload` (#4).

## Rust side
- `contracts/pyth-sign` (crate `wb_pyth_sign`) is the host-side builder and signer, the Rust twin of `js/sign.mjs`.
- `weekend_bell`'s tests use it to run every settlement scenario on synthetic messages when the private `fixtures/pyth/` archive is absent. That is the case on a fresh clone, or when you set `WB_SYNTHETIC=1`.

## Testnet check
A throwaway instance, `CDKSVYVB3AH64GXX7GN53YPY4I7ME6KTKRK7SVKDD533GJ5OVDCOTGVQ`, was deployed from `dist/wb_mock_verifier.wasm` with the test signer.
- Simulating `verify_update` with the test-vector envelope returned the payload.
- The same envelope with one byte flipped returned `Error(Contract, #6)`.
