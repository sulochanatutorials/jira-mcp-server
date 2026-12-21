# Stack Console Jira MCP Server

Local MCP stdio server for Jira Cloud REST API v3.

## Features
- Create Story, Task, Bug and other standard Jira issues.
- Create actual Jira subtasks by resolving the project issue type with subtask=true.
- Exact-summary duplicate checks before creation.
- Search issues using JQL; read issues; list project issue types.
- Supports descriptions, priority, labels, parent and assignee account ID.
- Credentials are environment variables, never hardcoded.

## Setup
1. Use a fresh Atlassian API token. Revoke any token previously pasted into chat.
2. Copy .env.example to .env and set base URL, Jira email, token and project key.
3. Run npm install.
4. Start with npm start (the process waits for MCP stdio input; Ctrl+C stops it).

## MCP client config
{
  "mcpServers": {
    "stack-console-jira": {
      "command": "node",
      "args": ["/home/stackconsole/jira-mcp-server/src/index.js"],
      "env": {
        "ATLASSIAN_BASE_URL": "https://stackconsole.atlassian.net",
        "ATLASSIAN_EMAIL": "your Jira email",
        "ATLASSIAN_API_TOKEN": "YOUR_NEW_TOKEN",
        "JIRA_DEFAULT_PROJECT": "SCV3"
      }
    }
  }
}

## Tools
- jira_list_project_issue_types
- jira_search_issues
- jira_get_issue
- jira_create_issue
- jira_create_subtask

Standard issue creation accepts issueTypeName or issueTypeId. Pass parentKey for an issue under an Epic. Subtask creation uses jira_create_subtask and automatically resolves the true subtask type. Set allowDuplicate=true only when a duplicate is intentional.

The server does not delete issues or update existing issues.
