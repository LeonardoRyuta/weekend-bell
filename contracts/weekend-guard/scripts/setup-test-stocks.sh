#!/usr/bin/env bash
# Issues the testnet stand-in stock tokens wbTSLA, wbQQQ and wbVOO as Stellar Asset
# Contracts (SACs) from a throwaway issuer identity, and gives a demo borrower a
# trustline and some wbTSLA.
#
# These are clearly labelled TEST tokens with no value, standing in for future
# tokenized shares (e.g. DTC-tokenized equities). Testnet only.
#
# Usage: STELLAR_CLI=stellar ./setup-test-stocks.sh
# Env:   ISSUER (default wb-stocks), BORROWER (default wb-borrower)
set -euo pipefail

S="${STELLAR_CLI:-stellar}"
NET=(--network testnet)
ISSUER="${ISSUER:-wb-stocks}"
BORROWER="${BORROWER:-wb-borrower}"

ensure_key() {
  if ! "$S" keys address "$1" >/dev/null 2>&1; then
    "$S" keys generate "$1" "${NET[@]}" --fund >/dev/null
  else
    "$S" keys fund "$1" "${NET[@]}" >/dev/null 2>&1 || true
  fi
}

ensure_key "$ISSUER"
ensure_key "$BORROWER"
ISSUER_G=$("$S" keys address "$ISSUER")
echo "issuer   $ISSUER_G"
echo "borrower $("$S" keys address "$BORROWER")"

for code in wbTSLA wbQQQ wbVOO; do
  asset="$code:$ISSUER_G"
  id=$("$S" contract id asset --asset "$asset" "${NET[@]}")
  if ! "$S" contract invoke --id "$id" "${NET[@]}" --source "$ISSUER" -- name >/dev/null 2>&1; then
    "$S" contract asset deploy --asset "$asset" "${NET[@]}" --source "$ISSUER" >/dev/null
  fi
  echo "$code $id"
done

# Borrower: trustline to wbTSLA and 10 wbTSLA.
"$S" tx new change-trust --source "$BORROWER" "${NET[@]}" --line "wbTSLA:$ISSUER_G" >/dev/null 2>&1 || true
TSLA_ID=$("$S" contract id asset --asset "wbTSLA:$ISSUER_G" "${NET[@]}")
"$S" contract invoke --id "$TSLA_ID" "${NET[@]}" --source "$ISSUER" -- \
  mint --to "$("$S" keys address "$BORROWER")" --amount 100000000 >/dev/null
echo "minted 10 wbTSLA to $BORROWER"
