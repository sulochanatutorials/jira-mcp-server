#!/usr/bin/env node
import "dotenv/config";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const BASE_URL = (process.env.ATLASSIAN_BASE_URL || "").replace(/\/$/, "");
const EMAIL = process.env.ATLASSIAN_EMAIL || "";
const TOKEN = process.env.ATLASSIAN_API_TOKEN || "";
const DEFAULT_PROJECT = process.env.JIRA_DEFAULT_PROJECT || "SCV3";
if (!BASE_URL || !EMAIL || !TOKEN) {
  console.error("Missing ATLASSIAN_BASE_URL, ATLASSIAN_EMAIL, or ATLASSIAN_API_TOKEN.");
  process.exit(1);
}
const auth = Buffer.from(`${EMAIL}:${TOKEN}`).toString("base64");

async function jira(path, { method = "GET", body } = {}) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { Authorization: `Basic ${auth}`, Accept: "application/json", "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : {}; } catch { data = { raw }; }
  if (!response.ok) {
    const message = data?.errors ? JSON.stringify(data.errors) :
      data?.errorMessages?.join("; ") || data?.message || raw || response.statusText;
    throw new Error(`Jira API ${response.status}: ${message}`);
  }
  return data;
}
function adf(value) {
  return { type: "doc", version: 1, content: String(value || "").split(/\n\n+/).filter(Boolean).map(p => ({
    type: "paragraph", content: [{ type: "text", text: p }]
  })) };
}
async function projectInfo(projectKey) {
  return jira(`/rest/api/3/project/${encodeURIComponent(projectKey)}`);
}
async function findExactSummary(projectKey, summary) {
  const safe = summary.replace(/["\\]/g, " ");
  const result = await jira("/rest/api/3/search", { method: "POST", body: {
    jql: `project = "${projectKey}" AND summary ~ "${safe}" ORDER BY created DESC`,
    maxResults: 50, fields: ["summary", "issuetype", "status", "parent"]
  }});
  return (result.issues || []).filter(i => i.fields?.summary === summary);
}
function fields(input, issueType, projectKey) {
  const f = { project: { key: projectKey }, issuetype: issueType, summary: input.summary, description: adf(input.description) };
  if (input.priority) f.priority = { name: input.priority };
  if (input.assigneeAccountId) f.assignee = { accountId: input.assigneeAccountId };
  if (input.labels?.length) f.labels = input.labels;
  if (input.parentKey) f.parent = { key: input.parentKey };
  return f;
}
const server = new McpServer({ name: "stack-console-jira", version: "1.0.0" });

server.tool("jira_list_project_issue_types", "List issue types for a Jira project and identify the actual subtask type.", {
  projectKey: z.string().default(DEFAULT_PROJECT)
}, async ({ projectKey }) => {
  const p = await projectInfo(projectKey);
  const types = await jira(`/rest/api/3/issuetype/project?projectId=${encodeURIComponent(p.id)}`);
  return { content: [{ type: "text", text: JSON.stringify(types.map(t => ({ id: t.id, name: t.name, subtask: t.subtask })), null, 2) }] };
});

server.tool("jira_search_issues", "Search Jira issues using JQL.", {
  jql: z.string().min(1), maxResults: z.number().int().min(1).max(100).default(25)
}, async ({ jql, maxResults }) => {
  const r = await jira("/rest/api/3/search", { method: "POST", body: {
    jql, maxResults, fields: ["summary", "issuetype", "status", "assignee", "parent", "priority"]
  }});
  const issues = (r.issues || []).map(i => ({
    key: i.key, summary: i.fields.summary, issueType: i.fields.issuetype?.name,
    status: i.fields.status?.name, assignee: i.fields.assignee?.displayName || null,
    parent: i.fields.parent?.key || null, priority: i.fields.priority?.name || null
  }));
  return { content: [{ type: "text", text: JSON.stringify({ total: r.total, issues }, null, 2) }] };
});

server.tool("jira_get_issue", "Get a Jira issue by key.", {
  issueKey: z.string().min(2)
}, async ({ issueKey }) => {
  const i = await jira(`/rest/api/3/issue/${encodeURIComponent(issueKey)}?fields=summary,description,issuetype,status,assignee,parent,priority,labels,created,updated`);
  return { content: [{ type: "text", text: JSON.stringify({ key: i.key, id: i.id, fields: i.fields }, null, 2) }] };
});

server.tool("jira_create_issue", "Create a standard Jira issue. Checks exact summary first to avoid duplicates; allowDuplicate=true bypasses this guard.", {
  projectKey: z.string().default(DEFAULT_PROJECT),
  issueTypeName: z.string().default("Task"),
  issueTypeId: z.string().optional(),
  summary: z.string().min(3).max(255),
  description: z.string().default(""),
  priority: z.string().optional(),
  assigneeAccountId: z.string().optional(),
  parentKey: z.string().optional(),
  labels: z.array(z.string()).optional(),
  allowDuplicate: z.boolean().default(false)
}, async input => {
  const pkey = input.projectKey;
  const matches = await findExactSummary(pkey, input.summary);
  if (matches.length && !input.allowDuplicate) return { content: [{ type: "text", text: JSON.stringify({
    created: false, reason: "Exact summary already exists; no issue created.",
    matches: matches.map(i => ({ key: i.key, summary: i.fields.summary }))
  }, null, 2) }] };
  let type = input.issueTypeId ? { id: input.issueTypeId } : { name: input.issueTypeName };
  if (input.parentKey && !input.issueTypeId) {
    const p = await projectInfo(pkey);
    const types = await jira(`/rest/api/3/issuetype/project?projectId=${encodeURIComponent(p.id)}`);
    const st = types.find(t => t.subtask === true);
    if (!st) throw new Error("Project has no actual subtask issue type.");
    type = { id: st.id };
  }
  const created = await jira("/rest/api/3/issue", { method: "POST", body: { fields: fields(input, type, pkey) } });
  return { content: [{ type: "text", text: JSON.stringify({
    created: true, key: created.key, id: created.id, url: `${BASE_URL}/browse/${created.key}`
  }, null, 2) }] };
});

server.tool("jira_create_subtask", "Create a real subtask under a parent issue; resolves the actual issue type where subtask=true and checks duplicates under that parent.", {
  parentKey: z.string().min(2), summary: z.string().min(3).max(255),
  description: z.string().default(""), priority: z.string().optional(),
  assigneeAccountId: z.string().optional(), labels: z.array(z.string()).optional(),
  allowDuplicate: z.boolean().default(false)
}, async input => {
  const parent = await jira(`/rest/api/3/issue/${encodeURIComponent(input.parentKey)}?fields=project`);
  const pkey = parent.fields.project.key;
  const matches = (await findExactSummary(pkey, input.summary)).filter(i => i.fields.parent?.key === input.parentKey);
  if (matches.length && !input.allowDuplicate) return { content: [{ type: "text", text: JSON.stringify({
    created: false, reason: "Matching subtask already exists under this parent.", matches: matches.map(i => i.key)
  }, null, 2) }] };
  const p = await projectInfo(pkey);
  const types = await jira(`/rest/api/3/issuetype/project?projectId=${encodeURIComponent(p.id)}`);
  const st = types.find(t => t.subtask === true);
  if (!st) throw new Error("Project has no actual subtask issue type.");
  const created = await jira("/rest/api/3/issue", { method: "POST", body: {
    fields: fields({ ...input, parentKey: input.parentKey }, { id: st.id }, pkey)
  }});
  return { content: [{ type: "text", text: JSON.stringify({
    created: true, key: created.key, id: created.id, parentKey: input.parentKey,
    url: `${BASE_URL}/browse/${created.key}`
  }, null, 2) }] };
});

await server.connect(new StdioServerTransport());
