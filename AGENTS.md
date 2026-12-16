<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## MilesWeb Production Deployment (mPanel Native GitHub Deploy on `main`)

Whenever the user asks to **"push to live"** or **"deploy"**, stage, commit, and push directly to `origin main`:

```powershell
git add -A
git commit -m "<concise summary>"
git push origin main
```

Pushing to `main` deploys via **MilesWeb mPanel native GitHub deploy**, which runs `npm run deploy:mpanel` (`scripts/mpanel-deploy.sh`) to safely sync `deploys/` into `~/Office-Bazzar-Website` (when separate), run `npm install --no-audit --no-fund --prefer-offline && NODE_OPTIONS="--max-old-space-size=896" npm run build`, verify `.next/BUILD_ID`, and trigger a graceful Port 3000 reload without touching server `.env`, `.env.local`, or deleting `node_modules`.
