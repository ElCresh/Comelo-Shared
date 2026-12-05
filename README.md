# Entro-Shared

Assets and contracts shared by [Entro-Web](https://github.com/ElCresh/Entro-Web) and
[Entro-App](https://github.com/ElCresh/Entro-App).

## Contents

- `api/openapi.yaml`: the API contract. The web application implements it and the mobile app
  generates its client from it.
- Style values, fonts, textures and SVG shapes used by both clients.

The web project consumes this repository as an npm dependency from git, the mobile app as a
pub dependency from git.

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

Copyright the Entro contributors. Licensed under the [GNU Affero General Public License v3.0 only](LICENSE).
Contributions are accepted under the [Entro CLA](CLA.md); see [CONTRIBUTING.md](CONTRIBUTING.md).
Third-party fonts (SIL OFL 1.1) and textures (CC0) keep their own licenses, listed in
[assets/CREDITS.md](assets/CREDITS.md).
