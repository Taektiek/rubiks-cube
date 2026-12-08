import fs from 'node:fs';
import path from 'node:path';

export function decodeXmlEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

export function parseLibraryCatalog(pcubesDir) {
  const libPath = path.join(pcubesDir, 'Library.xml');
  const raw = fs.readFileSync(libPath, 'utf8');
  const blocks = raw.matchAll(/<Puzzle>([\s\S]*?)<\/Puzzle>/g);

  const puzzles = [];
  const catMap = new Map();
  let id = 0;

  const extract = (block, tag) => {
    const m = block.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`));
    return m ? decodeXmlEntities(m[1].trim()) : '';
  };

  const seenFiles = new Set();

  for (const m of blocks) {
    const block = m[1];
    const file = extract(block, 'File').replace(/\\/g, '/');
    if (!file) continue;
    seenFiles.add(file);
    const name = extract(block, 'Name') || path.basename(file, '.xml');
    const menu = extract(block, 'Menu');
    const inventor = extract(block, 'Inventor');
    const cls = extract(block, 'Class') || 'TPuzzle';

    const parts = menu.split('\\').filter(Boolean);
    const group = parts[0] || 'Other';
    const category = parts[1] || 'General';
    const key = `${group} > ${category}`;

    const existing = catMap.get(key);
    if (existing) {
      existing.count++;
    } else {
      catMap.set(key, { key, group, category, count: 1 });
    }

    puzzles.push({ id: id++, name, menu, group, category, inventor, cls, file });
  }

  // Also scan Extra/ for the ~695 additional unindexed 3D XML puzzles!
  const extraDir = path.join(pcubesDir, 'Extra');
  if (fs.existsSync(extraDir)) {
    const walkExtra = (dir) => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          walkExtra(full);
          continue;
        }
        if (!ent.name.endsWith('.xml') || ent.name.startsWith('_') || ent.name.endsWith('~.xml')) {
          continue;
        }
        const rel = path.relative(pcubesDir, full).replace(/\\/g, '/');
        if (seenFiles.has(rel)) continue;

        let content = '';
        try {
          content = fs.readFileSync(full, 'utf8');
        } catch {
          continue;
        }
        // Only index genuine playable puzzle XMLs (must define Axes or LoadFrom with Figure)
        if (!/<Axes[\s>]/i.test(content) && !/<Figure[\s>]/i.test(content)) {
          continue;
        }

        const xmlName = extract(content, 'Name');
        const name = xmlName || path.basename(ent.name, '.xml');
        const inventor = extract(content, 'Inventor');
        const cls = extract(content, 'Class') || 'TPuzzle';
        const subParts = rel.split('/').slice(1, -1);
        const group = 'Extra 3D';
        const category =
          subParts.length >= 2
            ? `${subParts[0]} · ${subParts[1]}`
            : subParts[0] || 'Archive';
        const key = `${group} > ${category}`;

        const existing = catMap.get(key);
        if (existing) {
          existing.count++;
        } else {
          catMap.set(key, { key, group, category, count: 1 });
        }

        seenFiles.add(rel);
        puzzles.push({
          id: id++,
          name,
          menu: `${group}\\${category}\\${name}`,
          group,
          category,
          inventor,
          cls,
          file: rel,
        });
      }
    };
    walkExtra(extraDir);
  }

  const categories = Array.from(catMap.values()).sort((a, b) => {
    if (a.group !== b.group) return a.group.localeCompare(b.group);
    return b.count - a.count;
  });

  return { total: puzzles.length, categories, puzzles };
}
