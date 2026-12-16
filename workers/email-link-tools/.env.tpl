# 1Password secret references (workFlowers account) — safe to commit.
# Run with:  op run --account work-flowers.1password.com --env-file=.env.tpl -- <your command>

# Local runs only. When a Custom Agent calls the tool, the platform supplies a
# token scoped to the agent's permissions, so don't set this on the worker.
NOTION_API_TOKEN=op://Employee/notion-worker-automations/credential

# Set on the worker too: users.list for Internal Recipients. Agent tokens
# can't list users (403 "Workflow tokens cannot list users").
NOTION_USERS_TOKEN=op://Employee/notion-worker-automations/credential
