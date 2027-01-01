import { call, fsApi, join, permit } from "../lib/backend";
import { TEMPLATES, type TemplateId } from "../formats/templates";
import { emptyProject, newId, rootOf, serializeProject, titleFromFile } from "./model";
import { cleanName, nameProblem } from "./names";
import { projectReadme } from "./readme";

const MAX_TEMPLATE_SIZE = 32 * 1024 * 1024;

export interface TemplateZipFile {
  path: string;
  content: string;
}

export interface TemplatePackage {
  name: string;
  type: TemplateId;
  version: 1;
  order: string[];
  manifest: string;
  documents: { file: string; title: string; content: string }[];
}

/** Validate the archive's text files and resolve its manifest order. */
export function parseTemplateFiles(files: TemplateZipFile[]): TemplatePackage {
  const bad = (message: string): never => {
    throw new Error(`Unsupported or broken template: ${message}`);
  };
  if (!Array.isArray(files) || files.length === 0) bad("the ZIP contains no files.");
  const roots = new Set<string>();
  const indexed = new Map<string, TemplateZipFile>();
  let total = 0;
  for (const file of files) {
    if (!file || typeof file.path !== "string" || typeof file.content !== "string") bad("a file could not be read as text.");
    const path = file.path.replace(/\\/g, "/");
    const parts = path.split("/");
    if (
      path.startsWith("/") ||
      parts.length !== 2 ||
      parts.some((part) => !part || part === "." || part === ".." || part.includes(":"))
    ) bad(`unsafe or nested path "${file.path}".`);
    const [root, name] = parts;
    roots.add(root);
    if (!/\.md$|\.json$/i.test(name)) bad(`"${name}" is not a Markdown or JSON file.`);
    const key = path.toLowerCase();
    if (indexed.has(key)) bad(`duplicate path "${path}".`);
    indexed.set(key, { path, content: file.content });
    total += new TextEncoder().encode(file.content).length;
    if (total > MAX_TEMPLATE_SIZE) bad("the uncompressed files exceed the 32 MB limit.");
  }
  if (roots.size !== 1) bad("the ZIP must contain one top-level folder.");

  const root = [...roots][0];
  const manifestFile = indexed.get(`${root}/template.json`.toLowerCase());
  if (!manifestFile) throw new Error("Unsupported or broken template: template.json is missing from the top-level folder.");
  let manifest: unknown;
  try {
    manifest = JSON.parse(manifestFile.content);
  } catch {
    bad("template.json is not valid JSON.");
  }
  if (!manifest || typeof manifest !== "object") bad("template.json must be an object.");
  const m = manifest as Record<string, unknown>;
  const templateName = typeof m.name === "string" ? m.name.trim() : "";
  if (!templateName || templateName.length > 120) bad("name must be a non-empty string of at most 120 characters.");
  if (m.version !== 1) bad(`version ${String(m.version)} is not supported.`);
  if (typeof m.type !== "string" || !Object.hasOwn(TEMPLATES, m.type)) bad(`project type "${String(m.type)}" is not supported.`);
  if (!Array.isArray(m.order) || m.order.some((item) => typeof item !== "string")) bad("order must be a list of Markdown file names.");

  const markdown = files
    .map((file) => ({ file: file.path.split(/[\\/]/).pop()!, content: file.content }))
    .filter((file) => /\.md$/i.test(file.file));
  if (!markdown.length) bad("the template has no Markdown documents.");
  const available = new Map(markdown.map((doc) => [doc.file.toLowerCase(), doc]));
  const order = m.order as string[];
  if (order.length !== markdown.length || new Set(order.map((name) => name.toLowerCase())).size !== order.length) {
    bad("order must list every Markdown file exactly once.");
  }
  const documents = order.map((name) => {
    const doc = available.get(name.toLowerCase());
    if (!doc) throw new Error(`Unsupported or broken template: order refers to missing file "${name}".`);
    const file = doc.file;
    if (!/^\d+(?:[-_. ]|\.md$)/i.test(file)) bad(`"${file}" must have a numeric filename prefix.`);
    return { file, content: doc.content, title: titleFromFile(file) };
  });
  if (documents.some((doc) => !order.some((name) => name.toLowerCase() === doc.file.toLowerCase()))) {
    bad("order must list every Markdown file exactly once.");
  }
  return {
    name: templateName,
    type: m.type as TemplateId,
    version: 1,
    order,
    manifest: manifestFile.content,
    documents,
  };
}

export async function readTemplate(path: string): Promise<TemplatePackage> {
  const files = await call<TemplateZipFile[]>("import.template", { path });
  return parseTemplateFiles(files);
}

/** The name the "Project name" field starts with: the template's own, cleaned up if it cannot name a folder. */
export const suggestedName = (template: TemplatePackage) => cleanName(template.name, "Template");

/**
 * Create a native Many Write project called `name` without replacing any existing folder.
 * The template's own template.json is kept as it came.
 */
export async function createFromTemplate(location: string, template: TemplatePackage, name: string): Promise<string> {
  const title = name.trim();
  const problem = nameProblem(title);
  if (problem) throw new Error(problem);
  const type = template.type;
  const format = TEMPLATES[type];
  const root = join(location, title);
  const data = emptyProject(title, type, "", format.titlePageDefault);
  const manuscript = rootOf(data, "manuscript");
  const files = template.documents.map((doc) => {
    const id = newId();
    manuscript.children!.push({ id, kind: "doc", title: doc.title, file: doc.file });
    return { path: `manuscript/${doc.file}`, content: doc.content };
  });
  files.push({ path: "template.json", content: template.manifest.endsWith("\n") ? template.manifest : `${template.manifest}\n` });
  files.push({ path: "README.md", content: projectReadme(title, format) });
  files.push({ path: "project.json", content: serializeProject(data) });
  await permit("create", root);
  await fsApi.createProject(
    root,
    ["front-matter", "manuscript", "back-matter", "characters", "research", "archive", "notes"],
    files,
  );
  return root;
}
