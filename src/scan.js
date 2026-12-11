// Cheap, deterministic project scan (no LLM). It is handed to the model only
// when a top-level section is expanded, so the model can orient itself without
// reading files it does not need.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const IGNORED_DIRS = new Set([
  '.git', 'node_modules', 'build', 'dist', 'out', '.dart_tool', 'vendor', '.lazyspec', 'Pods',
  '.gradle', '.idea', '.vscode', 'target', '__pycache__', '.venv', 'venv', '.next', 'coverage', '.cache',
]);

const MANIFESTS = new Set([
  'package.json', 'pubspec.yaml', 'go.mod', 'Cargo.toml', 'pyproject.toml', 'requirements.txt', 'setup.py',
  'pom.xml', 'build.gradle', 'build.gradle.kts', 'Gemfile', 'composer.json', 'Package.swift', 'mix.exs',
  'deno.json', 'CMakeLists.txt', 'Makefile',
]);

export function listFiles(dir) {
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: dir,
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const files = out.toString('utf8').split('\0').filter(Boolean);
    if (files.length > 0) return files.filter(isKept);
  } catch {
    // Not a git repository: walk the tree instead.
  }
  return walk(dir);
}

function isKept(file) {
  return !file.split('/').some((seg) => IGNORED_DIRS.has(seg));
}

function walk(root, limit = 50000) {
  const files = [];
  const stack = [''];
  while (stack.length > 0 && files.length < limit) {
    const rel = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (IGNORED_DIRS.has(e.name)) continue;
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) stack.push(child);
      else if (e.isFile()) files.push(child);
    }
  }
  return files;
}

export function scanProject(dir, { maxTreeLines = 150, maxDepth = 3 } = {}) {
  const files = listFiles(dir);
  const name = path.basename(path.resolve(dir));

  const dirCounts = new Map();
  const extCounts = new Map();
  for (const f of files) {
    const parts = f.split('/');
    for (let d = 1; d < parts.length && d <= maxDepth; d++) {
      const key = parts.slice(0, d).join('/');
      dirCounts.set(key, (dirCounts.get(key) ?? 0) + 1);
    }
    const ext = path.extname(f).toLowerCase() || '(none)';
    extCounts.set(ext, (extCounts.get(ext) ?? 0) + 1);
  }

  // Fill the tree breadth-first so a big repo still shows all top-level dirs.
  const byDepth = [...dirCounts.keys()].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
  const chosen = byDepth.slice(0, maxTreeLines).sort();
  const tree = chosen.map((d) => `${'  '.repeat(d.split('/').length - 1)}${d.split('/').pop()}/ (${dirCounts.get(d)})`);
  const rootFiles = files.filter((f) => !f.includes('/')).sort();

  const manifests = files
    .filter((f) => MANIFESTS.has(path.basename(f)) && f.split('/').length <= maxDepth + 1)
    .slice(0, 40);

  const extensions = [...extCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([e, n]) => `${e} ${n}`)
    .join(', ');

  let readme = '';
  const readmeFile = rootFiles.find((f) => /^readme(\.|$)/i.test(f));
  if (readmeFile) {
    try {
      readme = fs.readFileSync(path.join(dir, readmeFile), 'utf8')
        .split('\n')
        .slice(0, 40)
        .map((l) => l.slice(0, 200))
        .join('\n');
    } catch {
      readme = '';
    }
  }

  const lines = [
    `Project directory: ${name}`,
    `Files: ${files.length}; by extension: ${extensions}`,
    `Root files: ${rootFiles.slice(0, 40).join(', ')}`,
    `Manifests: ${manifests.join(', ') || '(none found)'}`,
    `Directories (file counts, depth <= ${maxDepth}${dirCounts.size > chosen.length ? `, first ${chosen.length} of ${dirCounts.size}` : ''}):`,
    ...tree,
  ];
  if (readme) lines.push(`${readmeFile} (first lines):`, readme);
  return { name, fileCount: files.length, text: lines.join('\n') };
}
