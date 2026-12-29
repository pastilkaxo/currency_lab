// Сводка тестов для страницы запуска GitHub Actions (spec 005).
// Читает JUnit-отчёт node:test и пишет Markdown в $GITHUB_STEP_SUMMARY (локально — в stdout).
// Использование: node scripts/ci-summary.mjs [reports/junit.xml]
import { readFileSync, appendFileSync, existsSync } from 'node:fs';

const file = process.argv[2] ?? 'reports/junit.xml';
const out = (md) => (process.env.GITHUB_STEP_SUMMARY ? appendFileSync(process.env.GITHUB_STEP_SUMMARY, md) : process.stdout.write(md));

if (!existsSync(file)) {
  out(`### ❌ Тесты\n\nОтчёт \`${file}\` не найден: тесты не запустились.\n`);
  process.exit(0);
}

const xml = readFileSync(file, 'utf8');
const decode = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const attr = (tag, name) => decode(tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1] ?? '');

// Листовые testcase: самозакрывающиеся или с вложенным <failure>/<skipped>.
const cases = [...xml.matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)].map((m) => ({
  name: attr(m[1], 'name'),
  file: attr(m[1], 'file') || attr(m[1], 'classname'),
  time: Number(attr(m[1], 'time')) || 0,
  failed: /<failure\b/.test(m[3] ?? ''),
  skipped: /<skipped\b/.test(m[3] ?? ''),
  message: decode((m[3] ?? '').match(/<failure\b[^>]*message="([^"]*)"/)?.[1] ?? ''),
}));

const failed = cases.filter((c) => c.failed);
const skipped = cases.filter((c) => c.skipped);
const passed = cases.length - failed.length - skipped.length;
const seconds = cases.reduce((s, c) => s + c.time, 0).toFixed(2);

let md = `### ${failed.length ? '❌' : '✅'} Тесты сервера\n\n`;
md += '| Всего | Прошло | Упало | Пропущено | Время, с |\n|---:|---:|---:|---:|---:|\n';
md += `| ${cases.length} | ${passed} | ${failed.length} | ${skipped.length} | ${seconds} |\n\n`;
if (failed.length) {
  md += '**Упавшие тесты:**\n\n';
  for (const c of failed) md += `- \`${c.name}\`${c.message ? ` — ${c.message.replace(/\s+/g, ' ').trim().slice(0, 200)}` : ''}\n`;
  md += '\n';
}
out(md);
