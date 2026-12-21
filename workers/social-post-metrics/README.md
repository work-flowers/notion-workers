# social-post-metrics

A Notion custom block for the **Social Content** page layout. On each post page
it shows that post's impressions, engagement rate, reactions, comments and
shares, each against the median of the other published posts on the same
channel (with a percentile rank), plus clicks, click-through rate, profile
views, followers gained, reach, saves and sends where the post has them.

The numbers are the post's own Scheduled.so number properties; nothing is
synced. See `CLAUDE.md` for the details and the binding.

```shell
npm run check --workspace=notion-worker-social-post-metrics
npm test --workspace=notion-worker-social-post-metrics
npm run dev:block --workspace=notion-worker-social-post-metrics   # then open /?mock
./scripts/deploy.sh social-post-metrics                          # from the repo root
```
