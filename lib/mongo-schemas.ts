/**
 * Mongo / ops_docs collections. Every record has `id`.
 *
 * users        — operators (name, email, role)
 * projects     — chat projects
 * chats        — threads (title, owner, report, run_id)
 * messages     — user and assistant turns
 * questions    — user prompts
 * responses    — assistant cards
 * approvals    — pending / confirmed plans
 * history      — chat ↔ run links
 * reports      — investigation text per chat, and generated PDF files
 * emails       — approval mail queue
 * integrations — connector URLs (tokens stay in Key Vault / env)
 * templates    — notification copy per workflow
 * settings     — llm mode
 */
export type UserDoc = { id: string; email: string; name: string; role: "admin" | "member" };
export type ChatDoc = { id: string; project_id: string; owner_id: string; title: string; report?: string; run_id?: string };
export type MessageDoc = { id: string; chat_id: string; role: "user" | "assistant"; content: string; payload?: unknown };
export type ApprovalDoc = { id: string; status: "pending" | "confirmed" | "rejected"; related?: unknown };
export type TemplateDoc = { id: string; workflow: string; title: string; body: string };
export type IntegrationDoc = { id: "default"; jenkinsUrl?: string; prometheusUrl?: string };
