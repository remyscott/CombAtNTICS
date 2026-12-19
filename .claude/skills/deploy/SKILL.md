---
name: deploy
description: "Push or deploy Combantics to the live site. Use when the owner asks to push, deploy or ship, or asks whether something is live."
---
# Push and deploy

Do the part that was asked for. "Push" stops after step 3; "deploy" is all of it. "All changes" includes other sessions' work; otherwise push what is committed and say what is still uncommitted.

1. **Gather.** `git status --short` and `git log --oneline CombAtNTICS/remake..remake`. For "all changes", commit what is left, but first check that no other session is still editing (files changed in the last few minutes, a suite that fails in code you did not write). If one is, ask before including its work.
2. **Check.** Run `npm test` on exactly what will be pushed. With uncommitted changes in the folder, run it in a temporary worktree of the commit. Do not push a failing suite. Before a deploy, see that `public/js/changelog.js` covers what players will notice.
3. **Push.** The remote is not called origin:

   ```bash
   git push CombAtNTICS remake
   ```

4. **Deploy.** A push does not deploy by itself. The hook URL is a secret, so call it without printing it:

   ```bash
   set -a && . ./.env.deploy && set +a && curl -s -o /dev/null -w "hook %{http_code}\n" -X POST "$RENDER_DEPLOY_HOOK"
   ```

5. **Confirm it is live.** Compare a browser file with the commit. Pick one that this deploy changes: if the live copy already matches before step 4, it proves nothing. It usually takes a minute or two:

   ```bash
   f=<path under public/>; want=$(git show remake:public/$f | sha1sum)
   for i in $(seq 1 30); do [ "$(curl -s https://combatntics.onrender.com/$f | sha1sum)" = "$want" ] && { echo live; break; }; sleep 10; done
   ```

   Files under `shared/` are served at `/shared/...`. If it is not live after five minutes, say so; the Render dashboard has the build log, and the owner has to look there.

A deploy restarts the server and ends the matches being played, so one deploy for several changes is better than several.
