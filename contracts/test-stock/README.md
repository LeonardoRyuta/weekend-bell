# Test stocks (testnet only)

wbTSLA, wbQQQ and wbVOO are **valueless testnet stand-ins** for future tokenized shares (e.g. DTC-tokenized equities). They are plain Stellar Asset Contracts issued by a throwaway identity, so no custom contract is needed. Weekend Guard (`../weekend-guard`) prices them as `Asset::Stellar(token)` (the call a Blend pool makes).

| Code | SAC contract | Pyth feed |
|---|---|---|
| wbTSLA | `CBBOWUGDCU3QNFX65RONMVMMRFJXOPNORUVI7CHLQ5MSBN67CVYBOGYG` | 1435 (TSLA) |
| wbQQQ | `CBLHIELTISSFXXBH255DCUCJZELMU453ZGDF2XL4DES6AMLIRYYV35J5` | 1363 (QQQ) |
| wbVOO | `CB3SYRETVKHQPSNKDYKMVUTWPU3OWAYWNEA557YOIJVDOWCX3H2EFDA6` | 1472 (VOO) |

Issuer: `GBP6PEVCLJNYFILQYELNXPSFC3PQJBWYIHXOGZL23YQCZKW4OU7AQNMW`.

To recreate them with your own issuer, run `../weekend-guard/scripts/setup-test-stocks.sh`.
