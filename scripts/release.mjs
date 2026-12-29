// Команда релиза (spec 005): npm run release -- patch|minor|major
// Проверяет репозиторий, гоняет тесты, создаёт коммит и тег vX.Y.Z и пушит их.
// Тег запускает пайплайн .github/workflows/deploy.yml: тесты → сборка → деплой → smoke → Release.
import { execSync } from 'node:child_process';

const TYPES = ['patch', 'minor', 'major'];
const type = process.argv[2];
const dryRun = process.argv.includes('--dry-run');

const run = (cmd, opts = {}) => execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();
const fail = (msg) => {
  console.error(`\n✖ ${msg}\n`);
  process.exit(1);
};

if (!TYPES.includes(type)) fail(`Укажите тип релиза: npm run release -- ${TYPES.join('|')}`);

if (run('git status --porcelain')) fail('Есть незакоммиченные изменения. Закоммитьте или уберите их перед релизом.');

const branch = run('git rev-parse --abbrev-ref HEAD');
if (branch !== 'master') fail(`Релиз выпускается только из ветки master, а сейчас вы на «${branch}».`);

console.log('→ Сверяю ветку с origin/master…');
run('git fetch origin master --tags');
const local = run('git rev-parse HEAD');
const remote = run('git rev-parse origin/master');
if (local !== remote) {
  const behind = run('git rev-list --count HEAD..origin/master');
  const ahead = run('git rev-list --count origin/master..HEAD');
  fail(`Ветка расходится с origin/master (позади: ${behind}, впереди: ${ahead}). Сначала git pull или git push.`);
}

console.log('→ Запускаю тесты…');
try {
  execSync('npm test', { stdio: 'inherit' });
} catch {
  fail('Тесты упали — релиз отменён.');
}

if (dryRun) {
  console.log('\n✔ Проверки пройдены (--dry-run: версия и тег не созданы).');
  process.exit(0);
}

const tag = run(`npm version ${type} -m "Релиз %s"`).split('\n').pop();
console.log(`→ Создан тег ${tag}. Отправляю на GitHub…`);
try {
  execSync('git push --follow-tags', { stdio: 'inherit' });
} catch {
  fail(`Не удалось отправить тег ${tag}. Повторите: git push --follow-tags`);
}

const url = run('git remote get-url origin').replace(/\.git$/, '').replace(/^git@github\.com:/, 'https://github.com/');
console.log(`\n✔ Релиз ${tag} отправлен. Пайплайн деплоя: ${url}/actions/workflows/deploy.yml`);
