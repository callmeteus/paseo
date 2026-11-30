// eslint-disable-next-line paseo/no-sync-io -- Create Plan mapping fills a timeline item in one pass.
import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { PlanPathError, resolvePlanFile } from "../plan-files.js";

const CREATE_PLAN_TITLE = /^(?:create|update)\s+plan\b/i;
const PLAN_FILE_SUFFIX = /\.plan\.md$/i;
const MARKDOWN_FILE_SUFFIX = /\.md$/i;
const FILE_URL = /file:\/\/[^\s)]+/i;
const HTML_COMMENT = /^<!--[\s\S]*?-->\s*/;
const YAML_FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---\s*/;

export function isAcpCreatePlanTitle(title: string): boolean {
  return CREATE_PLAN_TITLE.test(title.trim());
}

export function isAcpCreatePlanTool(input: {
  title: string;
  textContent?: string;
  locationPath?: string;
}): boolean {
  if (isAcpCreatePlanTitle(input.title)) return true;
  if (input.locationPath && PLAN_FILE_SUFFIX.test(input.locationPath)) return true;
  if (input.textContent && PLAN_FILE_SUFFIX.test(input.textContent)) return true;
  return false;
}

export function acpCreatePlanFileName(title: string): string {
  const stripped = title
    .replace(CREATE_PLAN_TITLE, "")
    .replace(/^[:\s-]+/, "")
    .trim();
  const name = stripped.length > 0 ? stripped : "plan";
  return MARKDOWN_FILE_SUFFIX.test(name) ? name : `${name}.md`;
}

/** Writes a provider Create Plan into `$PASEO_HOME/plans/{workspaceId}` so the sidebar can open it. */
export async function persistAcpCreatePlan(input: {
  paseoHome: string;
  workspaceId: string;
  title: string;
  markdown: string;
}): Promise<{ absolutePath: string; title: string } | null> {
  let plan: ReturnType<typeof resolvePlanFile>;
  try {
    plan = resolvePlanFile({
      paseoHome: input.paseoHome,
      workspaceId: input.workspaceId,
      requestedPath: acpCreatePlanFileName(input.title),
    });
  } catch (error) {
    if (error instanceof PlanPathError) return null;
    throw error;
  }
  await mkdir(dirname(plan.absolutePath), { recursive: true });
  await writeFile(plan.absolutePath, `${input.markdown}\n`, "utf8");
  return { absolutePath: plan.absolutePath, title: plan.title };
}

export function extractAcpPlanMarkdown(input: {
  title: string;
  textContent?: string;
  locationPath?: string;
  rawInput?: Record<string, unknown> | null;
  diffNewText?: string;
}): string | null {
  const fromInput = readPlanString(input.rawInput, ["plan", "content", "markdown", "text"]);
  if (fromInput && looksLikePlanMarkdown(fromInput)) {
    return normalizePlanMarkdown(fromInput);
  }
  if (input.diffNewText && looksLikePlanMarkdown(input.diffNewText)) {
    return normalizePlanMarkdown(input.diffNewText);
  }
  const filePath = resolveAcpPlanFilePath(input);
  if (filePath) {
    const fromFile = readLocalPlanFile(filePath);
    if (fromFile) return normalizePlanMarkdown(fromFile);
  }
  if (fromInput) return normalizePlanMarkdown(fromInput);
  if (input.diffNewText) return normalizePlanMarkdown(input.diffNewText);
  if (input.textContent && looksLikePlanMarkdown(input.textContent)) {
    return normalizePlanMarkdown(input.textContent);
  }
  return null;
}

export function resolveAcpPlanFilePath(input: {
  textContent?: string;
  locationPath?: string;
}): string | null {
  if (input.locationPath && isPlanFilePath(input.locationPath)) {
    return input.locationPath;
  }
  const fromText = input.textContent ? parseFileUrlPath(input.textContent) : null;
  if (fromText && isPlanFilePath(fromText)) return fromText;
  return null;
}

function readPlanString(
  record: Record<string, unknown> | null | undefined,
  keys: string[],
): string | null {
  if (!record) return null;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) return value;
  }
  return null;
}

function looksLikePlanMarkdown(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0) return false;
  if (/^plan saved to\b/i.test(trimmed)) return false;
  return (
    trimmed.startsWith("#") ||
    trimmed.startsWith("---") ||
    trimmed.startsWith("<!--") ||
    /^#{1,6}\s/m.test(trimmed)
  );
}

function normalizePlanMarkdown(text: string): string {
  return text.replace(HTML_COMMENT, "").replace(YAML_FRONTMATTER, "").trim();
}

function parseFileUrlPath(text: string): string | null {
  const match = FILE_URL.exec(text);
  if (!match) return null;
  try {
    return fileURLToPath(match[0]);
  } catch {
    return null;
  }
}

function isPlanFilePath(filePath: string): boolean {
  return PLAN_FILE_SUFFIX.test(filePath) || MARKDOWN_FILE_SUFFIX.test(filePath);
}

function readLocalPlanFile(filePath: string): string | null {
  if (!existsSync(filePath)) return null;
  try {
    const contents = readFileSync(filePath, "utf8");
    return contents.trim().length > 0 ? contents : null;
  } catch {
    return null;
  }
}
