<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## MilesWeb Production Deployment (GitHub Actions on `main`)

Whenever the user asks to **"push to live"** or **"deploy"**, stage, commit, and push directly to `origin main`:

```powershell
git add -A
git commit -m "<concise summary>"
git push origin main
```

Pushing to `main` automatically triggers [.github/workflows/deploy.yml](.github/workflows/deploy.yml), which:
1. Sets up Node.js `20.20.2`, runs `npm ci` and `npm run build`, and verifies `.next/BUILD_ID`, `.next/server`, and `.next/static`.
2. Archives `.next` into `next-build.tar.gz` and uploads it via SCP to `officeba1@officebazzar.com:~/Office-Bazzar-Website/` (never touching server `.env`, `.env.local`, or `node_modules`).
3. Extracts `.next` via SSH, prints `du -sh .next` and `cat .next/BUILD_ID`, triggers a graceful restart on port 3000, and checks `https://www.officebazzar.com`.

*(For manual local fallback if needed, `powershell -ExecutionPolicy Bypass -File .\deploy.ps1` also remains available locally and is gitignored.)*
