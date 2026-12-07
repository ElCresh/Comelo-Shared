# Comelo-Shared

Assets and contracts shared by [Comelo-Web](https://github.com/ElCresh/Comelo-Web) and
[Comelo-App](https://github.com/ElCresh/Comelo-App).

## Contents

- `api/openapi.yaml`: the API contract. The web application implements it and the mobile app
  generates its client from it.
- Style values, fonts, textures and SVG shapes used by both clients.

The web project consumes this repository as an npm dependency from git, the mobile app as a
pub dependency from git.

## Shape map and barcode fixtures

- `data/packaging-shapes.json`: maps Open Food Facts packaging shape tags and product category
  tags to one of the shapes in `assets/shapes`. Resolution order: the user's choice, the first
  mapped `packagings[].shape`, the product categories from the most to the least specific, then
  `generic`. A reference implementation lives in `tools/packaging-shapes.test.mjs`.
- `api/fixtures/barcodes.json`: barcode normalization and restricted-code cases that both
  clients and the server must reproduce.
- `tools/off-sample.mjs <out.json>`: downloads a small sample from Open Food Facts and writes
  frequency statistics used to maintain the shape map (one request every 6 seconds).

## Sync fixtures

`api/fixtures/sync/` describes how the server applies the operations of
`POST /households/{householdId}/sync`. Each `NN-<name>.json` file is one scenario, valid against
`api/fixtures/sync/fixture.schema.json` (JSON Schema 2020-12, which refers to the entity schemas
of `api/openapi.yaml` with relative refs):

- `description`: the scenario in one sentence.
- `initial`: the household state before the first request.
- `requests`: applied in order. Each has `device` (a label), `received_at` (the server time of
  the request, which becomes `created_at` of the items it creates), `operations` and
  `expected_results` (one `OperationResult` per operation, in the same order). Like a sync
  request, `operations` are checked only as `OperationEnvelope`, so a scenario can include an
  operation rejected with `invalid_data` or `unsupported_operation`; every other operation
  matches `Operation`.
- `expected`: the household state after the last request.

The state is `{ places, deleted_places, products, items, product_aliases,
applied_operation_ids, other_household_ids }`:

- `places` are the places that are not deleted, `deleted_places` the deleted ones;
- `items` include closed items (`closed: true`);
- `applied_operation_ids` are the operations recorded for the household (applied, reduced or
  rejected; a duplicate is not recorded again);
- `other_household_ids` are entity and operation ids already used by another household: ids are
  global, so creating one of them, or sending an operation with one of them, is `id_conflict`.

Arrays are compared regardless of order. Cursors and sequence numbers are not part of the
fixtures. A product with a null `shape` and a `resolved_shape` other than `generic` is read as
having that shape from Open Food Facts.

Comelo-Web (PHP) must pass every fixture: load `initial`, send each request and compare the
results and the final state. Comelo-App (Dart) must pass them as well, with the same rules it
applies to its local copy. `tools/sync-reference.mjs` is a reference implementation used only by
`tools/sync-fixtures.test.mjs` to keep the fixtures consistent; it is not a library to depend on.

## Regenerating the style values

```bash
npm install
npm run build
```

## Regenerating the textures

The textures in `assets/textures` are processed from CC0 sources listed in `assets/CREDITS.md`.
Download the 1K JPG zip of each asset from [ambientCG](https://ambientcg.com/), unzip each into
its own folder named after the asset id (for example `<source-dir>/Wood092/`), then run:

```bash
npm install
node tools/textures.mjs <source-dir>
```

The script crops, tiles, desaturates, lowers the contrast and exports WebP files under 60 KB.

## License

Copyright the Comelo contributors. Licensed under the [GNU Affero General Public License v3.0 only](LICENSE).
Contributions are accepted under the [Comelo CLA](CLA.md); see [CONTRIBUTING.md](CONTRIBUTING.md).
Third-party fonts (SIL OFL 1.1) and textures (CC0) keep their own licenses, listed in
[assets/CREDITS.md](assets/CREDITS.md).
