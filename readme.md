```
┌─┐┌┬┐┌─┐┬ ┬┌─┐┌─┐┌┬┐
└─┐ │ ├┤ │││├─┘│ │ │
└─┘ ┴ └─┘└┴┘┴  └─┘ ┴
```

Stewpot is a project that consist of different packages for building systems
with Deno. UI, Web Feeds, Routing and Middleware is what there is so far, and
more is coming as it usually goes.

# Packages

- [@stewpot/cli](/cli/)
  [![JSR](https://jsr.io/badges/@stewpot/cli)](https://jsr.io/@stewpot/cli)
- [@stewpot/feeds](/feeds/)
  [![JSR](https://jsr.io/badges/@stewpot/feeds)](https://jsr.io/@stewpot/feeds)
- [@stewpot/reader](/reader/)
  [![JSR](https://jsr.io/badges/@stewpot/reader)](https://jsr.io/@stewpot/reader)
- [@stewpot/html](/html/)
  [![JSR](https://jsr.io/badges/@stewpot/html)](https://jsr.io/@stewpot/html)
- [@stewpot/manage](/manage/)
  [![JSR](https://jsr.io/badges/@stewpot/manage)](https://jsr.io/@stewpot/manage)
- [@stewpot/ui](/ui/)
  [![JSR](https://jsr.io/badges/@stewpot/ui)](https://jsr.io/@stewpot/ui)
- [@stewpot/middleware](/middleware/)
  [![JSR](https://jsr.io/badges/@stewpot/middleware)](https://jsr.io/@stewpot/middleware)
- [@stewpot/routes](/routes/)
  [![JSR](https://jsr.io/badges/@stewpot/routes)](https://jsr.io/@stewpot/routes)
- [@stewpot/html](/html/)
  [![JSR](https://jsr.io/badges/@stewpot/html)](https://jsr.io/@stewpot/html)

# Development

Reader and manage share design files through the `@stewpot/design` workspace
package in `assets/`. Installed apps may need network access to fetch these
assets. The shared tokens are also used independently by the reader's sandboxed
article stylesheet; app-specific styles remain in their packages.

Every package has a `test` task (`feeds` calls it `tests`). Run it from inside
the package directory:

```sh
cd middleware && deno task test
```

CI (`.github/workflows/ci.yml`) runs each package's tests, type-checks the
workspace with `deno check`, and runs `deno fmt --check`, `deno lint` and the
`doc:lint` tasks. All of them must pass before a push to `main` is published to
JSR.

---
