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
