#!/usr/bin/env bash
# Deploys a Blend v2 lending pool on testnet whose oracle is Weekend Guard v2, then
# supplies, borrows and reads positions. This is the sequence that produced the ids
# and transactions in ../deployment.v2.testnet.json (section "blend").
#
# Blend code: the pool, pool factory, backstop and emitter are deployed from the Wasm
# hashes Blend uploaded to testnet (blend-capital/blend-utils testnet.contracts.json);
# the BLND:USDC LP is made with Blend's testnet comet factory. Nothing here is our
# code except the oracle. We run our own backstop because a new pool on Blend's
# shared testnet backstop needs about 168k BLND + 12.5k USDC of LP to activate.
#
# Usage: STELLAR_CLI=stellar GUARD=<guard v2 id> ./blend-pool.sh
# Needs: identities ADMIN (pool admin, BLND issuer), WHALE, LENDER, BORROWER (all
# fresh friendbot accounts), STOCKS (the wbTSLA issuer, see setup-test-stocks.sh).
# Testnet only. Test tokens only.
set -euo pipefail

S="${STELLAR_CLI:-stellar}"
NET=(--network testnet)
ADMIN="${ADMIN:-wb-blend-spike}"
WHALE="${WHALE:-wb-blend-whale}"
LENDER="${LENDER:-wb-blend-lender}"
BORROWER="${BORROWER:-wb-blend-borrower}"
STOCKS="${STOCKS:-wb-stocks}"
GUARD="${GUARD:?set GUARD to the Weekend Guard v2 contract id}"

USDC=CD4KG7GW5FOMMHOLHCO5XQ7FLAXQ36EPYHQXKS23HG5CTHPOGXLW4LSS # Weekend Bell test USDC
USDC_LINE=USDC:GBM42LKQIZN2TOWOM2C4FBU62GKDJAWIKMLOYQ6HVVMPUNUED6HYXFBU
FAUCET=CAKVSSSXMTLII76A5T2Z42AHCG2M5XGHA3UKLFLVXAHXO7EFO4DNQJEM # 1,000 test USDC per drip
TSLA=CBBOWUGDCU3QNFX65RONMVMMRFJXOPNORUVI7CHLQ5MSBN67CVYBOGYG
TSLA_LINE=wbTSLA:GBP6PEVCLJNYFILQYELNXPSFC3PQJBWYIHXOGZL23YQCZKW4OU7AQNMW
COMET_FACTORY=CDX2TKELFKHP2MWISDCXWWZ73CL7F57GHYRJAWJWNOTLNJNNM7XLT4JY
POOL_HASH=a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e
FACTORY_HASH=31328050548831f63d2b72e37bcfd0bb7371b7907135755dbe09ed434d755ca9
BACKSTOP_HASH=c1f4502a757e25c611f5a159bc1ab0eef64085adac6c68123dca66e87faffbc2
EMITTER_HASH=438a5528cff17ede6fe515f095c43c5f15727af17d006971485e52462e7e7b89

inv() { local src=$1 id=$2; shift 2; "$S" contract invoke --id "$id" --source-account "$src" "${NET[@]}" -- "$@"; }
addr() { "$S" keys address "$1"; }
salt() { openssl rand -hex 32; }
A=$(addr "$ADMIN"); W=$(addr "$WHALE"); L=$(addr "$LENDER"); B=$(addr "$BORROWER")

# 1. Test BLND (issued by the admin, for this backstop only), trustlines, test tokens.
"$S" contract asset deploy --asset "BLND:$A" --source-account "$ADMIN" "${NET[@]}" || true
BLND=$("$S" contract id asset --asset "BLND:$A" "${NET[@]}")
"$S" tx new change-trust --source-account "$WHALE" "${NET[@]}" --line "BLND:$A"
for k in "$WHALE" "$LENDER" "$BORROWER"; do "$S" tx new change-trust --source-account "$k" "${NET[@]}" --line "$USDC_LINE"; done
"$S" tx new change-trust --source-account "$BORROWER" "${NET[@]}" --line "$TSLA_LINE"
inv "$ADMIN" "$BLND" mint --to "$W" --amount 20000000000000          # 2,000,000 BLND
inv "$WHALE" "$FAUCET" drip --to "$W"
inv "$LENDER" "$FAUCET" drip --to "$L"
inv "$STOCKS" "$TSLA" mint --to "$B" --amount 100000000              # 10 wbTSLA

# 2. 80/20 BLND:USDC comet LP (Blend's comet factory). 2M BLND and 50 USDC clear the
#    activation threshold blnd^4 * usdc >= 1e25 (whole tokens) by a wide margin.
COMET=$(inv "$WHALE" "$COMET_FACTORY" new_c_pool --salt "$(salt)" --controller "$W" \
  --tokens "[\"$BLND\",\"$USDC\"]" --weights '["8000000","2000000"]' \
  --balances '["20000000000000","500000000"]' --swap_fee 30000 | tr -d '"')

# 3. Emitter, pool factory and backstop (the backstop address is fixed by its salt,
#    because the emitter and the factory need it before it exists).
BSALT=$(salt)
BACKSTOP=$("$S" contract id wasm --salt "$BSALT" --source-account "$ADMIN" "${NET[@]}")
EMITTER=$("$S" contract deploy --wasm-hash "$EMITTER_HASH" --source-account "$ADMIN" "${NET[@]}")
inv "$ADMIN" "$EMITTER" initialize --blnd_token "$BLND" --backstop "$BACKSTOP" --backstop_token "$COMET"
FACTORY=$("$S" contract deploy --wasm-hash "$FACTORY_HASH" --source-account "$ADMIN" "${NET[@]}" -- \
  --pool_init_meta "{\"backstop\":\"$BACKSTOP\",\"blnd_id\":\"$BLND\",\"pool_hash\":\"$POOL_HASH\"}")
"$S" contract deploy --wasm-hash "$BACKSTOP_HASH" --salt "$BSALT" --source-account "$ADMIN" "${NET[@]}" -- \
  --backstop_token "$COMET" --emitter "$EMITTER" --blnd_token "$BLND" --usdc_token "$USDC" \
  --pool_factory "$FACTORY" --drop_list '[]'

# 4. The pool, priced by Weekend Guard v2. Reserves are set at once while the pool is
#    in setup (status 6); later changes have Blend's 7-day timelock.
POOL=$(inv "$ADMIN" "$FACTORY" deploy --admin "$A" --name WeekendGuard --salt "$(salt)" --oracle "$GUARD" \
  --backstop_take_rate 1000000 --max_positions 4 --min_collateral 0 | tr -d '"')
TCFG='{"index":0,"decimals":7,"c_factor":5000000,"l_factor":7000000,"util":5000000,"max_util":9000000,"r_base":10000,"r_one":500000,"r_two":2000000,"r_three":10000000,"reactivity":100,"supply_cap":"100000000000","enabled":true}'
UCFG='{"index":1,"decimals":7,"c_factor":9500000,"l_factor":9500000,"util":7000000,"max_util":9500000,"r_base":5000,"r_one":300000,"r_two":1000000,"r_three":10000000,"reactivity":20,"supply_cap":"170141183460469231731687303715884105727","enabled":true}'
inv "$ADMIN" "$POOL" queue_set_reserve --asset "$TSLA" --metadata "$TCFG"
inv "$ADMIN" "$POOL" set_reserve --asset "$TSLA"
inv "$ADMIN" "$POOL" queue_set_reserve --asset "$USDC" --metadata "$UCFG"
inv "$ADMIN" "$POOL" set_reserve --asset "$USDC"

# 5. Activate: all LP into the pool's backstop, then status 0 (admin active).
LP=$(inv "$WHALE" "$COMET" balance --id "$W" | tr -d '"')
inv "$WHALE" "$BACKSTOP" deposit --from "$W" --pool_address "$POOL" --amount "$LP"
inv "$ADMIN" "$POOL" set_status --pool_status 0

# 6. Lend, borrow, read. Request types: 0 supply, 2 supply collateral, 4 borrow.
inv "$LENDER" "$POOL" submit --from "$L" --spender "$L" --to "$L" \
  --requests "[{\"address\":\"$USDC\",\"amount\":\"10000000000\",\"request_type\":0}]"
inv "$BORROWER" "$POOL" submit --from "$B" --spender "$B" --to "$B" \
  --requests "[{\"address\":\"$TSLA\",\"amount\":\"100000000\",\"request_type\":2},{\"address\":\"$USDC\",\"amount\":\"5000000000\",\"request_type\":4}]"
inv "$BORROWER" "$POOL" get_positions --address "$B"
echo "pool $POOL backstop $BACKSTOP factory $FACTORY emitter $EMITTER comet $COMET blnd $BLND"
