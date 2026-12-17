// node js/vector.test.mjs  (from a folder where @noble/curves@2 and @noble/hashes@2 resolve)
import assert from 'node:assert/strict';
import { encodePayload, signEnvelope, publicKey, toHex } from './sign.mjs';

const payload = encodePayload(1797258600000000n, 3, [{ feedId: 1435, price: 40000000n, exponent: -5, publishers: 10, session: 0 }]);
assert.equal(toHex(publicKey()), '0324653eac434488002cc06bbfb7f10fe18991e35f9fe4302dbea6d2353dc0ab1c');
assert.equal(toHex(payload), '75d3c793002a6ce09862060003019b0500000800005a62020000000001fb5962020000000002055a62020000000004fbff030a000900000c0005e803000000000000');
assert.equal(toHex(signEnvelope(payload)), 'e4bd474d3983cf90d2532edef5ed99aca903b71155445bf417d97940376c0a1222a898555b945947ff10d6475e2db0959af3eef1e542c8f7c71bc4e6858116bff86111e801420075d3c793002a6ce09862060003019b0500000800005a62020000000001fb5962020000000002055a62020000000004fbff030a000900000c0005e803000000000000');
console.log('test vector OK');
