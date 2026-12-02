# Agent 0 Brief — `contracts/`

## Files Owned
- `contracts/types.ts`
- `contracts/models.py`
- `contracts/fixtures/*.json`

## Rules
- Single Source of Truth for all JSON payloads exchanged between `services/engine` (Python) and `apps/web` / `apps/extension` (TypeScript).
- Wire format is strictly **camelCase** JSON.
- Every fixture in `contracts/fixtures/*.json` MUST validate cleanly in both `services/engine/tests/test_contract_parity.py` and `apps/web/tests/contractParity.test.ts`.
